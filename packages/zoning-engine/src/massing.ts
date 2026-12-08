import {
  ensureWinding,
  extractOrthogonalBuildingPads,
  insetPolygonMeters,
  insetPolygonToMaxArea,
  multiPolygonAreaSqm,
  ringAreaSqm,
  subtractPolygons2D,
} from "./geometry";
import {
  BUILDING_TYPE_SPECS,
  computeRegulatorySummary,
  getBcaMaxGfaByRoadGate,
  getP3MaxPermittedGfaForAccess,
  minCeilingAcrossRings,
} from "./rules";
import type {
  BuildingTypeSpec,
  ChecklistItem,
  ConceptDesign,
  EvaluationInput,
  EvaluationResult,
  FloorPlate,
  PolygonWithHoles2D,
  RegulatorySummary,
} from "./types";

export function evaluatePlot(input: EvaluationInput): EvaluationResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const buildingSpec = BUILDING_TYPE_SPECS[input.buildingType];
  const regulatory = computeRegulatorySummary(input);

  const designA = generateDesignAPodiumTower(input, buildingSpec, regulatory);
  const designB = generateDesignBMidriseCourtyard(input, buildingSpec, regulatory);
  const designC = generateDesignCSteppedTerrace(input, buildingSpec, regulatory);

  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    input,
    buildingSpec,
    regulatory,
    designs: [designA, designB, designC],
    computeTimeMs: Number((t1 - t0).toFixed(2)),
  };
}

function computeCompliantGfaBudget(
  input: EvaluationInput,
  spec: BuildingTypeSpec,
  reg: RegulatorySummary
): number {
  const { maxGfaByP3GateSqm } = getP3MaxPermittedGfaForAccess(
    input.buildingType,
    input.roadWidthM,
    input.siteContext.within500mTransit,
    spec.sqmPerUnitOrRoom
  );
  const bcaRoadMax = getBcaMaxGfaByRoadGate(input.roadWidthM, reg.frontageLengthM);
  return Math.min(reg.maxAllowableGfaSqm, maxGfaByP3GateSqm, bcaRoadMax);
}

function computeMaxGroundFootprintForBudget(
  plotAreaSqm: number,
  targetGfaSqm: number,
  spec: BuildingTypeSpec,
  reg: RegulatorySummary
): number {
  const bcaOpenSqm = plotAreaSqm * (spec.bcaOpenSpaceMinPercent / 100.0);
  const p3OsrSqm = targetGfaSqm * (reg.osrMinPercentOfGfa / 100.0);
  const requiredOpen = Math.max(bcaOpenSqm, p3OsrSqm);
  return Math.max(0, plotAreaSqm - requiredOpen - 0.5);
}

/**
 * Option 1: Podium + Orthogonal Tower (or Twin/Multi-Tower Complex on U/L/large plots).
 */
function generateDesignAPodiumTower(
  input: EvaluationInput,
  spec: BuildingTypeSpec,
  reg: RegulatorySummary
): ConceptDesign {
  const safeEdgeIdx = reg.canonicalFrontEdgeIndex;

  const floorOverride = input.targetFloorsOverride ?? null;
  const gfaBudget = floorOverride ? Infinity : computeCompliantGfaBudget(input, spec, reg);
  const canGoHighRise =
    floorOverride !== null
      ? floorOverride >= 7
      : input.roadWidthM >= 10.0 && reg.maxEnvelopeHeightAtRearM > 24.0;

  const front6 = Math.max(6.0, reg.narrowRoadExtraSetbackM);
  const rings6m = insetPolygonMeters(reg.plotPolygonMeters, 6.0, safeEdgeIdx, front6);
  const area6m = rings6m.reduce((s, r) => s + ringAreaSqm(r), 0);

  const useHighRiseMode = canGoHighRise && area6m >= 55.0;
  const baseSetbackM = useHighRiseMode ? 6.0 : 3.0;
  const maxHeightCapM = floorOverride
    ? 250.0
    : useHighRiseMode
      ? reg.maxEnvelopeHeightAtRearM
      : Math.min(22.8, reg.maxEnvelopeHeightAtRearM);

  const refBudgetForFootprint = Number.isFinite(gfaBudget) ? gfaBudget : reg.maxAllowableGfaSqm;
  const maxFootprintSqm = computeMaxGroundFootprintForBudget(
    reg.plotAreaSqm,
    refBudgetForFootprint,
    spec,
    reg
  );
  const frontSetback = Math.max(baseSetbackM, reg.narrowRoadExtraSetbackM);

  const { rings: buildableRings } = insetPolygonToMaxArea(
    reg.plotPolygonMeters,
    baseSetbackM,
    maxFootprintSqm,
    safeEdgeIdx,
    frontSetback
  );

  const floors: FloorPlate[] = [];
  let remainingGfa = gfaBudget;
  let currentElevM = 0;
  let maxStructureCount = 0;

  if (buildableRings.length > 0 && remainingGfa > 10.0) {
    // Extract clean orthogonal podium/tower pads (discovers 2-3 separate pads on U-shaped & L-shaped plots!)
    const podiumPads = extractOrthogonalBuildingPads(
      buildableRings,
      reg.frontEdgeSegmentMeters,
      spec.targetSlabDepthM * 1.25,
      maxFootprintSqm,
      true,
      5.0
    );

    const activePodiumPolys: PolygonWithHoles2D[] =
      podiumPads.length > 0 ? podiumPads : buildableRings.map((r) => ({ outer: r, holes: [] }));
    maxStructureCount = Math.max(maxStructureCount, activePodiumPolys.length);

    const desiredTotalFloors = floorOverride ?? 55;
    const podiumFloorsCount = Math.min(
      desiredTotalFloors,
      useHighRiseMode ? (spec.id === "MIXED_USE" ? 3 : 2) : 1
    );

    for (let f = 0; f < podiumFloorsCount; f++) {
      const fh = f === 0 ? spec.podiumFloorHeightM : spec.typicalFloorHeightM;
      const nextTop = currentElevM + fh;
      if (!floorOverride) {
        const ceiling = minCeilingAcrossRings(
          activePodiumPolys.map((p) => p.outer),
          reg.frontEdgeSegmentMeters,
          input.roadWidthM
        );
        if (nextTop > Math.min(maxHeightCapM, ceiling)) break;
      }

      const area = multiPolygonAreaSqm(activePodiumPolys);
      if (area < 8.0 || (!floorOverride && area > remainingGfa + 50 && floors.length > 0)) break;

      floors.push({
        floorNumber: floors.length + 1,
        usageLabel: "PODIUM",
        elevationBottomM: Number(currentElevM.toFixed(2)),
        elevationTopM: Number(nextTop.toFixed(2)),
        floorHeightM: fh,
        polygons: activePodiumPolys,
        areaSqm: Number(area.toFixed(2)),
        hasGreenTerraceRoof: f === podiumFloorsCount - 1 && desiredTotalFloors > podiumFloorsCount,
      });
      remainingGfa -= area;
      currentElevM = nextTop;
    }

    // Extract slender orthogonal tower cores inset on top of each podium pad (supports twin/multi-towers!)
    if (floors.length < desiredTotalFloors && remainingGfa >= 20.0) {
      let towerPolys: PolygonWithHoles2D[] = [];
      for (const pad of activePodiumPolys) {
        const insetCore = insetPolygonMeters(pad.outer, activePodiumPolys.length > 1 ? 1.0 : 1.8);
        if (insetCore.length > 0 && ringAreaSqm(insetCore[0]) >= 36.0) {
          towerPolys.push({ outer: insetCore[0], holes: [] });
        } else if (ringAreaSqm(pad.outer) >= 36.0) {
          towerPolys.push(pad);
        }
      }
      if (towerPolys.length === 0) {
        towerPolys = activePodiumPolys;
      }
      maxStructureCount = Math.max(maxStructureCount, towerPolys.length);

      const remainingStories = desiredTotalFloors - floors.length;
      for (let t = 0; t < remainingStories && remainingGfa >= 15.0; t++) {
        const fh = spec.typicalFloorHeightM;
        const nextTop = currentElevM + fh;
        if (!floorOverride && nextTop > maxHeightCapM) break;

        let activeTowerPolys = towerPolys;
        let steppedFromPrevFloor = false;

        // Subtle architectural crown step-back on top 2 floors of tall towers
        if (t > 8 && (t >= remainingStories - 2 || (!floorOverride && remainingGfa < multiPolygonAreaSqm(activeTowerPolys) * 2.2))) {
          const crowned: PolygonWithHoles2D[] = [];
          for (const tp of activeTowerPolys) {
            const sh = insetPolygonMeters(tp.outer, 1.2);
            if (sh.length > 0 && ringAreaSqm(sh[0]) >= 28.0) {
              crowned.push({ outer: sh[0], holes: [] });
            }
          }
          if (crowned.length > 0) {
            steppedFromPrevFloor = true;
            activeTowerPolys = crowned;
          }
        }

        if (!floorOverride) {
          let outers = activeTowerPolys.map((p) => p.outer);
          let ceiling = minCeilingAcrossRings(outers, reg.frontEdgeSegmentMeters, input.roadWidthM);
          let tries = 0;
          while (nextTop > ceiling && tries < 4) {
            tries++;
            const stepped: PolygonWithHoles2D[] = [];
            for (const p of activeTowerPolys) {
              const s = insetPolygonMeters(p.outer, 1.5);
              if (s.length > 0 && ringAreaSqm(s[0]) >= 28.0) {
                stepped.push({ outer: s[0], holes: [] });
              }
            }
            if (stepped.length === 0) break;
            activeTowerPolys = stepped;
            outers = activeTowerPolys.map((p) => p.outer);
            ceiling = minCeilingAcrossRings(outers, reg.frontEdgeSegmentMeters, input.roadWidthM);
          }
          if (nextTop > ceiling) break;
          towerPolys = activeTowerPolys;
        }

        const area = multiPolygonAreaSqm(activeTowerPolys);
        if (area < 12.0) break;
        if (!floorOverride && area > remainingGfa) {
          break;
        }

        if (steppedFromPrevFloor && floors.length > 0 && !floors[floors.length - 1].hasGreenTerraceRoof) {
          floors[floors.length - 1].hasGreenTerraceRoof = true;
        }
        floors.push({
          floorNumber: floors.length + 1,
          usageLabel: "TOWER",
          elevationBottomM: Number(currentElevM.toFixed(2)),
          elevationTopM: Number(nextTop.toFixed(2)),
          floorHeightM: fh,
          polygons: activeTowerPolys,
          areaSqm: Number(area.toFixed(2)),
        });
        remainingGfa -= area;
        currentElevM = nextTop;
      }
    }
  }

  const isMulti = maxStructureCount > 1;
  return finalizeConceptDesign({
    designId: "DESIGN_A_PODIUM_TOWER",
    name: isMulti ? `Option 1: ${maxStructureCount}-Tower Complex` : "Option 1: Podium + Point Tower",
    shortTabLabel: isMulti ? `${maxStructureCount}-Tower` : "Tower",
    subtitle: isMulti
      ? `${maxStructureCount} Orthogonal Towers Across Plot Wings`
      : useHighRiseMode
        ? "Articulated Podium + Setback Tower"
        : "Compact Mid-Rise Slab",
    strategySummary: isMulti
      ? `Splits massing into ${maxStructureCount} separate orthogonal building structures tailored to each wing of the parcel, linked by a landscaped courtyard plaza.`
      : "Orthogonal podium and setback point tower aligned squarely to the fronting street with planted podium roof terrace.",
    structureCount: Math.max(1, maxStructureCount),
    floors,
    appliedSetbackM: frontSetback,
    input,
    spec,
    reg,
  });
}

/**
 * Option 2: Low-Rise Courtyard / Multi-Pavilion Campus (< 23 m).
 */
function generateDesignBMidriseCourtyard(
  input: EvaluationInput,
  spec: BuildingTypeSpec,
  reg: RegulatorySummary
): ConceptDesign {
  const safeEdgeIdx = reg.canonicalFrontEdgeIndex;

  const floorOverride = input.targetFloorsOverride ?? null;
  const rawBudget = computeCompliantGfaBudget(input, spec, reg);
  const gfaBudget = floorOverride ? Infinity : Math.min(rawBudget, 9950.0);

  const isLowRiseOnly = !floorOverride && reg.maxEnvelopeHeightAtRearM <= 9.5;
  const baseSetbackM = floorOverride && floorOverride * spec.typicalFloorHeightM >= 23.0 ? 6.0 : isLowRiseOnly ? 2.0 : 3.0;
  const maxHeightCapM = floorOverride
    ? 250.0
    : isLowRiseOnly
      ? Math.min(9.0, reg.maxEnvelopeHeightAtRearM)
      : Math.min(22.6, reg.maxEnvelopeHeightAtRearM);

  const frontSetback = Math.max(baseSetbackM, reg.narrowRoadExtraSetbackM);
  const refBudget = Number.isFinite(gfaBudget) ? gfaBudget : reg.maxAllowableGfaSqm;
  const maxFootprintSqm = computeMaxGroundFootprintForBudget(reg.plotAreaSqm, refBudget, spec, reg);

  const outerRings = insetPolygonMeters(reg.plotPolygonMeters, baseSetbackM, safeEdgeIdx, frontSetback);
  let ringPolys: PolygonWithHoles2D[] = [];

  if (outerRings.length > 0) {
    // First try multi-pavilion orthogonal packing on complex U/L shapes
    const pavilions = extractOrthogonalBuildingPads(
      outerRings,
      reg.frontEdgeSegmentMeters,
      spec.targetSlabDepthM * 1.05,
      maxFootprintSqm,
      true,
      6.0
    );

    if (pavilions.length >= 2) {
      // Multi-pavilion campus around open courtyard!
      ringPolys = pavilions;
    } else if (pavilions.length === 1) {
      // Single large orthogonal block: carve an interior rectangular courtyard hole if wide enough
      const outer = pavilions[0].outer;
      const holeRings = insetPolygonMeters(outer, 7.5);
      if (holeRings.length > 0 && ringAreaSqm(holeRings[0]) >= 24.0) {
        ringPolys = [{ outer, holes: [ensureWinding(holeRings[0], false)] }];
      } else {
        ringPolys = pavilions;
      }
    } else {
      const capped = insetPolygonToMaxArea(
        reg.plotPolygonMeters,
        baseSetbackM,
        maxFootprintSqm,
        safeEdgeIdx,
        frontSetback
      );
      ringPolys = capped.rings.map((r) => ({ outer: r, holes: [] }));
    }
  }

  const floors: FloorPlate[] = [];
  let remainingGfa = gfaBudget;
  let currentElevM = 0;
  const maxFloors = floorOverride ?? 8;

  for (let i = 0; i < maxFloors && remainingGfa >= 15.0 && ringPolys.length > 0; i++) {
    const fh = i === 0 ? spec.podiumFloorHeightM : spec.typicalFloorHeightM;
    const nextTop = currentElevM + fh;
    if (!floorOverride && nextTop > maxHeightCapM) break;

    if (!floorOverride) {
      const outerCheck = ringPolys.map((p) => p.outer);
      const ceiling = minCeilingAcrossRings(outerCheck, reg.frontEdgeSegmentMeters, input.roadWidthM);
      if (nextTop > ceiling) break;
    }

    const area = multiPolygonAreaSqm(ringPolys);
    if (area < 10.0 || (!floorOverride && area > remainingGfa)) break;

    floors.push({
      floorNumber: floors.length + 1,
      usageLabel: "COURTYARD_WING",
      elevationBottomM: Number(currentElevM.toFixed(2)),
      elevationTopM: Number(nextTop.toFixed(2)),
      floorHeightM: fh,
      polygons: ringPolys,
      areaSqm: Number(area.toFixed(2)),
    });
    remainingGfa -= area;
    currentElevM = nextTop;
  }

  const structCount = Math.max(1, ringPolys.length);
  return finalizeConceptDesign({
    designId: "DESIGN_B_MIDRISE_COURTYARD",
    name:
      structCount > 1
        ? `Option 2: ${structCount}-Pavilion Courtyard`
        : "Option 2: Low-Rise Courtyard (<23m)",
    shortTabLabel: structCount > 1 ? `${structCount}-Pavilion` : "Courtyard",
    subtitle: structCount > 1 ? "Multi-Wing Garden Campus" : "Under-23m 3m-Setback Strategy",
    strategySummary:
      structCount > 1
        ? `Organizes ${structCount} distinct low-rise orthogonal pavilions into the limbs of the parcel with shaded garden courtyards between wings.`
        : "Stays below 23.0 m and 10,000 sqm to unlock 3.0 m setbacks instead of 6.0 m, wrapping units around an open central courtyard.",
    structureCount: structCount,
    floors,
    appliedSetbackM: frontSetback,
    input,
    spec,
    reg,
  });
}

/**
 * Option 3: Stepped Sky-Terrace Architecture.
 * Cascading multi-tier orthogonal massing with lush planted roof gardens at every setback tier.
 */
function generateDesignCSteppedTerrace(
  input: EvaluationInput,
  spec: BuildingTypeSpec,
  reg: RegulatorySummary
): ConceptDesign {
  const safeEdgeIdx = reg.canonicalFrontEdgeIndex;

  const floorOverride = input.targetFloorsOverride ?? null;
  const gfaBudget = floorOverride ? Infinity : computeCompliantGfaBudget(input, spec, reg);
  const canGoHighRise =
    floorOverride !== null
      ? floorOverride >= 7
      : input.roadWidthM >= 10.0 && reg.maxEnvelopeHeightAtRearM > 24.0;

  const front6 = Math.max(6.0, reg.narrowRoadExtraSetbackM);
  const rings6m = insetPolygonMeters(reg.plotPolygonMeters, 6.0, safeEdgeIdx, front6);
  const area6m = rings6m.reduce((s, r) => s + ringAreaSqm(r), 0);

  const useHighRise = canGoHighRise && area6m >= 65.0;
  const baseSetbackM = useHighRise ? 6.0 : 3.0;
  const frontSetback = Math.max(baseSetbackM, reg.narrowRoadExtraSetbackM);
  const maxHeightCapM = floorOverride
    ? 250.0
    : useHighRise
      ? Math.min(72.0, reg.maxEnvelopeHeightAtRearM)
      : Math.min(22.6, reg.maxEnvelopeHeightAtRearM);

  const refBudget = Number.isFinite(gfaBudget) ? gfaBudget : reg.maxAllowableGfaSqm;
  const maxFootprintSqm = computeMaxGroundFootprintForBudget(reg.plotAreaSqm, refBudget, spec, reg);
  const { rings: baseRings } = insetPolygonToMaxArea(
    reg.plotPolygonMeters,
    baseSetbackM,
    maxFootprintSqm,
    safeEdgeIdx,
    frontSetback
  );

  const floors: FloorPlate[] = [];
  let remainingGfa = gfaBudget;
  let currentElevM = 0;
  let structCount = 1;

  if (baseRings.length > 0 && remainingGfa >= 15.0) {
    let currentTierPolys = extractOrthogonalBuildingPads(
      baseRings,
      reg.frontEdgeSegmentMeters,
      spec.targetSlabDepthM * 1.3,
      maxFootprintSqm,
      true,
      5.5
    );
    if (currentTierPolys.length === 0) {
      currentTierPolys = baseRings.map((r) => ({ outer: r, holes: [] }));
    }
    structCount = Math.max(1, currentTierPolys.length);

    const maxStories = floorOverride ?? 32;
    const stepInterval = Math.max(2, useHighRise ? 3 : 2);

    for (let f = 0; f < maxStories && remainingGfa >= 15.0 && currentTierPolys.length > 0; f++) {
      const fh = f === 0 ? spec.podiumFloorHeightM : spec.typicalFloorHeightM;
      const nextTop = currentElevM + fh;
      if (!floorOverride && nextTop > maxHeightCapM) break;

      let steppedFromPrevFloor = false;
      if (f > 0 && f % stepInterval === 0) {
        const nextTier: PolygonWithHoles2D[] = [];
        for (const poly of currentTierPolys) {
          const stepped = insetPolygonMeters(poly.outer, 1.6);
          if (stepped.length > 0 && ringAreaSqm(stepped[0]) >= 32.0) {
            nextTier.push({ outer: stepped[0], holes: [] });
          }
        }
        if (nextTier.length > 0) {
          steppedFromPrevFloor = true;
          currentTierPolys = nextTier;
        }
      }

      if (!floorOverride) {
        let outerRings = currentTierPolys.map((p) => p.outer);
        let ceiling = minCeilingAcrossRings(outerRings, reg.frontEdgeSegmentMeters, input.roadWidthM);
        while (nextTop > ceiling && currentTierPolys.length > 0) {
          const shrunkList: PolygonWithHoles2D[] = [];
          for (const poly of currentTierPolys) {
            const sh = insetPolygonMeters(poly.outer, 1.5);
            if (sh.length > 0 && ringAreaSqm(sh[0]) >= 25.0) {
              shrunkList.push({ outer: sh[0], holes: [] });
            }
          }
          if (shrunkList.length === 0) {
            currentTierPolys = [];
            break;
          }
          currentTierPolys = shrunkList;
          outerRings = currentTierPolys.map((p) => p.outer);
          ceiling = minCeilingAcrossRings(outerRings, reg.frontEdgeSegmentMeters, input.roadWidthM);
        }
        if (nextTop > ceiling || currentTierPolys.length === 0) break;
      }

      const area = multiPolygonAreaSqm(currentTierPolys);
      if (area < 12.0 || (!floorOverride && area > remainingGfa)) break;

      if (steppedFromPrevFloor && floors.length > 0) {
        floors[floors.length - 1].hasGreenTerraceRoof = true;
      }
      floors.push({
        floorNumber: floors.length + 1,
        usageLabel: f < 2 ? "PODIUM" : "TERRACE_TIER",
        elevationBottomM: Number(currentElevM.toFixed(2)),
        elevationTopM: Number(nextTop.toFixed(2)),
        floorHeightM: fh,
        polygons: currentTierPolys,
        areaSqm: Number(area.toFixed(2)),
      });
      remainingGfa -= area;
      currentElevM = nextTop;
    }
  }

  return finalizeConceptDesign({
    designId: "DESIGN_C_STEPPED_TERRACE",
    name: "Option 3: Stepped Sky-Terrace",
    shortTabLabel: "Terraced",
    subtitle: "Cascading Tropical Roof Gardens",
    strategySummary:
      "Steps orthogonal floor plates inward every 2-3 stories to sculpt planted Bangkok sky-terraces that naturally respect the 2x street sky plane.",
    structureCount: structCount,
    floors,
    appliedSetbackM: frontSetback,
    input,
    spec,
    reg,
  });
}

interface FinalizeParams {
  designId: ConceptDesign["designId"];
  name: string;
  shortTabLabel: string;
  subtitle: string;
  strategySummary: string;
  structureCount: number;
  floors: FloorPlate[];
  appliedSetbackM: number;
  input: EvaluationInput;
  spec: BuildingTypeSpec;
  reg: RegulatorySummary;
}

function finalizeConceptDesign(params: FinalizeParams): ConceptDesign {
  const {
    designId,
    name,
    shortTabLabel,
    subtitle,
    strategySummary,
    structureCount,
    floors,
    appliedSetbackM,
    input,
    spec,
    reg,
  } = params;

  const totalGfaSqm = Number(floors.reduce((sum, fl) => sum + fl.areaSqm, 0).toFixed(2));
  const achievedFar = reg.plotAreaSqm > 0 ? Number((totalGfaSqm / reg.plotAreaSqm).toFixed(2)) : 0;
  const maxBuildingHeightM = floors.length > 0 ? floors[floors.length - 1].elevationTopM : 0;
  const groundFootprintSqm = floors.length > 0 ? floors[0].areaSqm : 0;
  const openSpaceSqm = Number(Math.max(0, reg.plotAreaSqm - groundFootprintSqm).toFixed(2));
  const achievedOsrPercentOfGfa =
    totalGfaSqm > 0 ? Number(((openSpaceSqm / totalGfaSqm) * 100.0).toFixed(2)) : 100.0;

  const requiredP3OsrSqm = totalGfaSqm * (reg.osrMinPercentOfGfa / 100.0);
  const requiredBcaOpenSqm = reg.plotAreaSqm * (spec.bcaOpenSpaceMinPercent / 100.0);
  const requiredOpenSpaceSqm = Number(Math.max(requiredP3OsrSqm, requiredBcaOpenSqm).toFixed(2));
  const requiredPermeableGreenSqm = Number(
    (requiredP3OsrSqm * (reg.permeableGreenMinPercentOfOsr / 100.0)).toFixed(2)
  );
  const groundPolys = floors.length > 0 ? floors[0].polygons : [];
  const greenSpacePolygonsMeters = subtractPolygons2D([reg.plotPolygonMeters], groundPolys);
  const permeableGreenSqm = Math.min(openSpaceSqm, Number(multiPolygonAreaSqm(greenSpacePolygonsMeters).toFixed(2)));

  const estimatedUnitsOrRooms =
    totalGfaSqm > 0 ? Math.max(1, Math.floor((totalGfaSqm * 0.78) / spec.sqmPerUnitOrRoom)) : 0;

  const hasValidMassing = floors.length > 0 && totalGfaSqm >= 12.0;
  const checkLandUsePassed = input.siteContext.inP3Zone && hasValidMassing;

  const p3Gate = getP3MaxPermittedGfaForAccess(
    input.buildingType,
    input.roadWidthM,
    input.siteContext.within500mTransit,
    spec.sqmPerUnitOrRoom
  );
  const checkP3GatePassed =
    hasValidMassing &&
    (input.buildingType === "HOTEL"
      ? input.siteContext.within500mTransit || input.roadWidthM >= 16.0 || estimatedUnitsOrRooms <= 80
      : totalGfaSqm <= p3Gate.maxGfaByP3GateSqm + 0.5);

  const isHighRiseOrExtraLarge = maxBuildingHeightM >= 23.0 || totalGfaSqm >= 10000.0;
  const isMassiveExtraLarge = totalGfaSqm > 30000.0;
  let checkBcaRoadPassed = hasValidMassing;
  let bcaRoadReqText = "Any road (< 23m & < 10k sqm)";
  if (isMassiveExtraLarge) {
    checkBcaRoadPassed = hasValidMassing && input.roadWidthM >= 18.0 && reg.frontageLengthM >= 12.0;
    bcaRoadReqText = "Road >= 18m & Frontage >= 12m (> 30k sqm)";
  } else if (isHighRiseOrExtraLarge) {
    checkBcaRoadPassed = hasValidMassing && input.roadWidthM >= 10.0;
    bcaRoadReqText = "Road >= 10m (Height >= 23m or >= 10k sqm)";
  }

  const requiredPublicSpaceSqm = reg.bonusFar > 0 ? input.publicOpenSpaceSqm ?? 0 : 0;
  const checkFarPassed = hasValidMassing && totalGfaSqm <= reg.maxAllowableGfaSqm + 1.0 &&
    openSpaceSqm + 0.5 >= requiredPublicSpaceSqm;
  const checkOsrPassed = hasValidMassing && openSpaceSqm + 0.5 >= requiredOpenSpaceSqm;
  const checkPermeablePassed = hasValidMassing && permeableGreenSqm + 0.5 >= requiredPermeableGreenSqm;

  const requiredSetbackM = isHighRiseOrExtraLarge
    ? Math.max(6.0, reg.narrowRoadExtraSetbackM)
    : maxBuildingHeightM > 9.0
      ? Math.max(3.0, reg.narrowRoadExtraSetbackM)
      : Math.max(2.0, reg.narrowRoadExtraSetbackM);
  const checkSetbackPassed = hasValidMassing && appliedSetbackM + 0.05 >= requiredSetbackM;

  let maxCeilingViolationM = 0;
  for (const fl of floors) {
    const outers = fl.polygons.map((p) => p.outer);
    const floorCeiling = minCeilingAcrossRings(outers, reg.frontEdgeSegmentMeters, input.roadWidthM);
    maxCeilingViolationM = Math.max(maxCeilingViolationM, fl.elevationTopM - floorCeiling);
  }
  const checkHeightPlanePassed = hasValidMassing && maxCeilingViolationM <= 0.15;

  const checklist: ChecklistItem[] = [
    {
      checkId: "LAND_USE_P3",
      label: "Zone P.3 Land Use",
      passed: checkLandUsePassed,
      actualText: !input.siteContext.inP3Zone
        ? `In ${input.siteContext.detectedZoneCodeTh} (outside พ.3)`
        : !hasValidMassing
          ? "Plot too narrow for setbacks"
          : `${spec.labelEn} in ${input.siteContext.subzoneCodeTh ?? "พ.๓"}`,
      requirementText: "Inside Bangkok Commercial Zone P.3",
      citation: "BCP B.E. 2556 Clause 20",
    },
    {
      checkId: "P3_ACCESS_GATE",
      label: "P.3 Road / Transit Gate",
      passed: checkP3GatePassed,
      actualText:
        input.buildingType === "HOTEL"
          ? `${estimatedUnitsOrRooms} rooms on ${input.roadWidthM.toFixed(1)}m road`
          : `${Math.round(totalGfaSqm).toLocaleString()} sqm on ${input.roadWidthM.toFixed(1)}m road${input.siteContext.within500mTransit ? " (<=500m BTS)" : ""}`,
      requirementText: p3Gate.requirementLabel,
      citation: "BCP B.E. 2556 Clause 20(8)-(11)",
    },
    {
      checkId: "BCA_ROAD_GATE",
      label: "BCA Public Road Width",
      passed: checkBcaRoadPassed,
      actualText: `${input.roadWidthM.toFixed(1)}m road (${reg.frontageLengthM.toFixed(0)}m front)`,
      requirementText: bcaRoadReqText,
      citation: "BCA Min. Reg. No. 33 Clause 2",
    },
    {
      checkId: "FAR_LIMIT",
      label: "Floor Area Ratio (FAR)",
      passed: checkFarPassed,
      actualText: `${achievedFar.toFixed(2)}:1 (${Math.round(totalGfaSqm).toLocaleString()} sqm)`,
      requirementText: `<= ${reg.effectiveFar.toFixed(2)}:1 (${Math.round(reg.maxAllowableGfaSqm).toLocaleString()} sqm)` +
        (requiredPublicSpaceSqm > 0 ? ` with ${requiredPublicSpaceSqm} sqm of public open space` : ""),
      citation: "BCP B.E. 2556 Clause 20(1) & Sec. 53",
    },
    {
      checkId: "OPEN_SPACE_OSR",
      label: "Open Space (OSR & BCA)",
      passed: checkOsrPassed,
      actualText: `${Math.round(openSpaceSqm).toLocaleString()} sqm (${achievedOsrPercentOfGfa.toFixed(1)}% GFA)`,
      requirementText: `>= ${Math.round(requiredOpenSpaceSqm).toLocaleString()} sqm`,
      citation: "BCP Clause 20(2) & Min. Reg. 55 Clause 33",
    },
    {
      checkId: "PERMEABLE_GREEN",
      label: "Permeable Tree Space",
      passed: checkPermeablePassed,
      actualText: `${Math.round(permeableGreenSqm).toLocaleString()} sqm permeable`,
      requirementText: `>= ${Math.round(requiredPermeableGreenSqm).toLocaleString()} sqm (50% OSR)`,
      citation: "BCP B.E. 2556 Clause 20(2)",
    },
    {
      checkId: "SETBACK_PERIMETER",
      label: "Boundary & Fire Setbacks",
      passed: checkSetbackPassed,
      actualText: `${appliedSetbackM.toFixed(1)} m minimum setback`,
      requirementText: `>= ${requiredSetbackM.toFixed(1)} m`,
      citation: "Min. Reg. 55 Clauses 41, 50 & Min. Reg. 33",
    },
    {
      checkId: "HEIGHT_PLANE_2X",
      label: "2x Road Sky Plane",
      passed: checkHeightPlanePassed,
      actualText: `${maxBuildingHeightM.toFixed(1)} m top (${floors.length}F)`,
      requirementText: "All vertices <= 2 x (Road + Setback)",
      citation: "BCA Min. Reg. No. 55 Clause 44",
    },
  ];

  return {
    designId,
    name,
    shortTabLabel,
    subtitle,
    strategySummary,
    overallPassed: checklist.every((c) => c.passed),
    structureCount,
    floors,
    totalGfaSqm,
    achievedFar,
    maxBuildingHeightM,
    floorCount: floors.length,
    groundFootprintSqm: Number(groundFootprintSqm.toFixed(2)),
    openSpaceSqm,
    achievedOsrPercentOfGfa,
    permeableGreenSqm,
    requiredOpenSpaceSqm,
    requiredPermeableGreenSqm,
    appliedSetbackM,
    estimatedUnitsOrRooms,
    unitLabel: spec.unitLabel,
    greenSpacePolygonsMeters,
    checklist,
  };
}
