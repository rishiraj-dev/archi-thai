import bcaRaw from "./data/bca_building_rules.json";
import p3Raw from "./data/p3_normalized.json";
import {
  computeOriginLngLat,
  distanceFromFrontEdgeMeters,
  ensureWinding,
  insetPolygonMeters,
  lngLatToMeters,
  metersToLngLat,
  ringAreaSqm,
  sanitizePlotPolygonLngLat,
  stripClosingPoint,
} from "./geometry";
import type {
  BuildingTypeId,
  BuildingTypeSpec,
  EnvelopeTier,
  EvaluationInput,
  Point2D,
  RegulatorySummary,
} from "./types";

const RESIDENTIAL_BCA_OSR = bcaRaw.bca_open_space_minimums.residential.value;
const COMMERCIAL_BCA_OSR = bcaRaw.bca_open_space_minimums.commercial.value;

/**
 * Developer asset classes supported in Bangkok Commercial Zone P.3.
 */
export const BUILDING_TYPE_SPECS: Record<BuildingTypeId, BuildingTypeSpec> = {
  CONDO: {
    id: "CONDO",
    labelEn: "Condominium",
    labelTh: "คอนโดมิเนียม (อาคารอยู่อาศัยรวม)",
    shortDesc: "Residential units with recessed balconies; 30% BCA open space",
    category: "RESIDENTIAL",
    isProhibitedInP3: false,
    exemptFromFarAndOsr: false,
    isPublicBuildingEligibleForBonus: false,
    bcaOpenSpaceMinPercent: RESIDENTIAL_BCA_OSR,
    typicalFloorHeightM: 3.1,
    podiumFloorHeightM: 4.5,
    targetSlabDepthM: 17.5,
    sqmPerUnitOrRoom: 46.0,
    unitLabel: "units",
  },
  MIXED_USE: {
    id: "MIXED_USE",
    labelEn: "Mixed-Use (Retail + Condo)",
    labelTh: "อาคารมิกซ์ยูส (ค้าปลีกและพักอาศัย)",
    shortDesc: "Retail podium floors with residential tower above",
    category: "MIXED_USE",
    isProhibitedInP3: false,
    exemptFromFarAndOsr: false,
    isPublicBuildingEligibleForBonus: true,
    bcaOpenSpaceMinPercent: RESIDENTIAL_BCA_OSR,
    typicalFloorHeightM: 3.3,
    podiumFloorHeightM: 5.0,
    targetSlabDepthM: 20.0,
    sqmPerUnitOrRoom: 55.0,
    unitLabel: "units",
  },
  OFFICE: {
    id: "OFFICE",
    labelEn: "Grade-A Office",
    labelTh: "อาคารสำนักงาน",
    shortDesc: "Deep column-free floor plates with glass curtain wall",
    category: "OFFICE",
    isProhibitedInP3: false,
    exemptFromFarAndOsr: false,
    isPublicBuildingEligibleForBonus: true,
    bcaOpenSpaceMinPercent: COMMERCIAL_BCA_OSR,
    typicalFloorHeightM: 3.9,
    podiumFloorHeightM: 5.0,
    targetSlabDepthM: 25.0,
    sqmPerUnitOrRoom: 120.0,
    unitLabel: "suites",
  },
  COMMERCIAL: {
    id: "COMMERCIAL",
    labelEn: "Retail / Lifestyle Mall",
    labelTh: "ศูนย์การค้า / พาณิชยกรรม",
    shortDesc: "High-ceiling retail plates; allowed up to 10k sqm on >=12m road",
    category: "COMMERCIAL",
    isProhibitedInP3: false,
    exemptFromFarAndOsr: false,
    isPublicBuildingEligibleForBonus: true,
    bcaOpenSpaceMinPercent: COMMERCIAL_BCA_OSR,
    typicalFloorHeightM: 4.8,
    podiumFloorHeightM: 5.4,
    targetSlabDepthM: 30.0,
    sqmPerUnitOrRoom: 85.0,
    unitLabel: "shops",
  },
  HOTEL: {
    id: "HOTEL",
    labelEn: "Hotel / Hospitality",
    labelTh: "โรงแรม",
    shortDesc: "Grand lobby podium + guestroom tower; >80 rooms needs >=16m road",
    category: "HOSPITALITY",
    isProhibitedInP3: false,
    exemptFromFarAndOsr: false,
    isPublicBuildingEligibleForBonus: true,
    bcaOpenSpaceMinPercent: COMMERCIAL_BCA_OSR,
    typicalFloorHeightM: 3.3,
    podiumFloorHeightM: 5.6,
    targetSlabDepthM: 18.5,
    sqmPerUnitOrRoom: 44.0,
    unitLabel: "rooms",
  },
};

export const ALL_BUILDING_TYPES: BuildingTypeSpec[] = Object.values(BUILDING_TYPE_SPECS);

export function maxHeightAtPointMeters(
  pt: Point2D,
  frontEdge: [Point2D, Point2D],
  roadWidthM: number
): number {
  const mult = bcaRaw.height_envelope_rules.road_height_plane_multiplier.value;
  const distFromFront = distanceFromFrontEdgeMeters(pt, frontEdge[0], frontEdge[1]);
  return mult * (Math.max(1.0, roadWidthM) + distFromFront);
}

export function minCeilingAcrossRings(
  rings: Point2D[][],
  frontEdge: [Point2D, Point2D],
  roadWidthM: number
): number {
  let minCeiling = Infinity;
  for (const ring of rings) {
    for (const pt of ring) {
      minCeiling = Math.min(minCeiling, maxHeightAtPointMeters(pt, frontEdge, roadWidthM));
    }
  }
  return Number.isFinite(minCeiling) ? minCeiling : 0;
}

export function computeRegulatorySummary(input: EvaluationInput): RegulatorySummary {
  const spec = BUILDING_TYPE_SPECS[input.buildingType];
  const sanitizedLngLat = sanitizePlotPolygonLngLat(input.plotPolygonLngLat);
  const originLngLat = computeOriginLngLat(sanitizedLngLat);
  const rawMeters = sanitizedLngLat.map((c) => lngLatToMeters(c, originLngLat));
  const plotPolygonMeters = ensureWinding(rawMeters, true);
  const canonicalLngLat = plotPolygonMeters.map((pt) => metersToLngLat(pt, originLngLat));

  const plotAreaSqm = ringAreaSqm(plotPolygonMeters);
  const vertexCount = plotPolygonMeters.length;
  const rawRing = stripClosingPoint(input.plotPolygonLngLat);
  const rawEdge = rawRing[input.frontEdgeIndex];
  const rawNext = rawRing[(input.frontEdgeIndex + 1) % rawRing.length];
  let safeEdgeIdx = 0;
  if (rawEdge && rawNext) {
    const a = lngLatToMeters(rawEdge, originLngLat);
    const b = lngLatToMeters(rawNext, originLngLat);
    let best = Infinity;
    for (let i = 0; i < vertexCount; i++) {
      const start = plotPolygonMeters[i];
      const end = plotPolygonMeters[(i + 1) % vertexCount];
      const delta = (p: Point2D, q: Point2D) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const cost = Math.min(delta(a, start) + delta(b, end), delta(b, start) + delta(a, end));
      if (cost < best) {
        safeEdgeIdx = i;
        best = cost;
      }
    }
  }
  const frontStart: Point2D = plotPolygonMeters[safeEdgeIdx] ?? [0, 0];
  const frontEnd: Point2D = plotPolygonMeters[(safeEdgeIdx + 1) % Math.max(1, vertexCount)] ?? [1, 0];
  const frontEdgeSegmentMeters: [Point2D, Point2D] = [frontStart, frontEnd];
  const frontageLengthM = Math.hypot(frontEnd[0] - frontStart[0], frontEnd[1] - frontStart[1]);

  const baseFar =
    input.siteContext.farFromGis > 0
      ? input.siteContext.farFromGis
      : p3Raw.density_controls.far_default.value;

  const osrMinPercentOfGfa =
    input.siteContext.osrPercentFromGis > 0
      ? input.siteContext.osrPercentFromGis
      : p3Raw.density_controls.osr_default.value;

  const permeableGreenMinPercentOfOsr = p3Raw.density_controls.permeable_open_space_min.value;

  let bonusGfaSqm = 0;
  if (
    input.enablePublicParkFarBonus &&
    spec.isPublicBuildingEligibleForBonus &&
    (input.publicOpenSpaceSqm ?? 0) > 0 &&
    plotAreaSqm > 0
  ) {
    const maxTwentyPctBonusSqm =
      plotAreaSqm * baseFar * (p3Raw.density_controls.far_bonus.max_bonus.value / 100.0);
    const fiveTimesParkSqm =
      (input.publicOpenSpaceSqm ?? 0) * p3Raw.density_controls.far_bonus.public_open_space_multiplier.value;
    bonusGfaSqm = Math.min(maxTwentyPctBonusSqm, fiveTimesParkSqm);
  }

  const bonusFar = plotAreaSqm > 0 ? bonusGfaSqm / plotAreaSqm : 0;
  const effectiveFar = baseFar + bonusFar;
  const maxAllowableGfaSqm = plotAreaSqm * effectiveFar;

  const narrowThreshold = bcaRaw.height_envelope_rules.narrow_road_threshold.value;
  const centerlineSetback = bcaRaw.height_envelope_rules.narrow_road_centerline_setback.value;
  const narrowRoadExtraSetbackM =
    input.roadWidthM < narrowThreshold ? Math.max(0, centerlineSetback - input.roadWidthM * 0.5) : 0;

  const roadHeightPlaneMultiplier = bcaRaw.height_envelope_rules.road_height_plane_multiplier.value;

  let maxDistFromFront = 0;
  for (const pt of plotPolygonMeters) {
    maxDistFromFront = Math.max(maxDistFromFront, distanceFromFrontEdgeMeters(pt, frontStart, frontEnd));
  }
  const frontSetbackRef = Math.max(2.0, narrowRoadExtraSetbackM);
  const maxEnvelopeHeightAtFrontSetbackM = roadHeightPlaneMultiplier * (input.roadWidthM + frontSetbackRef);
  const maxEnvelopeHeightAtRearM = Math.min(180.0, roadHeightPlaneMultiplier * (input.roadWidthM + maxDistFromFront));

  const tier1Front = Math.max(2.0, narrowRoadExtraSetbackM);
  const tier2Front = Math.max(3.0, narrowRoadExtraSetbackM);
  const tier3Front = Math.max(6.0, narrowRoadExtraSetbackM);

  const tier1Rings = insetPolygonMeters(plotPolygonMeters, 2.0, safeEdgeIdx, tier1Front);
  const tier2Rings = insetPolygonMeters(plotPolygonMeters, 3.0, safeEdgeIdx, tier2Front);
  const tier3Rings = insetPolygonMeters(plotPolygonMeters, 6.0, safeEdgeIdx, tier3Front);

  const tier1Top = Math.min(9.0, maxEnvelopeHeightAtRearM);
  const tier2Top = Math.min(23.0, maxEnvelopeHeightAtRearM);
  const tier3Top = Math.max(23.0, maxEnvelopeHeightAtRearM);

  const envelopeTiers: EnvelopeTier[] = [];
  if (tier1Rings.length > 0 && tier1Top > 0) {
    envelopeTiers.push({
      tierId: "LOW_RISE_0_TO_9M",
      label: "Low-Rise Tier (0 - 9 m)",
      elevationMinM: 0,
      elevationMaxM: tier1Top,
      setbackM: 2.0,
      footprintsMeters: tier1Rings,
      footprintAreaSqm: tier1Rings.reduce((s, r) => s + ringAreaSqm(r), 0),
    });
  }
  if (tier2Rings.length > 0 && maxEnvelopeHeightAtRearM > 9.0) {
    envelopeTiers.push({
      tierId: "MID_RISE_9_TO_23M",
      label: "Mid-Rise Tier (9 - 23 m)",
      elevationMinM: 9.0,
      elevationMaxM: tier2Top,
      setbackM: 3.0,
      footprintsMeters: tier2Rings,
      footprintAreaSqm: tier2Rings.reduce((s, r) => s + ringAreaSqm(r), 0),
    });
  }
  if (tier3Rings.length > 0 && maxEnvelopeHeightAtRearM > 23.0 && input.roadWidthM >= 10.0) {
    envelopeTiers.push({
      tierId: "HIGH_RISE_23M_PLUS",
      label: `High-Rise Tier (23 - ${Math.round(tier3Top)} m)`,
      elevationMinM: 23.0,
      elevationMaxM: tier3Top,
      setbackM: 6.0,
      footprintsMeters: tier3Rings,
      footprintAreaSqm: tier3Rings.reduce((s, r) => s + ringAreaSqm(r), 0),
    });
  }

  const applicableRulesSummary = [
    {
      ruleId: "ZONE_P3_FAR",
      label: "Floor Area Ratio (FAR)",
      valueText:
        bonusFar > 0
          ? `${effectiveFar.toFixed(2)}:1 (${baseFar}:1 + ${bonusFar.toFixed(2)} Sec.53 bonus)`
          : `${baseFar.toFixed(1)}:1 (Max ${Math.round(maxAllowableGfaSqm).toLocaleString()} sqm)`,
      citation: `BCP B.E. 2556 Clause 20 (${input.siteContext.subzoneCodeTh ?? "พ.๓"})`,
    },
    {
      ruleId: "ZONE_P3_OSR",
      label: "Open Space (OSR & BCA)",
      valueText: `>= ${osrMinPercentOfGfa}% of GFA & >= ${spec.bcaOpenSpaceMinPercent}% of plot (${permeableGreenMinPercentOfOsr}% permeable)`,
      citation: "BCP Clause 20(2) & Min. Reg. No. 55 Clause 33",
    },
    {
      ruleId: "BCA_SETBACKS",
      label: "Perimeter Setbacks",
      valueText:
        narrowRoadExtraSetbackM > 2.0
          ? `2m (<=9m) / 3m (<23m) / 6m (>=23m or >=10k sqm); Front >= ${narrowRoadExtraSetbackM.toFixed(1)}m (<6m road)`
          : "2.0 m (<=9 m) | 3.0 m (9-23 m) | 6.0 m (>=23 m or >=10,000 sqm)",
      citation: "Min. Reg. No. 55 Clauses 41, 50 & Min. Reg. No. 33 Clause 3",
    },
    {
      ruleId: "BCA_HEIGHT_PLANE",
      label: "2x Road-Width Sky Plane",
      valueText: `H <= 2 x (${input.roadWidthM.toFixed(1)}m road + setback) -> ${Math.round(maxEnvelopeHeightAtFrontSetbackM)}m front to ${Math.round(maxEnvelopeHeightAtRearM)}m rear`,
      citation: "Min. Reg. No. 55 Clause 44",
    },
    {
      ruleId: "P3_USE_ACCESS_GATE",
      label: "Zone P.3 Road & Transit Gate",
      valueText: describeP3AccessRule(input.buildingType, input.siteContext.within500mTransit),
      citation: "BCP B.E. 2556 Clause 20 & Master Table",
    },
  ];

  return {
    originLngLat,
    plotPolygonMeters,
    sanitizedPlotLngLat: canonicalLngLat,
    canonicalFrontEdgeIndex: safeEdgeIdx,
    frontEdgeSegmentMeters,
    frontageLengthM,
    plotAreaSqm,
    baseFar,
    bonusFar,
    effectiveFar,
    maxAllowableGfaSqm,
    osrMinPercentOfGfa,
    bcaMinOpenSpacePercentOfPlot: spec.bcaOpenSpaceMinPercent,
    permeableGreenMinPercentOfOsr,
    narrowRoadExtraSetbackM,
    roadHeightPlaneMultiplier,
    maxEnvelopeHeightAtRearM,
    maxEnvelopeHeightAtFrontSetbackM,
    envelopeTiers,
    applicableRulesSummary,
  };
}

function describeP3AccessRule(buildingType: BuildingTypeId, within500mTransit: boolean): string {
  const transitNote = within500mTransit ? " (500m Transit Exemption Active)" : "";
  switch (buildingType) {
    case "CONDO":
    case "MIXED_USE":
    case "OFFICE":
      return `<=5k sqm any road; <=10k sqm >=16m road; >10k sqm >=30m road${transitNote}`;
    case "COMMERCIAL":
      return `<=5k sqm any road; <=10k sqm >=12m road; >10k sqm >=30m road${transitNote}`;
    case "HOTEL":
      return `<=80 rooms any road; >80 rooms >=16m road${transitNote}`;
  }
}

export function getP3MaxPermittedGfaForAccess(
  buildingType: BuildingTypeId,
  roadWidthM: number,
  within500mTransit: boolean,
  sqmPerHotelRoom = 44.0
): { maxGfaByP3GateSqm: number; requirementLabel: string } {
  if (within500mTransit) {
    return { maxGfaByP3GateSqm: Infinity, requirementLabel: "<= 500 m from transit station (exempt)" };
  }

  switch (buildingType) {
    case "CONDO":
    case "MIXED_USE":
    case "OFFICE":
      if (roadWidthM >= 30.0) return { maxGfaByP3GateSqm: Infinity, requirementLabel: "Road >= 30 m (unrestricted GFA)" };
      if (roadWidthM >= 16.0) return { maxGfaByP3GateSqm: 10000.0, requirementLabel: "Road 16-29.9 m caps GFA <= 10,000 sqm" };
      return { maxGfaByP3GateSqm: 5000.0, requirementLabel: "Road < 16 m caps GFA <= 5,000 sqm" };
    case "COMMERCIAL":
      if (roadWidthM >= 30.0) return { maxGfaByP3GateSqm: Infinity, requirementLabel: "Road >= 30 m (unrestricted GFA)" };
      if (roadWidthM >= 12.0) return { maxGfaByP3GateSqm: 10000.0, requirementLabel: "Road 12-29.9 m caps GFA <= 10,000 sqm" };
      return { maxGfaByP3GateSqm: 5000.0, requirementLabel: "Road < 12 m caps GFA <= 5,000 sqm" };
    case "HOTEL":
      if (roadWidthM >= 16.0) return { maxGfaByP3GateSqm: Infinity, requirementLabel: "Road >= 16 m (> 80 rooms allowed)" };
      return { maxGfaByP3GateSqm: Math.floor((80 * sqmPerHotelRoom) / 0.78), requirementLabel: "Road < 16 m caps Hotel <= 80 rooms" };
  }
}

export function getBcaMaxGfaByRoadGate(roadWidthM: number, frontageLengthM: number): number {
  if (roadWidthM >= 18.0 && frontageLengthM >= 12.0) {
    return Infinity;
  }
  if (roadWidthM >= 10.0) {
    return 30000.0;
  }
  return 9999.0;
}
