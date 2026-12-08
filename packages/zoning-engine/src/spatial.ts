import * as turf from "@turf/turf";
import { closeRing, computeOriginLngLat, isSimplePlotRing, lngLatToMeters, sanitizePlotPolygonLngLat, stripClosingPoint } from "./geometry";
import type { LngLat, Point2D, ResolvedSiteContext } from "./types";

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: {
      type: string;
      coordinates: unknown;
    };
    properties: Record<string, unknown> | null;
  }>;
}

const geometryBounds = new WeakMap<object, ReturnType<typeof turf.bbox>>();
function boundsOf(feature: object) {
  let bounds = geometryBounds.get(feature);
  if (!bounds) {
    bounds = turf.bbox(feature as never);
    geometryBounds.set(feature, bounds);
  }
  return bounds;
}

/** Resolve zoning and transit from the parcel, and the BMA road from the selected frontage. */
export function resolveSiteContext(
  plotPolygonLngLat: LngLat[],
  zoningGeoJson: GeoJsonFeatureCollection | null,
  roadsGeoJson: GeoJsonFeatureCollection | null,
  stationsGeoJson: GeoJsonFeatureCollection | null,
  selectedEdgeIndex?: number,
): ResolvedSiteContext {
  const openRing = stripClosingPoint(plotPolygonLngLat);
  const simpleOutline = isSimplePlotRing(openRing);
  const sanitized = simpleOutline ? openRing : sanitizePlotPolygonLngLat(openRing);
  const origin = computeOriginLngLat(sanitized);

  let inP3Zone = !zoningGeoJson;
  let detectedZoneCodeTh = zoningGeoJson ? "Outside BMA Map" : "พ.๓";
  let subzoneCodeTh: string | null = null;
  let farFromGis = 7;
  let osrPercentFromGis = 4.5;
  let crossesZoneBoundary = false;

  if (zoningGeoJson && sanitized.length >= 3) {
    const plot = turf.polygon([closeRing(sanitized)]);
    const area = turf.area(plot);
    const bounds = turf.bbox(plot);
    const p3Areas: Array<ReturnType<typeof turf.intersect>> = [];
    let bestArea = 0;
    let bestProps: Record<string, unknown> = {};
    let minFar = Infinity;
    let maxOsr = 0;
    for (const feature of zoningGeoJson.features) {
      const gtype = feature.geometry?.type;
      if (gtype !== "Polygon" && gtype !== "MultiPolygon") continue;
      const box = boundsOf(feature);
      if (box[0] > bounds[2] || box[2] < bounds[0] || box[1] > bounds[3] || box[3] < bounds[1]) continue;
      try {
        const overlap = turf.intersect(turf.featureCollection([plot, feature as never]));
        if (!overlap) continue;
        const overlapArea = turf.area(overlap);
        if (overlapArea > bestArea) {
          bestArea = overlapArea;
          bestProps = feature.properties ?? {};
        }
        const props = feature.properties ?? {};
        const zone = props.LUP_ZONE ?? props.zone;
        if ((zone === "พ.๓" || zone === "พ.3") && overlapArea > Math.min(0.2, area * 0.005)) {
          p3Areas.push(overlap);
          minFar = Math.min(minFar, Number(props.LUP_FAR ?? props.far) || 7);
          maxOsr = Math.max(maxOsr, Number(props.LUP_OSR ?? props.osr) || 4.5);
        }
      } catch {
        // Skip malformed zoning geometry.
      }
    }

    detectedZoneCodeTh = String(bestProps.LUP_ZONE ?? bestProps.zone ?? "Outside BMA Map");
    subzoneCodeTh = (bestProps.LUP_SUBZON ?? bestProps.subzone ?? null) as string | null;
    const areas = p3Areas.filter((part) => part !== null);
    const coverage = areas.length > 1 ? turf.union(turf.featureCollection(areas)) : areas[0];
    inP3Zone = !!coverage && area > 0 && area - turf.area(coverage) <= Math.min(0.5, area * 0.005);
    crossesZoneBoundary = areas.length > 0 && !inP3Zone;
    if (inP3Zone) {
      farFromGis = minFar;
      osrPercentFromGis = maxOsr;
      if (areas.length > 1) subzoneCodeTh = null;
    }
  }

  let nearestStationName: string | null = null;
  let nearestStationDistanceM: number | null = null;
  let nearestStationCoord: LngLat | null = null;

  if (stationsGeoJson && stationsGeoJson.features.length > 0) {
    const EARTH_RADIUS_M = 6371008.8;
    const DEG_TO_RAD = Math.PI / 180;
    const lat1Rad = origin[1] * DEG_TO_RAD;
    const cosLat1 = Math.cos(lat1Rad);
    let bestDistM = Infinity;
    for (const st of stationsGeoJson.features) {
      if (!st.geometry || st.geometry.type !== "Point") continue;
      const coords = st.geometry.coordinates as number[];
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const dLat = (coords[1] - origin[1]) * DEG_TO_RAD;
      const dLng = (coords[0] - origin[0]) * DEG_TO_RAD;
      const sinHalfLat = Math.sin(dLat * 0.5);
      const sinHalfLng = Math.sin(dLng * 0.5);
      const a =
        sinHalfLat * sinHalfLat +
        cosLat1 * Math.cos(coords[1] * DEG_TO_RAD) * sinHalfLng * sinHalfLng;
      const d = 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
      if (d < bestDistM) {
        bestDistM = d;
        nearestStationCoord = [coords[0], coords[1]];
        const p = st.properties ?? {};
        nearestStationName =
          (typeof p.name_en === "string" && p.name_en) ||
          (typeof p.name === "string" && p.name) ||
          (typeof p.name_th === "string" && p.name_th) ||
          "Transit Station";
      }
    }
    if (Number.isFinite(bestDistM)) {
      nearestStationDistanceM = bestDistM;
    }
  }

  const points = openRing.map((p) => lngLatToMeters(p, origin));
  const edges = points.map((a, index) => {
    const b = points[(index + 1) % points.length];
    return {
      length: Math.hypot(b[0] - a[0], b[1] - a[1]),
      samples: [0.2, 0.5, 0.8].map((t): Point2D => [
        a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t,
      ]),
    };
  });
  const nearest = edges.map(() => ({ distance: Infinity, width: 0, name: null as string | null }));
  const margin = 0.001;
  const plotBounds = turf.bbox(turf.multiPoint(openRing.length ? openRing : [origin]));
  for (const road of roadsGeoJson?.features ?? []) {
    const gtype = road.geometry?.type;
    if (gtype !== "LineString" && gtype !== "MultiLineString") continue;
    const box = boundsOf(road);
    if (box[0] > plotBounds[2] + margin || box[2] < plotBounds[0] - margin ||
        box[1] > plotBounds[3] + margin || box[3] < plotBounds[1] - margin) continue;
    const props = road.properties ?? {};
    const width = Number(props.RIDEOFWAY || props.ROAD_WIDTH || 0);
    const name = String(props.TRANS_NAME ?? "").trim() || String(props.Name ?? "").trim() || null;
    const lines = (gtype === "LineString" ? [road.geometry.coordinates] : road.geometry.coordinates) as LngLat[][];
    for (const line of lines) {
      const coords = line.map((p) => lngLatToMeters(p, origin));
      edges.forEach(({ samples }, index) => {
        const distances = samples.map(() => Infinity);
        for (let i = 1; i < coords.length; i++) {
          const [x, y] = coords[i - 1];
          const dx = coords[i][0] - x;
          const dy = coords[i][1] - y;
          const lengthSquared = dx * dx + dy * dy;
          if (lengthSquared === 0) continue;
          samples.forEach(([sx, sy], j) => {
            const t = Math.max(0, Math.min(1, ((sx - x) * dx + (sy - y) * dy) / lengthSquared));
            distances[j] = Math.min(distances[j], Math.hypot(sx - x - t * dx, sy - y - t * dy));
          });
        }
        const distance = distances.reduce((sum, meters) => sum + meters, 0) / samples.length;
        if (distance < nearest[index].distance && distance <= Math.max(20, width / 2 + 12)) {
          nearest[index] = { distance, width, name };
        }
      });
    }
  }

  let autoFrontEdgeIndex = 0;
  for (let i = 1; i < edges.length; i++) {
    const best = nearest[autoFrontEdgeIndex].distance;
    if (nearest[i].distance < best || (nearest[i].distance === best && edges[i].length > edges[autoFrontEdgeIndex].length)) {
      autoFrontEdgeIndex = i;
    }
  }
  const selectedRoad = nearest[selectedEdgeIndex ?? autoFrontEdgeIndex];
  const detectedRoadName = selectedRoad?.name ?? null;
  const detectedRoadWidthKnown = Number.isFinite(selectedRoad?.width) && (selectedRoad?.width ?? 0) > 0;
  const detectedRoadWidthM = detectedRoadWidthKnown ? selectedRoad.width : 16;

  return {
    inP3Zone,
    simpleOutline,
    crossesZoneBoundary,
    detectedZoneCodeTh,
    subzoneCodeTh,
    farFromGis,
    osrPercentFromGis,
    detectedRoadName,
    detectedRoadWidthM,
    detectedRoadWidthKnown,
    autoFrontEdgeIndex,
    nearestStationName,
    nearestStationDistanceM,
    nearestStationCoord,
    within500mTransit: nearestStationDistanceM !== null && nearestStationDistanceM <= 500,
  };
}
