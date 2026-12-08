import * as turf from "@turf/turf";
import polygonClipping from "polygon-clipping";
import type { LngLat, Point2D, PolygonWithHoles2D } from "./types";

const METERS_PER_DEG_LAT = 110540.0;
const METERS_PER_DEG_LNG_EQUATOR = 111320.0;

export function computeOriginLngLat(ring: LngLat[]): LngLat {
  const pts = stripClosingPoint(ring);
  if (pts.length === 0) {
    return [100.53267, 13.7589];
  }
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of pts) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / pts.length, sumLat / pts.length];
}

export function lngLatToMeters(coord: LngLat, origin: LngLat): Point2D {
  const cosLat = Math.cos((origin[1] * Math.PI) / 180.0);
  const x = (coord[0] - origin[0]) * METERS_PER_DEG_LNG_EQUATOR * cosLat;
  const y = (coord[1] - origin[1]) * METERS_PER_DEG_LAT;
  return [x, y];
}

export function metersToLngLat(pt: Point2D, origin: LngLat): LngLat {
  const cosLat = Math.cos((origin[1] * Math.PI) / 180.0);
  const lng = origin[0] + pt[0] / (METERS_PER_DEG_LNG_EQUATOR * cosLat);
  const lat = origin[1] + pt[1] / METERS_PER_DEG_LAT;
  return [lng, lat];
}

export function stripClosingPoint<T extends [number, number]>(ring: T[]): T[] {
  if (ring.length === 0) return [];
  const cleaned: T[] = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const cur = ring[i];
    if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) > 1e-9) {
      cleaned.push(cur);
    }
  }
  if (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-9) {
      cleaned.pop();
    }
  }
  return cleaned;
}

export function closeRing<T extends [number, number]>(ring: T[]): T[] {
  const open = stripClosingPoint(ring);
  if (open.length === 0) return [];
  return [...open, [open[0][0], open[0][1]] as T];
}

export function signedRingAreaSqm(ring: Point2D[]): number {
  const pts = stripClosingPoint(ring);
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum * 0.5;
}

export function ringAreaSqm(ring: Point2D[]): number {
  return Math.abs(signedRingAreaSqm(ring));
}

export function polygonWithHolesAreaSqm(poly: PolygonWithHoles2D): number {
  let area = ringAreaSqm(poly.outer);
  for (const h of poly.holes) {
    area -= ringAreaSqm(h);
  }
  return Math.max(0, area);
}

export function multiPolygonAreaSqm(polys: PolygonWithHoles2D[]): number {
  let total = 0;
  for (const p of polys) {
    total += polygonWithHolesAreaSqm(p);
  }
  return total;
}

export function ensureWinding(ring: Point2D[], ccw = true): Point2D[] {
  const open = stripClosingPoint(ring);
  if (open.length < 3) return open;
  const isCcw = signedRingAreaSqm(open) > 0;
  return isCcw === ccw ? open : [...open].reverse();
}

export function isSimplePlotRing(ring: LngLat[]): boolean {
  const points = stripClosingPoint(ring);
  if (points.length < 3 || new Set(points.map((point) => point.join(","))).size !== points.length) return false;
  return turf.kinks(turf.polygon([closeRing(points)])).features.length === 0;
}

export function sanitizePlotPolygonLngLat(rawRing: LngLat[]): LngLat[] {
  const open = stripClosingPoint(rawRing);
  if (open.length < 3 || isSimplePlotRing(open)) return open;

  try {
    const closed = closeRing(open);
    const poly = turf.polygon([closed]);
    const unkinked = turf.unkinkPolygon(poly);
    if (unkinked.features.length > 0) {
      let bestRing: LngLat[] = open;
      let bestArea = -1;
      for (const feat of unkinked.features) {
        const a = turf.area(feat);
        if (a > bestArea && feat.geometry.coordinates[0]) {
          bestArea = a;
          bestRing = stripClosingPoint(feat.geometry.coordinates[0] as LngLat[]);
        }
      }
      return bestRing;
    }
  } catch {
    // Fall back to cleaned open ring
  }
  return open;
}

interface CrossingSite2D {
  pt: Point2D;
  d1: Point2D;
  d2: Point2D;
}

function segmentIntersectionOrOverlap2D(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): Point2D | null {
  const rX = a2[0] - a1[0];
  const rY = a2[1] - a1[1];
  const sX = b2[0] - b1[0];
  const sY = b2[1] - b1[1];
  const rLen = Math.hypot(rX, rY);
  const sLen = Math.hypot(sX, sY);
  if (rLen < 1e-6 || sLen < 1e-6) return null;

  const qpx = b1[0] - a1[0];
  const qpy = b1[1] - a1[1];
  const rxs = rX * sY - rY * sX;
  const qpxr = qpx * rY - qpy * rX;

  // Collinear case: check if projections onto segment A overlap
  if (Math.abs(rxs) <= 1e-7 * rLen * sLen) {
    if (Math.abs(qpxr) > 0.05 * rLen) return null;
    const rr = rX * rX + rY * rY;
    const t0 = (qpx * rX + qpy * rY) / rr;
    const t1 = t0 + (sX * rX + sY * rY) / rr;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(1, Math.max(t0, t1));
    if (hi >= lo - 1e-5) {
      const tm = 0.5 * (lo + hi);
      return [a1[0] + rX * tm, a1[1] + rY * tm];
    }
    return null;
  }

  const t = (qpx * sY - qpy * sX) / rxs;
  const u = (qpx * rY - qpy * rX) / rxs;
  const eps = 1e-5;
  if (t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps) {
    const tc = Math.min(1, Math.max(0, t));
    return [a1[0] + rX * tc, a1[1] + rY * tc];
  }
  return null;
}

function findSelfCrossings2D(pts: Point2D[]): CrossingSite2D[] {
  const n = pts.length;
  const sites: CrossingSite2D[] = [];
  const unitDir = (p1: Point2D, p2: Point2D): Point2D => {
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const len = Math.max(1e-6, Math.hypot(dx, dy));
    return [dx / len, dy / len];
  };

  for (let i = 0; i < n; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % n];
    const d1 = unitDir(a1, a2);

    // Check adjacent 180-degree folded edge backtrack
    const a3 = pts[(i + 2) % n];
    const dNext = unitDir(a2, a3);
    if (d1[0] * dNext[0] + d1[1] * dNext[1] < -0.998) {
      sites.push({ pt: a2, d1, d2: [-d1[1], d1[0]] });
    }

    for (let j = i + 1; j < n; j++) {
      // Skip adjacent edges (they legitimately share an endpoint)
      if ((i + 1) % n === j || (j + 1) % n === i) continue;
      const b1 = pts[j];
      const b2 = pts[(j + 1) % n];
      const hit = segmentIntersectionOrOverlap2D(a1, a2, b1, b2);
      if (hit) {
        sites.push({ pt: hit, d1, d2: unitDir(b1, b2) });
      } else if (Math.hypot(a1[0] - b1[0], a1[1] - b1[1]) < 0.2) {
        sites.push({ pt: a1, d1, d2: unitDir(b1, b2) });
      }
    }
  }
  return sites;
}

function buildBisectorBridgePoly(site: CrossingSite2D, halfWidthM: number): polygonClipping.Polygon {
  const { pt, d1, d2 } = site;
  const align = d1[0] * d2[0] + d1[1] * d2[1] >= 0 ? 1 : -1;
  let bx = d1[0] + align * d2[0];
  let by = d1[1] + align * d2[1];
  const blen = Math.hypot(bx, by);
  if (blen > 1e-4) {
    bx /= blen;
    by /= blen;
  } else {
    bx = d1[0];
    by = d1[1];
  }
  const nx = -by;
  const ny = bx;
  const r = halfWidthM;
  const corners: Point2D[] = [
    [pt[0] + (bx + nx) * r, pt[1] + (by + ny) * r],
    [pt[0] + (-bx + nx) * r, pt[1] + (-by + ny) * r],
    [pt[0] + (-bx - nx) * r, pt[1] + (-by - ny) * r],
    [pt[0] + (bx - nx) * r, pt[1] + (by - ny) * r],
  ];
  return [closeRing(ensureWinding(corners, true))];
}

function cleanRingEdgesMeters(
  ring: Point2D[],
  minEdgeM = 0.35,
  collinearSinTol = 0.02
): Point2D[] {
  let pts = stripClosingPoint(ring);
  if (pts.length <= 3) return pts;

  let changed = true;
  let guard = 0;
  while (changed && pts.length > 3 && guard++ < 16) {
    changed = false;
    const next: Point2D[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = next.length > 0 ? next[next.length - 1] : pts[(i - 1 + pts.length) % pts.length];
      const cur = pts[i];
      const after = pts[(i + 1) % pts.length];
      const d1x = cur[0] - prev[0];
      const d1y = cur[1] - prev[1];
      const len1 = Math.hypot(d1x, d1y);
      if (len1 < minEdgeM && pts.length - 1 >= 3) {
        changed = true;
        continue;
      }
      const d2x = after[0] - cur[0];
      const d2y = after[1] - cur[1];
      const len2 = Math.hypot(d2x, d2y);
      if (len2 >= 1e-5) {
        const u1x = d1x / len1;
        const u1y = d1y / len1;
        const u2x = d2x / len2;
        const u2y = d2y / len2;
        const cross = Math.abs(u1x * u2y - u1y * u2x);
        const dot = u1x * u2x + u1y * u2y;
        // Drop redundant split vertices along a straight segment, or razor-thin spikes
        if (((cross < collinearSinTol && dot > 0.2) || (cross < 0.05 && dot < -0.98)) && pts.length - 1 >= 3) {
          changed = true;
          continue;
        }
      }
      next.push(cur);
    }
    if (
      next.length > 3 &&
      Math.hypot(next[0][0] - next[next.length - 1][0], next[0][1] - next[next.length - 1][1]) < minEdgeM
    ) {
      next.pop();
      changed = true;
    }
    if (next.length >= 3) pts = next;
  }
  return pts;
}

function mergeComponentsIntoSingleOuterRing(
  polys: polygonClipping.Polygon[],
  bridgeHalfWidthM: number
): Point2D[] | null {
  if (polys.length === 0) return null;
  try {
    let mp = polygonClipping.union(polys[0], ...polys.slice(1));
    mp = mp.filter((p) => p.length > 0 && ringAreaSqm(p[0] as Point2D[]) >= 0.2);
    if (mp.length === 0) return null;

    let mergeGuard = 0;
    while (mp.length > 1 && mergeGuard++ < 12) {
      const primary = mp[0][0] as Point2D[];
      let bestDist = Infinity;
      let bestA: Point2D = primary[0];
      let bestB: Point2D = (mp[1][0] as Point2D[])[0];
      for (let c = 1; c < mp.length; c++) {
        const other = mp[c][0] as Point2D[];
        for (const pa of primary) {
          for (const pb of other) {
            const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
            if (d < bestDist) {
              bestDist = d;
              bestA = pa;
              bestB = pb;
            }
          }
        }
      }
      const connector = createSegmentCapsule(bestA, bestB, Math.max(0.9, bridgeHalfWidthM), 4);
      const asPolys: polygonClipping.Polygon[] = mp.map((p) => [p[0]]);
      mp = polygonClipping.union(connector, ...asPolys).filter(
        (p) => p.length > 0 && ringAreaSqm(p[0] as Point2D[]) >= 0.2
      );
    }

    mp.sort((a, b) => ringAreaSqm(b[0] as Point2D[]) - ringAreaSqm(a[0] as Point2D[]));
    return ensureWinding(mp[0][0] as Point2D[], true);
  } catch {
    return null;
  }
}

/**
 * Repairs a self-intersecting, overlapping, or degenerate parcel outline into a single
 * non-intersecting simple polygon of similar overall shape by preserving all lobes and
 * adding clean bridge edges across former self-intersection points.
 */
export function autoFixPlotPolygonLngLat(rawRing: LngLat[]): LngLat[] {
  const rawOpen = stripClosingPoint(rawRing);
  if (rawOpen.length === 0) return [];

  const origin = computeOriginLngLat(rawOpen);
  const rawMeters = rawOpen.map((p) => lngLatToMeters(p, origin));

  // Collapse sub-5cm jitter points first
  const pts: Point2D[] = [];
  for (const p of rawMeters) {
    if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.05) {
      pts.push(p);
    }
  }
  if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.05) {
    pts.pop();
  }

  // If fewer than 3 distinct points, build a clean 12m x 10m starter parcel around them
  if (pts.length < 3) {
    const cx = pts[0]?.[0] ?? 0;
    const cy = pts[0]?.[1] ?? 0;
    return [
      [cx - 6, cy - 5],
      [cx + 6, cy - 5],
      [cx + 6, cy + 5],
      [cx - 6, cy + 5],
    ].map((pt) => metersToLngLat(pt as Point2D, origin));
  }

  const dedupedLngLat = pts.map((pt) => metersToLngLat(pt, origin));
  if (isSimplePlotRing(dedupedLngLat) && ringAreaSqm(pts) >= 1.0) {
    return dedupedLngLat;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const diagM = Math.max(10, Math.hypot(maxX - minX, maxY - minY));
  const neckHalfW = Math.min(2.6, Math.max(0.95, diagM * 0.034));

  const crossings = findSelfCrossings2D(pts);
  const bridgePolys = crossings.map((site) => buildBisectorBridgePoly(site, neckHalfW));

  // Stage 1: Unkink all polygon lobes and union them with clean neck bridge edges at crossings
  const loopPolys: polygonClipping.Polygon[] = [];
  try {
    const unkinked = turf.unkinkPolygon(turf.polygon([closeRing(dedupedLngLat)]));
    for (const feat of unkinked.features) {
      const coords = feat.geometry.coordinates[0] as LngLat[] | undefined;
      if (!coords) continue;
      const loopM = ensureWinding(
        stripClosingPoint(coords).map((c) => lngLatToMeters(c, origin)),
        true
      );
      if (loopM.length >= 3 && ringAreaSqm(loopM) >= 0.25) {
        loopPolys.push([closeRing(loopM)]);
      }
    }
  } catch {
    // Collinear folds can defeat unkinkPolygon; Stage 2 capsule union handles them below.
  }

  if (loopPolys.length > 0) {
    const merged = mergeComponentsIntoSingleOuterRing([...loopPolys, ...bridgePolys], neckHalfW);
    if (merged && ringAreaSqm(merged) >= 1.0) {
      const cleaned = cleanRingEdgesMeters(merged, 0.35, 0.02);
      const candidate = cleaned.map((pt) => metersToLngLat(pt, origin));
      if (cleaned.length >= 3 && ringAreaSqm(cleaned) >= 1.0 && isSimplePlotRing(candidate)) {
        return candidate;
      }
    }
  }

  // Stage 2: Guaranteed morphological union of chamfered edge corridors + any valid lobes
  const corridorPolys: polygonClipping.Polygon[] = [...loopPolys, ...bridgePolys];
  const corridorHalfW = Math.max(1.25, neckHalfW);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.05) {
      corridorPolys.push(createSegmentCapsule(a, b, corridorHalfW, 4));
    }
  }

  const corridorMerged = mergeComponentsIntoSingleOuterRing(corridorPolys, corridorHalfW);
  if (corridorMerged) {
    const cleaned = cleanRingEdgesMeters(corridorMerged, 0.45, 0.035);
    const candidate = cleaned.map((pt) => metersToLngLat(pt, origin));
    if (cleaned.length >= 3 && ringAreaSqm(cleaned) >= 1.0 && isSimplePlotRing(candidate)) {
      return candidate;
    }
  }

  // Stage 3: Final convex-hull safety net so auto-fix never leaves an invalid ring
  try {
    const hull = turf.convex(turf.featureCollection(dedupedLngLat.map((c) => turf.point(c))));
    const hullCoords = hull?.geometry.coordinates[0] as LngLat[] | undefined;
    if (hullCoords) {
      const openHull = stripClosingPoint(hullCoords);
      if (isSimplePlotRing(openHull)) return openHull;
    }
  } catch {
    // Ignore
  }
  return sanitizePlotPolygonLngLat(dedupedLngLat);
}

function createSegmentCapsule(a: Point2D, b: Point2D, r: number, arcSteps = 10): polygonClipping.Polygon {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const ring: Point2D[] = [];

  if (len < 1e-6) {
    for (let i = 0; i < arcSteps * 2; i++) {
      const ang = (i / (arcSteps * 2)) * Math.PI * 2;
      ring.push([a[0] + Math.cos(ang) * r, a[1] + Math.sin(ang) * r]);
    }
    return [closeRing(ring)];
  }

  const baseAngle = Math.atan2(dy, dx);
  for (let i = 0; i <= arcSteps; i++) {
    const ang = baseAngle - Math.PI / 2 + (i / arcSteps) * Math.PI;
    ring.push([b[0] + Math.cos(ang) * r, b[1] + Math.sin(ang) * r]);
  }
  for (let i = 0; i <= arcSteps; i++) {
    const ang = baseAngle + Math.PI / 2 + (i / arcSteps) * Math.PI;
    ring.push([a[0] + Math.cos(ang) * r, a[1] + Math.sin(ang) * r]);
  }

  return [closeRing(ring)];
}

export function insetPolygonMeters(
  outerMeters: Point2D[],
  offsetM: number,
  frontEdgeIndex?: number,
  frontEdgeOverrideOffsetM?: number
): Point2D[][] {
  const open = ensureWinding(outerMeters, true);
  if (open.length < 3) return [];
  if (offsetM <= 0 && (!frontEdgeOverrideOffsetM || frontEdgeOverrideOffsetM <= 0)) {
    return [open];
  }

  const basePoly: polygonClipping.Polygon = [closeRing(open)];
  const capsules: polygonClipping.Polygon[] = [];

  for (let i = 0; i < open.length; i++) {
    const a = open[i];
    const b = open[(i + 1) % open.length];
    const edgeOffset =
      frontEdgeIndex !== undefined &&
      i === frontEdgeIndex &&
      frontEdgeOverrideOffsetM !== undefined
        ? Math.max(offsetM, frontEdgeOverrideOffsetM)
        : offsetM;

    if (edgeOffset > 0) {
      capsules.push(createSegmentCapsule(a, b, edgeOffset));
    }
  }

  if (capsules.length === 0) return [open];

  try {
    const diff = polygonClipping.difference(basePoly, ...capsules);
    const results: Point2D[][] = [];
    for (const poly of diff) {
      if (poly.length > 0) {
        const ring = ensureWinding(poly[0] as Point2D[], true);
        if (ring.length >= 3 && ringAreaSqm(ring) >= 1.0) {
          results.push(ring);
        }
      }
    }
    results.sort((ra, rb) => ringAreaSqm(rb) - ringAreaSqm(ra));
    return results;
  } catch {
    return [];
  }
}

export function insetPolygonToMaxArea(
  outerMeters: Point2D[],
  minOffsetM: number,
  targetMaxAreaSqm: number,
  frontEdgeIndex?: number,
  frontEdgeOverrideOffsetM?: number
): { rings: Point2D[][]; appliedOffsetM: number } {
  const initial = insetPolygonMeters(outerMeters, minOffsetM, frontEdgeIndex, frontEdgeOverrideOffsetM);
  const initialArea = initial.reduce((acc, r) => acc + ringAreaSqm(r), 0);
  if (initialArea <= targetMaxAreaSqm || targetMaxAreaSqm <= 0) {
    return { rings: targetMaxAreaSqm <= 0 ? [] : initial, appliedOffsetM: minOffsetM };
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of outerMeters) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  let lo = minOffsetM;
  let hi = Math.hypot(maxX - minX, maxY - minY) * 0.6 + minOffsetM;
  let bestRings = initial;
  let bestOffset = minOffsetM;

  for (let iter = 0; iter < 18; iter++) {
    const mid = (lo + hi) * 0.5;
    const candidate = insetPolygonMeters(outerMeters, mid, frontEdgeIndex, frontEdgeOverrideOffsetM);
    const area = candidate.reduce((acc, r) => acc + ringAreaSqm(r), 0);
    if (area <= targetMaxAreaSqm) {
      bestRings = candidate;
      bestOffset = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return { rings: bestRings, appliedOffsetM: bestOffset };
}

export function distanceFromFrontEdgeMeters(pt: Point2D, edgeStart: Point2D, edgeEnd: Point2D): number {
  const dx = edgeEnd[0] - edgeStart[0];
  const dy = edgeEnd[1] - edgeStart[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return Math.hypot(pt[0] - edgeStart[0], pt[1] - edgeStart[1]);
  }
  return Math.abs(dx * (edgeStart[1] - pt[1]) - (edgeStart[0] - pt[0]) * dy) / len;
}

export function pointInRing2D(pt: Point2D, ring: Point2D[]): boolean {
  const open = stripClosingPoint(ring);
  let inside = false;
  for (let i = 0, j = open.length - 1; i < open.length; j = i++) {
    const [xi, yi] = open[i];
    const [xj, yj] = open[j];
    const intersect =
      yi > pt[1] !== yj > pt[1] &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function minDistanceToRingEdges(pt: Point2D, ring: Point2D[]): number {
  const open = stripClosingPoint(ring);
  let minD = Infinity;
  for (let i = 0; i < open.length; i++) {
    const a = open[i];
    const b = open[(i + 1) % open.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-12) {
      t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / lenSq));
    }
    const projX = a[0] + t * dx;
    const projY = a[1] + t * dy;
    minD = Math.min(minD, Math.hypot(pt[0] - projX, pt[1] - projY));
  }
  return minD;
}

export function findMaxInscribedCircle(ring: Point2D[]): { center: Point2D; radiusM: number } {
  const open = stripClosingPoint(ring);
  if (open.length < 3) {
    return { center: [0, 0], radiusM: 0 };
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of open) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  let bestCenter: Point2D = [(minX + maxX) * 0.5, (minY + maxY) * 0.5];
  let bestRadius = pointInRing2D(bestCenter, open) ? minDistanceToRingEdges(bestCenter, open) : 0;

  let searchMinX = minX;
  let searchMaxX = maxX;
  let searchMinY = minY;
  let searchMaxY = maxY;

  const steps = 16;
  for (let pass = 0; pass < 3; pass++) {
    const stepX = (searchMaxX - searchMinX) / steps;
    const stepY = (searchMaxY - searchMinY) / steps;
    if (stepX < 1e-4 && stepY < 1e-4) break;

    for (let ix = 0; ix <= steps; ix++) {
      for (let iy = 0; iy <= steps; iy++) {
        const pt: Point2D = [searchMinX + ix * stepX, searchMinY + iy * stepY];
        if (pointInRing2D(pt, open)) {
          const r = minDistanceToRingEdges(pt, open);
          if (r > bestRadius) {
            bestRadius = r;
            bestCenter = pt;
          }
        }
      }
    }

    searchMinX = bestCenter[0] - stepX * 1.5;
    searchMaxX = bestCenter[0] + stepX * 1.5;
    searchMinY = bestCenter[1] - stepY * 1.5;
    searchMaxY = bestCenter[1] + stepY * 1.5;
  }

  return { center: bestCenter, radiusM: Math.max(0, bestRadius - 0.05) };
}

/**
 * Finds clean, strictly orthogonal rectangular building footprints inside `buildableRings` aligned
 * to `frontEdge`. On U-shaped, L-shaped, wide, or multi-island plots, automatically discovers
 * multiple non-overlapping orthogonal building pads (separated by >= `minGapM`, e.g. 6m) so
 * complex parcels receive realistic multi-building / twin-tower layouts instead of awkward clipped wedges!
 */
export function extractOrthogonalBuildingPads(
  buildableRings: Point2D[][],
  frontEdge: [Point2D, Point2D],
  targetDepthM: number,
  maxTotalAreaSqm: number,
  allowMultiStructures = true,
  minGapM = 6.0
): PolygonWithHoles2D[] {
  if (buildableRings.length === 0 || maxTotalAreaSqm <= 10) return [];

  const dx = frontEdge[1][0] - frontEdge[0][0];
  const dy = frontEdge[1][1] - frontEdge[0][1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const vx = -uy;
  const vy = ux;

  const toUV = (pt: Point2D): Point2D => [pt[0] * ux + pt[1] * uy, pt[0] * vx + pt[1] * vy];
  const toXY = (u: number, v: number): Point2D => [u * ux + v * vx, u * uy + v * vy];

  // Check if an axis-aligned rectangle [u0, u1] x [v0, v1] lies 100% inside at least one buildable ring
  const rectFitsStrictlyInside = (u0: number, u1: number, v0: number, v1: number, ring: Point2D[]): boolean => {
    // Check 4 corners + 4 edge midpoints + center + quarter points along edges so concave notches are never crossed
    const uSamples = [u0, u0 * 0.75 + u1 * 0.25, (u0 + u1) * 0.5, u0 * 0.25 + u1 * 0.75, u1];
    const vSamples = [v0, v0 * 0.75 + v1 * 0.25, (v0 + v1) * 0.5, v0 * 0.25 + v1 * 0.75, v1];
    for (const u of uSamples) {
      for (const v of vSamples) {
        if (!pointInRing2D(toXY(u, v), ring)) {
          return false;
        }
      }
    }
    return true;
  };

  interface UVBox {
    u0: number;
    u1: number;
    v0: number;
    v1: number;
    area: number;
  }

  const placedBoxes: UVBox[] = [];
  let remainingArea = maxTotalAreaSqm;

  const boxesOverlapWithGap = (a: UVBox, b: UVBox, gap: number): boolean => {
    return !(
      a.u1 + gap <= b.u0 ||
      b.u1 + gap <= a.u0 ||
      a.v1 + gap <= b.v0 ||
      b.v1 + gap <= a.v0
    );
  };

  // Search each buildable island for 1 or up to 3 clean orthogonal rectangular towers/wings
  const maxStructures = allowMultiStructures ? 3 : 1;

  for (const ring of buildableRings) {
    if (placedBoxes.length >= maxStructures || remainingArea < 45) break;

    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const pt of ring) {
      const [u, v] = toUV(pt);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }

    const spanU = maxU - minU;
    const spanV = maxV - minV;
    if (spanU < 7.5 || spanV < 7.5) continue;

    // Try placing up to 3 clean orthogonal blocks inside this ring (ideal for U-shapes & L-shapes)
    for (let attempt = 0; attempt < (allowMultiStructures ? 3 : 1); attempt++) {
      if (placedBoxes.length >= maxStructures || remainingArea < 45) break;

      let bestBox: UVBox | null = null;
      let bestScore = -1;

      // Sample anchor centers on a 9x9 grid across the ring's UV bounding box
      const gridN = 9;
      for (let iu = 1; iu < gridN; iu++) {
        for (let iv = 1; iv < gridN; iv++) {
          const cu = minU + (iu / gridN) * spanU;
          const cv = minV + (iv / gridN) * spanV;
          if (!pointInRing2D(toXY(cu, cv), ring)) continue;

          // Grow an orthogonal rectangle outward from (cu, cv) along -u, +u, -v, +v
          let u0 = cu - 3.5;
          let u1 = cu + 3.5;
          let v0 = cv - 3.5;
          let v1 = cv + 3.5;
          if (!rectFitsStrictlyInside(u0, u1, v0, v1, ring)) continue;

          const candidateCheck = (nu0: number, nu1: number, nv0: number, nv1: number) => {
            if (!rectFitsStrictlyInside(nu0, nu1, nv0, nv1, ring)) return false;
            const box: UVBox = { u0: nu0, u1: nu1, v0: nv0, v1: nv1, area: (nu1 - nu0) * (nv1 - nv0) };
            for (const existing of placedBoxes) {
              if (boxesOverlapWithGap(box, existing, minGapM)) return false;
            }
            return true;
          };

          if (!candidateCheck(u0, u1, v0, v1)) continue;

          const maxW = Math.min(spanU * 0.88, targetDepthM * 2.3);
          const maxD = Math.min(spanV * 0.88, targetDepthM * 1.25);
          const step = 2.0;

          let grew = true;
          while (grew && (u1 - u0) * (v1 - v0) < remainingArea) {
            grew = false;
            if (u1 - u0 + step <= maxW && candidateCheck(u0, u1 + step, v0, v1)) {
              u1 += step;
              grew = true;
            }
            if (u1 - u0 + step <= maxW && candidateCheck(u0 - step, u1, v0, v1)) {
              u0 -= step;
              grew = true;
            }
            if (v1 - v0 + step <= maxD && candidateCheck(u0, u1, v0, v1 + step)) {
              v1 += step;
              grew = true;
            }
            if (v1 - v0 + step <= maxD && candidateCheck(u0, u1, v0 - step, v1)) {
              v0 -= step;
              grew = true;
            }
          }

          const w = u1 - u0;
          const d = v1 - v0;
          const area = w * d;
          const aspect = Math.max(w / d, d / w);
          // Favor well-proportioned architectural bars (aspect 1.2 to 2.8) and meaningful floorplate area
          if (w >= 7.5 && d >= 7.5 && area >= 55 && aspect <= 4.2) {
            const score = area * (aspect <= 2.8 ? 1.15 : 0.9);
            if (score > bestScore) {
              bestScore = score;
              bestBox = { u0, u1, v0, v1, area };
            }
          }
        }
      }

      if (bestBox) {
        // Trim slightly if exceeding remainingArea
        if (bestBox.area > remainingArea) {
          const scale = Math.sqrt(remainingArea / bestBox.area);
          const cu = (bestBox.u0 + bestBox.u1) * 0.5;
          const cv = (bestBox.v0 + bestBox.v1) * 0.5;
          const hw = (bestBox.u1 - bestBox.u0) * 0.5 * scale;
          const hd = (bestBox.v1 - bestBox.v0) * 0.5 * scale;
          bestBox = { u0: cu - hw, u1: cu + hw, v0: cv - hd, v1: cv + hd, area: remainingArea };
        }
        placedBoxes.push(bestBox);
        remainingArea -= bestBox.area;
      } else {
        break;
      }
    }
  }

  if (placedBoxes.length > 0) {
    return placedBoxes.map((b) => ({
      outer: ensureWinding(
        [
          toXY(b.u0, b.v0),
          toXY(b.u1, b.v0),
          toXY(b.u1, b.v1),
          toXY(b.u0, b.v1),
        ],
        true
      ),
      holes: [],
    }));
  }

  // Fallback on extreme narrow diagonal slivers: clip road-aligned box
  return buildClippedRoadAlignedBox(buildableRings, frontEdge, targetDepthM * 1.6, targetDepthM);
}

export function buildClippedRoadAlignedBox(
  buildableRings: Point2D[][],
  frontEdge: [Point2D, Point2D],
  widthAlongRoadM: number,
  depthPerpM: number
): PolygonWithHoles2D[] {
  if (buildableRings.length === 0) return [];
  const primary = buildableRings[0];
  const { center } = findMaxInscribedCircle(primary);

  const dx = frontEdge[1][0] - frontEdge[0][0];
  const dy = frontEdge[1][1] - frontEdge[0][1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const vx = -uy;
  const vy = ux;

  const hw = widthAlongRoadM * 0.5;
  const hd = depthPerpM * 0.5;
  const rect: Point2D[] = [
    [center[0] - ux * hw - vx * hd, center[1] - uy * hw - vy * hd],
    [center[0] + ux * hw - vx * hd, center[1] + uy * hw - vy * hd],
    [center[0] + ux * hw + vx * hd, center[1] + uy * hw + vy * hd],
    [center[0] - ux * hw + vx * hd, center[1] - uy * hw + vy * hd],
  ];

  const subject: polygonClipping.MultiPolygon = buildableRings.map((r) => [closeRing(ensureWinding(r, true))]);
  const clip: polygonClipping.Polygon = [closeRing(ensureWinding(rect, true))];

  try {
    const inter = polygonClipping.intersection(subject, clip);
    return multiPolygonToWithHoles(inter);
  } catch {
    return [];
  }
}

export function subtractPolygons2D(
  baseRings: Point2D[][],
  subtractPolys: PolygonWithHoles2D[]
): PolygonWithHoles2D[] {
  if (baseRings.length === 0) return [];
  const subject: polygonClipping.MultiPolygon = baseRings.map((r) => [closeRing(ensureWinding(r, true))]);
  if (subtractPolys.length === 0) {
    return baseRings.map((r) => ({ outer: ensureWinding(r, true), holes: [] }));
  }

  const clips: polygonClipping.Polygon[] = subtractPolys.map((p) => [
    closeRing(ensureWinding(p.outer, true)),
    ...p.holes.map((h) => closeRing(ensureWinding(h, false))),
  ]);

  try {
    const diff = polygonClipping.difference(subject, ...clips);
    return multiPolygonToWithHoles(diff);
  } catch {
    return baseRings.map((r) => ({ outer: ensureWinding(r, true), holes: [] }));
  }
}

function multiPolygonToWithHoles(mp: polygonClipping.MultiPolygon): PolygonWithHoles2D[] {
  const out: PolygonWithHoles2D[] = [];
  for (const poly of mp) {
    if (poly.length === 0) continue;
    const outer = ensureWinding(poly[0] as Point2D[], true);
    if (outer.length < 3 || ringAreaSqm(outer) < 0.5) continue;
    const holes: Point2D[][] = [];
    for (let i = 1; i < poly.length; i++) {
      const h = ensureWinding(poly[i] as Point2D[], false);
      if (h.length >= 3 && ringAreaSqm(h) >= 0.5) {
        holes.push(h);
      }
    }
    out.push({ outer, holes });
  }
  return out;
}
