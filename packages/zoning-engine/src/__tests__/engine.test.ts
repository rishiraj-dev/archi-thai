import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  autoFixPlotPolygonLngLat,
  evaluatePlot,
  isSimplePlotRing,
  lngLatToMeters,
  metersToLngLat,
  multiPolygonAreaSqm,
  PRESET_P3_SITES,
  resolveSiteContext,
  ringAreaSqm,
  type GeoJsonFeatureCollection,
  type LngLat,
} from "../index";

const PUBLIC_DATA_DIR = path.resolve(__dirname, "../../../../apps/web/public/data");
const allZoningGeo = JSON.parse(
  fs.readFileSync(path.join(PUBLIC_DATA_DIR, "all_zoning.geojson"), "utf-8")
) as GeoJsonFeatureCollection;
const stationsGeo = JSON.parse(
  fs.readFileSync(path.join(PUBLIC_DATA_DIR, "transit_stations.geojson"), "utf-8")
) as GeoJsonFeatureCollection;
const roadsGeo = JSON.parse(
  fs.readFileSync(path.join(PUBLIC_DATA_DIR, "roads.geojson"), "utf-8")
) as GeoJsonFeatureCollection;

describe("@gmach/zoning-engine", () => {
  it("resolves real BMA GIS subzones from full-Bangkok zoning GeoJSON and 500m transit proximity", () => {
    const phayaThai = PRESET_P3_SITES[0];
    const ctx1 = resolveSiteContext(phayaThai.polygonLngLat, allZoningGeo, roadsGeo, stationsGeo);
    expect(ctx1.inP3Zone).toBe(true);
    expect(ctx1.detectedZoneCodeTh).toBe("พ.๓");
    expect(ctx1.subzoneCodeTh).toBe("พ.๓-๑๖");
    expect(ctx1.farFromGis).toBe(8);
    expect(ctx1.osrPercentFromGis).toBe(4);
    expect(ctx1.within500mTransit).toBe(true);
  });

  it("generates multi-building structures on U-shaped parcels and passes >=2 options across all 5 presets", () => {
    for (const preset of PRESET_P3_SITES) {
      const ctx = resolveSiteContext(preset.polygonLngLat, allZoningGeo, roadsGeo, stationsGeo);
      const res = evaluatePlot({
        plotPolygonLngLat: preset.polygonLngLat,
        buildingType: preset.defaultBuildingType,
        frontEdgeIndex: preset.defaultFrontEdgeIndex,
        roadWidthM: preset.defaultRoadWidthM,
        siteContext: ctx,
      });

      expect(res.designs).toHaveLength(3);
      expect(res.designs.filter((d) => d.overallPassed).length, preset.name).toBeGreaterThanOrEqual(2);

      if (preset.id === "on-nut-u-complex") {
        // Verify U-shaped plot packs >= 2 distinct orthogonal towers/pavilions
        expect(res.designs[0].structureCount).toBeGreaterThanOrEqual(2);
      }

      for (const design of res.designs) {
        const sumFloors = Number(design.floors.reduce((s, f) => s + f.areaSqm, 0).toFixed(2));
        expect(design.totalGfaSqm).toBeCloseTo(sumFloors, 2);
        for (const fl of design.floors) {
          expect(fl.areaSqm).toBeCloseTo(multiPolygonAreaSqm(fl.polygons), 1);
        }
      }
    }
  });

  it("uses the physical frontage selected on a clockwise plot", () => {
    const plot = [...PRESET_P3_SITES[0].polygonLngLat].reverse();
    const ctx = resolveSiteContext(plot, allZoningGeo, roadsGeo, stationsGeo);
    const result = evaluatePlot({
      plotPolygonLngLat: plot,
      buildingType: "CONDO",
      frontEdgeIndex: 0,
      roadWidthM: 5,
      siteContext: ctx,
    });
    const { originLngLat, frontEdgeSegmentMeters } = result.regulatory;
    for (const point of plot.slice(0, 2)) {
      const [x, y] = lngLatToMeters(point, originLngLat);
      expect(frontEdgeSegmentMeters.some(([a, b]) => Math.hypot(a - x, b - y) < 1e-5)).toBe(true);
    }
  });

  it("uses the road adjacent to the chosen edge and leaves unverified widths marked unknown", () => {
    const origin: LngLat = [100.5, 13.75];
    const coords = (points: LngLat[]) => points.map((point) => metersToLngLat(point, origin));
    const plot = coords([[-20, -20], [20, -20], [20, 20], [-20, 20]]);
    const roads: GeoJsonFeatureCollection = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { TRANS_NAME: "South", RIDEOFWAY: 12 },
          geometry: { type: "LineString", coordinates: coords([[-25, -26], [25, -26]]) } },
        { type: "Feature", properties: { TRANS_NAME: "North", RIDEOFWAY: 24 },
          geometry: { type: "LineString", coordinates: coords([[-25, 32], [25, 32]]) } },
      ],
    };

    expect(resolveSiteContext(plot, null, roads, null, 0)).toMatchObject({
      detectedRoadName: "South", detectedRoadWidthM: 12, detectedRoadWidthKnown: true,
    });
    expect(resolveSiteContext(plot, null, roads, null, 2)).toMatchObject({
      detectedRoadName: "North", detectedRoadWidthM: 24, detectedRoadWidthKnown: true,
    });
    expect(resolveSiteContext(plot, null, roads, null, 1).detectedRoadWidthKnown).toBe(false);
  });

  it("rejects parcels crossing into another zone even when the parcel center lies in P.3", () => {
    const origin: LngLat = [100.5, 13.75];
    const coords = (points: LngLat[]) => points.map((point) => metersToLngLat(point, origin));
    const zoning: GeoJsonFeatureCollection = {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        properties: { zone: "พ.๓", far: 7, osr: 4.5 },
        geometry: { type: "Polygon", coordinates: [coords([[-60, -60], [10, -60], [10, 60], [-60, 60], [-60, -60]])] },
      }],
    };
    const plot = coords([[-20, -20], [20, -20], [20, 20], [-20, 20]]);
    expect(resolveSiteContext(plot, zoning, null, null)).toMatchObject({
      inP3Zone: false, crossesZoneBoundary: true,
    });
  });

  it("supports live floor-count override and flags regulatory violations when pushed too tall", () => {
    const preset = PRESET_P3_SITES[0];
    const ctx = resolveSiteContext(preset.polygonLngLat, allZoningGeo, roadsGeo, stationsGeo);
    const overRes = evaluatePlot({
      plotPolygonLngLat: preset.polygonLngLat,
      buildingType: "CONDO",
      frontEdgeIndex: 0,
      roadWidthM: 12.0,
      targetFloorsOverride: 38,
      siteContext: ctx,
    });
    expect(overRes.designs[0].floorCount).toBe(38);
    expect(overRes.designs[0].overallPassed).toBe(false);
  });

  it("differentiates Commercial (>=12m road allows 10k sqm) vs Condo (needs >=16m road) on a 14m road", () => {
    const onNutOrigin: LngLat = [100.596305, 13.709632];
    const largeP3Plot = [
      [-32, -25],
      [32, -25],
      [32, 25],
      [-32, 25],
    ].map(([x, y]) => metersToLngLat([x, y], onNutOrigin));

    const ctx = resolveSiteContext(largeP3Plot, allZoningGeo, roadsGeo, stationsGeo);
    expect(ctx.within500mTransit).toBe(false);

    const condoRes = evaluatePlot({
      plotPolygonLngLat: largeP3Plot,
      buildingType: "CONDO",
      frontEdgeIndex: 0,
      roadWidthM: 14.0,
      siteContext: ctx,
    });
    const commRes = evaluatePlot({
      plotPolygonLngLat: largeP3Plot,
      buildingType: "COMMERCIAL",
      frontEdgeIndex: 0,
      roadWidthM: 14.0,
      siteContext: ctx,
    });

    expect(condoRes.designs[0].totalGfaSqm).toBeLessThanOrEqual(5000.5);
    expect(commRes.designs[0].totalGfaSqm).toBeGreaterThan(5100.0);
  });

  it("auto-fixes self-intersecting and overlapping plot outlines into a similar non-intersecting shape by adding edges", () => {
    const origin: LngLat = [100.533, 13.7586];
    const toGeo = (pts: Array<[number, number]>): LngLat[] =>
      pts.map((pt) => metersToLngLat(pt, origin));

    // 1. Bowtie / figure-8 (4 crossed corners -> non-intersecting hourglass preserving both lobes with added waist edges)
    const bowtie = toGeo([
      [0, 0],
      [40, 30],
      [40, 0],
      [0, 30],
    ]);
    expect(isSimplePlotRing(bowtie)).toBe(false);
    const fixedBowtie = autoFixPlotPolygonLngLat(bowtie);
    expect(isSimplePlotRing(fixedBowtie)).toBe(true);
    expect(fixedBowtie.length).toBeGreaterThan(bowtie.length);
    const fixedBowtieM = fixedBowtie.map((p) => lngLatToMeters(p, origin));
    // Combined area of left + right triangles is 300 + 300 = 600 m² (single-lobe unkink would only be 300 m²)
    expect(ringAreaSqm(fixedBowtieM)).toBeGreaterThan(580);
    expect(ringAreaSqm(fixedBowtieM)).toBeLessThan(720);

    // 2. Collinear folded / overlapping edge spike
    const folded = toGeo([
      [0, 0],
      [28, 0],
      [14, 0],
      [28, 22],
      [0, 22],
    ]);
    expect(isSimplePlotRing(folded)).toBe(false);
    const fixedFolded = autoFixPlotPolygonLngLat(folded);
    expect(isSimplePlotRing(fixedFolded)).toBe(true);
    expect(ringAreaSqm(fixedFolded.map((p) => lngLatToMeters(p, origin)))).toBeGreaterThan(400);
  });
});
