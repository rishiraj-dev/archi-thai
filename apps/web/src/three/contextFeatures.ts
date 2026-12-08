import * as turf from "@turf/turf";
import { MercatorCoordinate, type GeoJSONFeature } from "maplibre-gl";
import { closeRing, type LngLat } from "@gmach/zoning-engine";

export const CONTEXT_TILE_ZOOM = 14;
export const CONTEXT_MIN_ZOOM = 13.5;
export const OVERTURE_ARCHIVE = "https://tiles.overturemaps.org/2026-11-18.0/buildings.pmtiles";

type Footprint = NonNullable<ReturnType<typeof turf.union>>;
type BBox = ReturnType<typeof turf.bbox>;

export interface ContextBuilding {
  footprint: Footprint;
  bounds: BBox;
  heightM: number;
  minHeightM: number;
  buildingId: string;
  use: string;
  outlineOnly: boolean;
}

export interface ContextRoad {
  lineLngLat: LngLat[];
  roadClass: string;
  oneWay: boolean;
  elevationM: number;
}

export type ContextFeature = GeoJSONFeature & {
  layer?: { id: string };
  tile?: { x: number; y: number; z: number };
  _x?: number; _y?: number; _z?: number;
};

export function mergeContextBuildings(features: ContextFeature[]): ContextBuilding[] {
  const grouped = new Map<string, { parts: Footprint[]; building: Omit<ContextBuilding, "footprint" | "bounds"> }>();
  const parentsWithParts = new Set<string>();
  const parentOutlines = new Set<string>();
  for (const feature of features) {
    const { geometry, properties } = feature;
    if ((geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") || properties.is_underground === true) continue;
    const key = String(properties.id ?? feature.id ?? JSON.stringify(geometry.coordinates));
    const parentId = typeof properties.building_id === "string" ? properties.building_id : null;
    if (parentId) parentsWithParts.add(parentId);
    if (properties.has_parts === true) parentOutlines.add(key);
    const part = turf.feature(geometry);
    const existing = grouped.get(key);
    if (existing) {
      existing.parts.push(part);
      continue;
    }
    const heightFromFloors = Number(properties.num_floors ?? 0) * 3;
    const minHeightM = Number(properties.render_min_height ?? properties.min_height ?? Number(properties.min_floor ?? 0) * 3);
    const heightM = Number(properties.render_height ?? properties.height ?? (heightFromFloors || minHeightM + 6));
    grouped.set(key, {
      parts: [part],
      building: {
        buildingId: parentId ?? key,
        use: String(properties.subtype ?? properties.class ?? ""),
        heightM: Number.isFinite(heightM) && heightM > 0 ? heightM : 6,
        minHeightM: Number.isFinite(minHeightM) ? Math.max(0, minHeightM) : 0,
        outlineOnly: properties.hide_3d === true,
      },
    });
  }

  const buildings: ContextBuilding[] = [];
  for (const [id, { parts, building }] of grouped) {
    let footprint = parts[0];
    if (parts.length > 1) {
      try {
        footprint = turf.union(turf.featureCollection(parts)) ?? footprint;
      } catch {
        // Keep all fragments under the same building even if a malformed ring defeats the union.
        const polygons = parts.flatMap(({ geometry }) =>
          geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
        );
        footprint = turf.multiPolygon(polygons);
      }
    }
    buildings.push({
      ...building, footprint, bounds: turf.bbox(footprint),
      outlineOnly: building.outlineOnly || (parentOutlines.has(id) && parentsWithParts.has(id)),
    });
  }
  return buildings;
}

export function contextBuildingsOnPlot(buildings: ContextBuilding[], ring: LngLat[]): Set<string> {
  if (ring.length < 3) return new Set();
  const plot = turf.polygon([closeRing(ring)]);
  const bounds = turf.bbox(plot);
  const overlaps = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  const replaced = buildings.filter((building) =>
    overlaps(bounds, building.bounds) && turf.booleanIntersects(building.footprint, plot)
  );
  const removed = new Set(replaced.map(({ buildingId }) => buildingId));

  // The fallback tiles may lack a link between an outline and its elevated parts.
  for (const building of buildings) {
    if (building.minHeightM === 0 || removed.has(building.buildingId)) continue;
    if (replaced.some((part) => overlaps(building.bounds, part.bounds) &&
        turf.booleanIntersects(building.footprint, part.footprint))) removed.add(building.buildingId);
  }
  return removed;
}

function tileBounds(tile: NonNullable<ContextFeature["tile"]>): BBox {
  const size = 2 ** tile.z;
  const sw = new MercatorCoordinate(tile.x / size, (tile.y + 1) / size, 0).toLngLat();
  const ne = new MercatorCoordinate((tile.x + 1) / size, tile.y / size, 0).toLngLat();
  return [sw.lng, sw.lat, ne.lng, ne.lat];
}

function joinRoadPieces(pieces: LngLat[][]): LngLat[][] {
  const remaining = pieces.slice();
  const result: LngLat[][] = [];
  const close = (a: LngLat, b: LngLat) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.000011;
  while (remaining.length) {
    const line = remaining.pop()!;
    for (const atStart of [false, true]) {
      if (atStart) line.reverse();
      while (remaining.length) {
        const end = line[line.length - 1];
        const matches = remaining.filter((part) => close(part[0], end) || close(part[part.length - 1], end));
        if (matches.length !== 1) break;
        const next = matches[0];
        remaining.splice(remaining.indexOf(next), 1);
        if (!close(next[0], end)) next.reverse();
        line.push(...next.slice(1));
      }
    }
    result.push(line.reverse());
  }
  return result;
}

export function mergeContextRoads(features: ContextFeature[], view?: BBox): ContextRoad[] {
  const grouped = new Map<string, { pieces: LngLat[][]; roadClass: string; oneWay: boolean; elevationM: number }>();
  const boundsByTile = new Map<string, BBox>();
  for (const feature of features) {
    const { geometry, properties, tile } = feature;
    if (geometry.type !== "LineString" && geometry.type !== "MultiLineString") continue;
    const roadClass = String(properties.class ?? "minor");
    if (["path", "rail", "transit", "ferry", "aerialway"].includes(roadClass) || properties.brunnel === "tunnel") continue;

    const elevationM = properties.brunnel === "bridge" ? 4.5 : 0.035;
    const oneWay = Math.abs(Number(properties.oneway)) === 1;
    const key = `${feature.id ?? JSON.stringify(geometry.coordinates)}:${roadClass}:${elevationM}:${oneWay}`;
    const road = grouped.get(key) ?? { pieces: [], roadClass, oneWay, elevationM };
    grouped.set(key, road);
    if (!tile && !view) {
      road.pieces.push(...(geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates) as LngLat[][]);
      continue;
    }
    // Drop the tile buffer so adjacent copies meet once at their shared edge.
    let bounds = view!;
    if (tile) {
      const tileKey = `${tile.z}/${tile.x}/${tile.y}`;
      const extent = boundsByTile.get(tileKey) ?? tileBounds(tile);
      boundsByTile.set(tileKey, extent);
      bounds = view ? [
        Math.max(view[0], extent[0]), Math.max(view[1], extent[1]),
        Math.min(view[2], extent[2]), Math.min(view[3], extent[3]),
      ] : extent;
    }
    if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) continue;
    const clipped = turf.bboxClip(turf.feature(geometry), bounds).geometry;
    if (clipped.type === "LineString") {
      road.pieces.push(clipped.coordinates as LngLat[]);
    } else if (clipped.type === "MultiLineString") {
      road.pieces.push(...clipped.coordinates as LngLat[][]);
    }
  }

  return [...grouped.values()].flatMap(({ pieces, roadClass, oneWay, elevationM }) =>
    joinRoadPieces(pieces.filter((piece) => piece.length >= 2))
      .map((lineLngLat) => ({ lineLngLat, roadClass, oneWay, elevationM }))
  );
}
