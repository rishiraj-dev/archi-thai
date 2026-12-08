import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MercatorCoordinate } from "maplibre-gl";
import {
  insetPolygonMeters,
  pointInRing2D,
  ringAreaSqm,
  type LngLat,
  type Point2D,
} from "@gmach/zoning-engine";
import { clipRoadTriangles } from "./clipRoads";
import { architecturalUvs } from "./architecturalUvs";
import { getProceduralTextures, type ContextFacade } from "./proceduralTextures";
import {
  getSatelliteRoofSampler,
  sampleBuildingAverageRoofColor,
} from "./satelliteRoofTexture";
import { disposeThreeGroup } from "./buildPlotScene";
import type { ContextBuilding, ContextRoad } from "./contextFeatures";

interface RoofColorSpan {
  startVertex: number;
  count: number;
  ringLngLat: number[][];
  fallback: THREE.Color;
  shade: number;
}

const WALL_TINT_PALETTE = [
  0xf6f1e7, // warm chalk
  0xecdecb, // sandstone plaster
  0xe4c7b2, // soft terracotta plaster
  0xf0e3ca, // Bangkok ochre cream
  0xdfe6dd, // tropical sage plaster
  0xe4e8ea, // cool architectural concrete
  0xddd9d1, // warm limestone grey
  0xe9d7ce, // muted rose stucco
  0xfaf6ef, // crisp ivory
  0xd7e0e6, // pale slate pearl
];

const ARCHITECTURAL_ROOF_PALETTE = [
  0xb56d54, // terracotta clay tile
  0xdad5ca, // warm concrete deck
  0x708b82, // oxidized tropical tin green
  0x6b7f91, // slate blue standing-seam roof
  0xece9e0, // reflective cool membrane
  0x9fa4a8, // weathered zinc
  0xc08c63, // warm ochre tile
  0xcfcac0, // travertine grey
  0x777c82, // charcoal gravel
  0xa45f4a, // deep clay red
];

function contextProjection(origin: LngLat) {
  const anchor = MercatorCoordinate.fromLngLat(origin);
  const scale = anchor.meterInMercatorCoordinateUnits();
  return (p: number[]): Point2D => {
    const coord = MercatorCoordinate.fromLngLat([p[0], p[1]]);
    return [(coord.x - anchor.x) / scale, (anchor.y - coord.y) / scale];
  };
}

function verticalAoFactor(yMeters: number): number {
  const t = Math.min(1, Math.max(0, yMeters / 16.5));
  const smooth = t * t * (3 - 2 * t);
  return 0.64 + 0.36 * smooth;
}

function applyBakedWallVertexColors(geom: THREE.BufferGeometry, tint: THREE.Color) {
  const pos = geom.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ao = verticalAoFactor(y);
    colors[i * 3] = tint.r * ao;
    colors[i * 3 + 1] = tint.g * ao;
    colors[i * 3 + 2] = tint.b * ao;
  }
  geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function dedupeRing2D(pts: Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    if (
      out.length === 0 ||
      Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 0.15
    ) {
      out.push(p);
    }
  }
  if (
    out.length > 2 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 0.15
  ) {
    out.pop();
  }
  return out;
}

/**
 * Builds a clean gable roof prism (sloped roof caps + gable end walls) for compact 4-corner
 * low-rise residential/shophouse footprints so surrounding neighborhoods have varied roof shapes.
 */
function buildGableRoofParts(
  quadInput: Point2D[],
  baseY: number
): { roofGeom: THREE.BufferGeometry; gableWallGeom: THREE.BufferGeometry } | null {
  if (quadInput.length !== 4) return null;
  const signedArea =
    quadInput.reduce(
      (acc, p, i) =>
        acc + p[0] * quadInput[(i + 1) % 4][1] - quadInput[(i + 1) % 4][0] * p[1],
      0
    ) * 0.5;
  const q = signedArea >= 0 ? quadInput : [...quadInput].reverse();

  const d01 = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
  const d12 = Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]);
  const d23 = Math.hypot(q[3][0] - q[2][0], q[3][1] - q[2][1]);
  const d30 = Math.hypot(q[0][0] - q[3][0], q[0][1] - q[3][1]);
  if (Math.min(d01, d12, d23, d30) < 3.2) return null;

  // Reject heavily skewed non-rectangular quads
  const ratioA = Math.max(d01, d23) / Math.max(0.1, Math.min(d01, d23));
  const ratioB = Math.max(d12, d30) / Math.max(0.1, Math.min(d12, d30));
  if (ratioA > 1.38 || ratioB > 1.38) return null;

  // Orient ridge along the longer pair of opposite edges
  const [p0, p1, p2, p3] =
    d01 + d23 >= d12 + d30 ? [q[0], q[1], q[2], q[3]] : [q[1], q[2], q[3], q[0]];
  const shortSpan = 0.5 * (Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
  const ridgeH = THREE.MathUtils.clamp(shortSpan * 0.21, 1.05, 2.35);

  const rA: [number, number, number] = [(p0[0] + p3[0]) * 0.5, baseY + ridgeH, -(p0[1] + p3[1]) * 0.5];
  const rB: [number, number, number] = [(p1[0] + p2[0]) * 0.5, baseY + ridgeH, -(p1[1] + p2[1]) * 0.5];
  const v0: [number, number, number] = [p0[0], baseY, -p0[1]];
  const v1: [number, number, number] = [p1[0], baseY, -p1[1]];
  const v2: [number, number, number] = [p2[0], baseY, -p2[1]];
  const v3: [number, number, number] = [p3[0], baseY, -p3[1]];

  const roofPos: number[] = [];
  const roofUv: number[] = [];
  const pushTri = (
    posArr: number[],
    uvArr: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number]
  ) => {
    posArr.push(...a, ...b, ...c);
    uvArr.push(a[0] * 0.1, a[2] * 0.1, b[0] * 0.1, b[2] * 0.1, c[0] * 0.1, c[2] * 0.1);
  };

  // Front slope (v0 -> v1 -> rB -> rA) and back slope (v2 -> v3 -> rA -> rB)
  pushTri(roofPos, roofUv, v0, v1, rB);
  pushTri(roofPos, roofUv, v0, rB, rA);
  pushTri(roofPos, roofUv, v2, v3, rA);
  pushTri(roofPos, roofUv, v2, rA, rB);

  const roofGeom = new THREE.BufferGeometry();
  roofGeom.setAttribute("position", new THREE.Float32BufferAttribute(roofPos, 3));
  roofGeom.setAttribute("uv", new THREE.Float32BufferAttribute(roofUv, 2));
  roofGeom.computeVertexNormals();

  // Two triangular gable walls
  const wallPos: number[] = [];
  const wallUv: number[] = [];
  pushTri(wallPos, wallUv, v3, v0, rA);
  pushTri(wallPos, wallUv, v1, v2, rB);
  const gableWallGeom = new THREE.BufferGeometry();
  gableWallGeom.setAttribute("position", new THREE.Float32BufferAttribute(wallPos, 3));
  gableWallGeom.setAttribute("uv", new THREE.Float32BufferAttribute(wallUv, 2));
  gableWallGeom.computeVertexNormals();

  return { roofGeom, gableWallGeom };
}

function buildContactShadowSkirt(rings: Point2D[][], spreadM = 1.05): THREE.Mesh | null {
  const positions: number[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let cx = 0;
    let cy = 0;
    for (const [x, y] of ring) {
      cx += x;
      cy += y;
    }
    cx /= ring.length;
    cy /= ring.length;

    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const adx = a[0] - cx;
      const ady = a[1] - cy;
      const alen = Math.max(0.1, Math.hypot(adx, ady));
      const bdx = b[0] - cx;
      const bdy = b[1] - cy;
      const blen = Math.max(0.1, Math.hypot(bdx, bdy));
      const ao: Point2D = [a[0] + (adx / alen) * spreadM, a[1] + (ady / alen) * spreadM];
      const bo: Point2D = [b[0] + (bdx / blen) * spreadM, b[1] + (bdy / blen) * spreadM];
      positions.push(
        a[0], 0.024, -a[1],
        b[0], 0.024, -b[1],
        bo[0], 0.024, -bo[1],
        a[0], 0.024, -a[1],
        bo[0], 0.024, -bo[1],
        ao[0], 0.024, -ao[1]
      );
    }
  }
  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.MeshBasicMaterial({
    color: 0x111820,
    transparent: true,
    opacity: 0.19,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function applyContextBasemapMode(
  contextGroup: THREE.Group,
  origin: LngLat,
  satellite: boolean
) {
  const sampler = satellite ? getSatelliteRoofSampler(origin) : null;
  contextGroup.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.userData?.isContextRoofCap) return;
    const spans = mesh.userData.roofSpans as RoofColorSpan[] | undefined;
    const colorAttr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
    if (!spans || !colorAttr) return;

    const arr = colorAttr.array as Float32Array;
    for (const span of spans) {
      const baseColor =
        satellite && sampler
          ? sampleBuildingAverageRoofColor(sampler, span.ringLngLat) ?? span.fallback
          : span.fallback;
      const r = Math.min(1, baseColor.r * span.shade);
      const g = Math.min(1, baseColor.g * span.shade);
      const b = Math.min(1, baseColor.b * span.shade);
      const end = span.startVertex + span.count;
      for (let v = span.startVertex; v < end; v++) {
        arr[v * 3] = r;
        arr[v * 3 + 1] = g;
        arr[v * 3 + 2] = b;
      }
    }
    colorAttr.needsUpdate = true;
  });
}

export function populateContextBuildings(
  contextGroup: THREE.Group,
  origin: LngLat,
  buildings: ContextBuilding[],
  satellite = false
) {
  const textures = getProceduralTextures();
  const sampler = getSatelliteRoofSampler(origin);
  const toLocal = contextProjection(origin);

  const wallGeoms = new Map<ContextFacade, THREE.BufferGeometry[]>();
  const capGeoms: THREE.BufferGeometry[] = [];
  const roofSpans: RoofColorSpan[] = [];
  let runningCapVertices = 0;

  const groundRingsForAo: Point2D[][] = [];

  const pushWallGeom = (style: ContextFacade, geom: THREE.BufferGeometry, tint: THREE.Color) => {
    applyBakedWallVertexColors(geom, tint);
    const bucket = wallGeoms.get(style) ?? [];
    bucket.push(geom);
    wallGeoms.set(style, bucket);
  };

  const pushCapGeom = (
    geom: THREE.BufferGeometry,
    ringLngLat: number[][],
    fallback: THREE.Color,
    activeColor: THREE.Color,
    shade = 1.0
  ) => {
    const count = geom.getAttribute("position").count;
    const colors = new Float32Array(count * 3);
    const r = Math.min(1, activeColor.r * shade);
    const g = Math.min(1, activeColor.g * shade);
    const b = Math.min(1, activeColor.b * shade);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    roofSpans.push({
      startVertex: runningCapVertices,
      count,
      ringLngLat,
      fallback,
      shade,
    });
    runningCapVertices += count;
    capGeoms.push(geom);
  };

  const pushExtrudedVolume = (
    shapes: THREE.Shape[],
    bottomY: number,
    depthH: number,
    style: ContextFacade,
    wallTint: THREE.Color,
    ringLngLat: number[][],
    fallbackRoof: THREE.Color,
    activeRoof: THREE.Color,
    roofShade = 1.0
  ) => {
    if (shapes.length === 0 || depthH <= 0.05) return;
    const extrude = new THREE.ExtrudeGeometry(shapes, {
      depth: depthH,
      bevelEnabled: false,
      curveSegments: 1,
      UVGenerator: architecturalUvs,
    });
    extrude.rotateX(-Math.PI / 2);
    extrude.translate(0, bottomY, 0);

    const nonIndexed = extrude.index ? extrude.toNonIndexed() : extrude;
    const posAttr = nonIndexed.getAttribute("position");
    const normAttr = nonIndexed.getAttribute("normal");
    const uvAttr = nonIndexed.getAttribute("uv");

    for (const grp of extrude.groups) {
      const start = grp.start;
      const end = grp.start + grp.count;
      const sub = new THREE.BufferGeometry();
      sub.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(posAttr.array.slice(start * 3, end * 3), 3)
      );
      if (normAttr) {
        sub.setAttribute(
          "normal",
          new THREE.Float32BufferAttribute(normAttr.array.slice(start * 3, end * 3), 3)
        );
      }
      if (uvAttr) {
        sub.setAttribute(
          "uv",
          new THREE.Float32BufferAttribute(uvAttr.array.slice(start * 2, end * 2), 2)
        );
      }
      if (grp.materialIndex === 1) {
        pushWallGeom(style, sub, wallTint);
      } else {
        pushCapGeom(sub, ringLngLat, fallbackRoof, activeRoof, roofShade);
      }
    }
    extrude.dispose();
    if (nonIndexed !== extrude) nonIndexed.dispose();
  };

  for (const bldg of buildings) {
    if (bldg.outlineOnly) continue;

    const { geometry } = bldg.footprint;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    let primaryOuterLngLat: number[][] | null = null;
    const outerRingsLocal: Point2D[][] = [];

    const shapes = polygons.flatMap(([outer, ...holes]) => {
      const points = outer.map(toLocal);
      const area = points.length >= 4 ? ringAreaSqm(points) : 0;
      if (area < 1) return [];
      if (!primaryOuterLngLat) primaryOuterLngLat = outer;
      const clean = dedupeRing2D(points);
      if (clean.length >= 3) {
        outerRingsLocal.push(clean);
      }
      const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
      shape.holes = holes.map(
        (hole) => new THREE.Path(hole.map(toLocal).map(([x, y]) => new THREE.Vector2(x, y)))
      );
      return [shape];
    });
    if (shapes.length === 0 || !primaryOuterLngLat) continue;

    const h = Math.max(0.25, bldg.heightM - bldg.minHeightM);
    const base = bldg.minHeightM;
    if (base <= 0.1 && outerRingsLocal[0]) {
      groundRingsForAo.push(outerRingsLocal[0]);
    }

    let hash = 0;
    for (const char of bldg.buildingId) {
      hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    }

    const style: ContextFacade =
      bldg.use === "industrial" || bldg.use === "warehouse"
        ? "metal"
        : bldg.heightM >= 28
          ? hash % 3 === 0
            ? "concrete"
            : "glass"
          : bldg.heightM <= 15 && hash % 3 === 0
            ? "shophouse"
            : (["stucco", "masonry", "shophouse", "concrete"] as const)[hash % 4];

    const wallTint = new THREE.Color(WALL_TINT_PALETTE[(hash >>> 4) % WALL_TINT_PALETTE.length]);
    const fallbackRoof = new THREE.Color(
      ARCHITECTURAL_ROOF_PALETTE[(hash >>> 9) % ARCHITECTURAL_ROOF_PALETTE.length]
    );
    const sampledRoof = satellite
      ? sampleBuildingAverageRoofColor(sampler, primaryOuterLngLat)
      : null;
    const activeRoof = sampledRoof ?? fallbackRoof;

    const mainRing = outerRingsLocal[0];
    const mainArea = mainRing ? ringAreaSqm(mainRing) : 0;

    // 1. Check if this is a compact low-rise house/shophouse eligible for a pitched gable roof
    let addedGable = false;
    if (
      base === 0 &&
      h >= 3.2 &&
      h <= 10.5 &&
      polygons.length === 1 &&
      polygons[0].length === 1 &&
      mainRing &&
      mainRing.length === 4 &&
      mainArea >= 22 &&
      mainArea <= 230 &&
      hash % 5 !== 0
    ) {
      const gable = buildGableRoofParts(mainRing, base + h);
      if (gable) {
        pushExtrudedVolume(
          shapes,
          base,
          h,
          style,
          wallTint,
          primaryOuterLngLat,
          fallbackRoof,
          activeRoof,
          0.95
        );
        pushWallGeom(style, gable.gableWallGeom, wallTint);
        pushCapGeom(gable.roofGeom, primaryOuterLngLat, fallbackRoof, activeRoof, 1.03);
        addedGable = true;
      }
    }
    if (addedGable) continue;

    // 2. Tall towers (>= 34m): optional stepped architectural crown tier
    let topRoofY = base + h;
    let topRing = mainRing;
    if (
      h >= 34 &&
      mainRing &&
      mainArea >= 180 &&
      polygons.length === 1 &&
      polygons[0].length === 1 &&
      hash % 3 !== 0
    ) {
      const crownH = Math.min(5.2, h * 0.12);
      const shaftH = h - crownH;
      const crownRings = insetPolygonMeters(mainRing, 1.8);
      if (crownRings.length > 0 && ringAreaSqm(crownRings[0]) >= 64) {
        pushExtrudedVolume(
          shapes,
          base,
          shaftH,
          style,
          wallTint,
          primaryOuterLngLat,
          fallbackRoof,
          activeRoof,
          0.92
        );
        const crownShape = new THREE.Shape(
          crownRings[0].map(([x, y]) => new THREE.Vector2(x, y))
        );
        pushExtrudedVolume(
          [crownShape],
          base + shaftH,
          crownH,
          style,
          wallTint,
          primaryOuterLngLat,
          fallbackRoof,
          activeRoof,
          1.0
        );
        topRing = crownRings[0];
        topRoofY = base + h;
      } else {
        pushExtrudedVolume(
          shapes,
          base,
          h,
          style,
          wallTint,
          primaryOuterLngLat,
          fallbackRoof,
          activeRoof,
          0.96
        );
      }
    } else {
      pushExtrudedVolume(
        shapes,
        base,
        h,
        style,
        wallTint,
        primaryOuterLngLat,
        fallbackRoof,
        activeRoof,
        0.95
      );
    }

    // 3. Raised perimeter parapet rim + rooftop mechanical/elevator core on mid/high-rise flat roofs
    if (topRing && polygons.length === 1 && polygons[0].length === 1) {
      const topArea = ringAreaSqm(topRing);
      if (topArea >= 72 && h >= 7.5) {
        const innerDeck = insetPolygonMeters(topRing, 0.45);
        if (innerDeck.length > 0 && ringAreaSqm(innerDeck[0]) >= 30) {
          const parapetShape = new THREE.Shape(
            topRing.map(([x, y]) => new THREE.Vector2(x, y))
          );
          parapetShape.holes = [
            new THREE.Path(innerDeck[0].map(([x, y]) => new THREE.Vector2(x, y))),
          ];
          pushExtrudedVolume(
            [parapetShape],
            topRoofY,
            0.48,
            "concrete",
            wallTint,
            primaryOuterLngLat,
            fallbackRoof,
            activeRoof,
            1.06
          );
        }
      }

      if (h >= 15 && topArea >= 120) {
        const coreCandidates = insetPolygonMeters(topRing, Math.min(4.2, Math.sqrt(topArea) * 0.28));
        if (coreCandidates.length > 0) {
          const cr = coreCandidates[0];
          let cx = 0, cy = 0;
          for (const [x, y] of cr) {
            cx += x;
            cy += y;
          }
          cx /= cr.length;
          cy /= cr.length;
          const hw = Math.min(2.6, Math.max(1.5, Math.sqrt(topArea) * 0.09));
          const hd = hw * 0.78;
          const ang = ((hash % 90) * Math.PI) / 180;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const corners: Point2D[] = [
            [-hw, -hd],
            [hw, -hd],
            [hw, hd],
            [-hw, hd],
          ].map(([lx, ly]) => [cx + lx * cosA - ly * sinA, cy + lx * sinA + ly * cosA]);
          if (corners.every((pt) => pointInRing2D(pt, topRing))) {
            const coreShape = new THREE.Shape(
              corners.map(([x, y]) => new THREE.Vector2(x, y))
            );
            pushExtrudedVolume(
              [coreShape],
              topRoofY,
              2.2,
              "concrete",
              wallTint,
              primaryOuterLngLat,
              fallbackRoof,
              activeRoof,
              0.88
            );
          }
        }
      }
    }
  }

  disposeThreeGroup(contextGroup);

  const shadowSkirt = buildContactShadowSkirt(groundRingsForAo, 1.05);
  if (shadowSkirt) {
    contextGroup.add(shadowSkirt);
  }

  for (const [style, geometries] of wallGeoms) {
    const mergedWalls = mergeGeometries(geometries, false);
    geometries.forEach((g) => g.dispose());
    if (mergedWalls) {
      const wallMat = new THREE.MeshStandardMaterial({
        map: textures.contextFacades[style],
        vertexColors: true,
        roughness: style === "glass" ? 0.44 : 0.86,
        metalness: style === "glass" ? 0.16 : 0.03,
      });
      const wallMesh = new THREE.Mesh(mergedWalls, wallMat);
      wallMesh.frustumCulled = false;
      contextGroup.add(wallMesh);
    }
  }

  if (capGeoms.length > 0) {
    const mergedCaps = mergeGeometries(capGeoms, false);
    capGeoms.forEach((g) => g.dispose());
    if (mergedCaps) {
      const capMat = new THREE.MeshStandardMaterial({
        map: textures.contextRoof,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.03,
      });
      const capMesh = new THREE.Mesh(mergedCaps, capMat);
      capMesh.frustumCulled = false;
      capMesh.userData.isContextRoofCap = true;
      capMesh.userData.roofSpans = roofSpans;
      contextGroup.add(capMesh);
    }
  }
}

export function populateContextRoads(
  contextGroup: THREE.Group,
  origin: LngLat,
  roads: ContextRoad[],
  plot: LngLat[],
  radiusM = 320
) {
  disposeThreeGroup(contextGroup);
  if (roads.length === 0) return;
  const toLocal = contextProjection(origin);
  const textures = getProceduralTextures();

  // Subtle circular studio maquette base disc under architectural render mode
  const discGeom = new THREE.CircleGeometry(radiusM + 8, 64);
  discGeom.rotateX(-Math.PI / 2);
  discGeom.translate(0, 0.008, 0);
  const discMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0d4,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const discMesh = new THREE.Mesh(discGeom, discMat);
  discMesh.frustumCulled = false;
  contextGroup.add(discMesh);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const priority: Record<string, number> = {
    motorway: 6,
    trunk: 5,
    primary: 4,
    secondary: 3,
    tertiary: 2,
    minor: 1,
  };
  const widths: Record<string, number> = {
    motorway: 22,
    trunk: 20,
    primary: 18,
    secondary: 14,
    tertiary: 11,
    minor: 7.5,
    residential: 7,
    service: 4.8,
    track: 3.5,
  };
  const maxR2 = (radiusM + 10) * (radiusM + 10);

  for (const { lineLngLat, roadClass, oneWay, elevationM } of roads) {
    const points: THREE.Vector2[] = [];
    for (const coord of lineLngLat) {
      const point = new THREE.Vector2(...toLocal(coord));
      if (point.lengthSq() > maxR2) continue;
      if (!points.length || points[points.length - 1].distanceToSquared(point) > 0.01) {
        points.push(point);
      }
    }
    if (points.length < 2) continue;

    const separatedCarriageway = oneWay && (priority[roadClass] ?? 0) >= priority.secondary;
    const halfWidth = (widths[roadClass] ?? 7.5) * (separatedCarriageway ? 0.3 : 0.5);
    const directions = points.slice(1).map((p, index) => p.clone().sub(points[index]).normalize());
    const height = elevationM + (priority[roadClass] ?? 0) * 0.016;
    let distance = 0;
    for (let i = 0; i < points.length; i++) {
      const before = directions[Math.max(0, i - 1)];
      const after = directions[Math.min(i, directions.length - 1)];
      const tangent = before.clone().add(after).normalize();
      const along = tangent.lengthSq() > 0 ? tangent : after;
      const normal = new THREE.Vector2(-along.y, along.x);
      const offset = normal.multiplyScalar(halfWidth / Math.max(0.5, along.dot(after)));
      const p = points[i];
      if (i > 0) distance += p.distanceTo(points[i - 1]);

      const base = positions.length / 3;
      positions.push(
        p.x + offset.x,
        height,
        -(p.y + offset.y),
        p.x - offset.x,
        height,
        -(p.y - offset.y)
      );
      normals.push(0, 1, 0, 0, 1, 0);
      uvs.push(0, distance / 16, 1, distance / 16);
      if (i > 0) indices.push(base - 2, base - 1, base + 1, base - 2, base + 1, base);
    }
  }

  if (!indices.length) return;
  const clipped = clipRoadTriangles({ positions, normals, uvs, indices }, plot.map(toLocal));
  if (!clipped.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(clipped);
  const material = new THREE.MeshStandardMaterial({
    map: textures.lowPolyRoad,
    roughness: 0.85,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMesh = new THREE.Mesh(geometry, material);
  roadMesh.frustumCulled = false;
  contextGroup.add(roadMesh);
}
