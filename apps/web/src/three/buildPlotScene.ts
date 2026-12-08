import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  insetPolygonMeters,
  maxHeightAtPointMeters,
  minDistanceToRingEdges,
  pointInRing2D,
  ringAreaSqm,
  subtractPolygons2D,
  type ConceptDesign,
  type EvaluationResult,
  type Point2D,
  type PolygonWithHoles2D,
} from "@gmach/zoning-engine";
import { architecturalUvs } from "./architecturalUvs";
import { getProceduralTextures } from "./proceduralTextures";

function polygonToThreeShape(poly: PolygonWithHoles2D): THREE.Shape | null {
  if (poly.outer.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(poly.outer[0][0], poly.outer[0][1]);
  for (let i = 1; i < poly.outer.length; i++) {
    shape.lineTo(poly.outer[i][0], poly.outer[i][1]);
  }
  shape.closePath();

  for (const hole of poly.holes) {
    if (hole.length < 3) continue;
    const path = new THREE.Path();
    path.moveTo(hole[0][0], hole[0][1]);
    for (let i = 1; i < hole.length; i++) {
      path.lineTo(hole[i][0], hole[i][1]);
    }
    path.closePath();
    shape.holes.push(path);
  }
  return shape;
}

function createExtrudedSlabGeometry(
  poly: PolygonWithHoles2D,
  bottomM: number,
  heightM: number
): THREE.BufferGeometry | null {
  const shape = polygonToThreeShape(poly);
  if (!shape || heightM <= 0.01) return null;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: heightM,
    bevelEnabled: false,
    curveSegments: 1,
    UVGenerator: architecturalUvs,
  });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, bottomM, 0);
  return geom;
}

function createSlopedEnvelopeGeometry(
  ring: Point2D[],
  bottomM: number,
  tierMaxM: number,
  frontEdge: [Point2D, Point2D],
  roadWidthM: number
): THREE.BufferGeometry | null {
  if (ring.length < 3) return null;

  const [frontStart, frontEnd] = frontEdge;
  const rise = (point: Point2D) => maxHeightAtPointMeters(point, frontEdge, roadWidthM);
  const side = ([x, y]: Point2D) =>
    (frontEnd[0] - frontStart[0]) * (y - frontStart[1]) -
    (frontEnd[1] - frontStart[1]) * (x - frontStart[0]);
  const top = (point: Point2D) => Math.min(tierMaxM, rise(point));
  const clip = (polygon: Point2D[], value: (point: Point2D) => number): Point2D[] => {
    const result: Point2D[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      const av = value(a);
      const bv = value(b);
      if (av >= 0) result.push(a);
      if ((av < 0 && bv > 0) || (av > 0 && bv < 0)) {
        const t = av / (av - bv);
        result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return result;
  };

  const positions: number[] = [];
  const add = (point: Point2D, height: number) => positions.push(point[0], height, -point[1]);
  const faces = THREE.ShapeUtils.triangulateShape(
    ring.map(([x, y]) => new THREE.Vector2(x, y)),
    []
  );
  for (const face of faces) {
    const triangle = face.map((index) => ring[index]);
    for (const sign of [1, -1]) {
      const aboveFloor = clip(
        clip(triangle, (point) => sign * side(point)),
        (point) => rise(point) - bottomM
      );
      const segments = aboveFloor.every((point) => Math.abs(tierMaxM - rise(point)) < 1e-7)
        ? [aboveFloor]
        : [
            clip(aboveFloor, (point) => tierMaxM - rise(point)),
            clip(aboveFloor, (point) => rise(point) - tierMaxM),
          ];
      for (const segment of segments) {
        if (segment.length < 3) continue;
        for (let i = 1; i < segment.length - 1; i++) {
          const [a, b, c] = [segment[0], segment[i], segment[i + 1]];
          add(a, top(a));
          add(b, top(b));
          add(c, top(c));
          add(a, bottomM);
          add(c, bottomM);
          add(b, bottomM);
        }
      }
    }
  }

  const clipEdge = (edge: Point2D[], value: (point: Point2D) => number): Point2D[] => {
    if (edge.length < 2) return [];
    const [a, b] = edge;
    const av = value(a);
    const bv = value(b);
    if (av >= 0 && bv >= 0) return edge;
    if (av <= 0 && bv <= 0) return [];
    const t = av / (av - bv);
    const cut: Point2D = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return av >= 0 ? [a, cut] : [cut, b];
  };
  for (let i = 0; i < ring.length; i++) {
    const edge = [ring[i], ring[(i + 1) % ring.length]];
    for (const sign of [1, -1]) {
      const aboveFloor = clipEdge(
        clipEdge(edge, (point) => sign * side(point)),
        (point) => rise(point) - bottomM
      );
      for (const limit of [1, -1]) {
        const [a, b] = clipEdge(aboveFloor, (point) => limit * (tierMaxM - rise(point)));
        if (!a || !b || Math.max(top(a), top(b)) <= bottomM) continue;
        add(a, bottomM);
        add(b, bottomM);
        add(b, top(b));
        add(a, bottomM);
        add(b, top(b));
        add(a, top(a));
      }
    }
  }

  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

function buildBuildingGroundAoSkirt(
  groundPolys: PolygonWithHoles2D[],
  plotRing: Point2D[],
  yElev: number
): THREE.Group | null {
  const group = new THREE.Group();
  const buildBand = (spreadM: number, opacity: number, yOffset: number) => {
    const positions: number[] = [];
    for (const poly of groundPolys) {
      const ring = poly.outer;
      if (ring.length < 3) continue;
      let cx = 0, cy = 0;
      for (const [x, y] of ring) {
        cx += x;
        cy += y;
      }
      cx /= ring.length;
      cy /= ring.length;

      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const adx = a[0] - cx, ady = a[1] - cy;
        const alen = Math.max(0.1, Math.hypot(adx, ady));
        const bdx = b[0] - cx, bdy = b[1] - cy;
        const blen = Math.max(0.1, Math.hypot(bdx, bdy));
        const ao: Point2D = [a[0] + (adx / alen) * spreadM, a[1] + (ady / alen) * spreadM];
        const bo: Point2D = [b[0] + (bdx / blen) * spreadM, b[1] + (bdy / blen) * spreadM];
        if (!pointInRing2D(ao, plotRing) && !pointInRing2D(bo, plotRing)) continue;
        const y = yElev + yOffset;
        positions.push(
          a[0], y, -a[1],
          b[0], y, -b[1],
          bo[0], y, -bo[1],
          a[0], y, -a[1],
          bo[0], y, -bo[1],
          ao[0], y, -ao[1]
        );
      }
    }
    if (positions.length === 0) return;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0x0f1720,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(geom, mat));
  };

  buildBand(1.1, 0.22, 0.006);
  buildBand(2.4, 0.10, 0.004);
  return group.children.length > 0 ? group : null;
}

function buildLandscapeTreesGroup(
  greenPolys: PolygonWithHoles2D[],
  elevationY = 0.22,
  treeScaleMultiplier = 1.0,
  spacing = 7.2,
  maxTrees = 48,
  includeGroundDetails = false
): THREE.Group | null {
  if (greenPolys.length === 0) return null;

  const treePositions: Point2D[] = [];
  const shrubPositions: Point2D[] = [];

  for (const poly of greenPolys) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of poly.outer) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }

    for (let x = minX + 1.8; x <= maxX - 1.8; x += spacing) {
      for (let y = minY + 1.8; y <= maxY - 1.8; y += spacing) {
        const jx = x + Math.sin(x * 0.37 + y * 0.19) * 1.25;
        const jy = y + Math.cos(x * 0.23 - y * 0.41) * 1.25;
        const pt: Point2D = [jx, jy];
        const clearance = 1.15 * treeScaleMultiplier;
        if (!pointInRing2D(pt, poly.outer)) continue;
        const edgeDist = minDistanceToRingEdges(pt, poly.outer);
        if (edgeDist < 0.65) continue;

        let inHole = false;
        for (const h of poly.holes) {
          if (pointInRing2D(pt, h) || minDistanceToRingEdges(pt, h) < clearance) {
            inHole = true;
            break;
          }
        }
        if (inHole) continue;

        if (edgeDist >= clearance && treePositions.length < maxTrees) {
          treePositions.push(pt);
        } else if (includeGroundDetails && shrubPositions.length < maxTrees * 2) {
          shrubPositions.push(pt);
        }
      }
    }

    if (includeGroundDetails) {
      // Add clipped ornamental perimeter shrubs along green borders
      for (let i = 0; i < poly.outer.length && shrubPositions.length < maxTrees * 2; i++) {
        const a = poly.outer[i];
        const b = poly.outer[(i + 1) % poly.outer.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 4.5) continue;
        const steps = Math.min(8, Math.floor(len / 4.2));
        const nx = -(b[1] - a[1]) / len;
        const ny = (b[0] - a[0]) / len;
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const cand: Point2D = [a[0] + (b[0] - a[0]) * t + nx * 0.85, a[1] + (b[1] - a[1]) * t + ny * 0.85];
          const candFlip: Point2D = [a[0] + (b[0] - a[0]) * t - nx * 0.85, a[1] + (b[1] - a[1]) * t - ny * 0.85];
          const chosen = pointInRing2D(cand, poly.outer)
            ? cand
            : pointInRing2D(candFlip, poly.outer)
              ? candFlip
              : null;
          if (!chosen) continue;
          const insideHole = poly.holes.some(
            (h) => pointInRing2D(chosen, h) || minDistanceToRingEdges(chosen, h) < 0.7
          );
          if (!insideHole) shrubPositions.push(chosen);
        }
      }
    }
  }

  if (treePositions.length === 0 && shrubPositions.length === 0) return null;

  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  if (treePositions.length > 0) {
    const shadowGeom = new THREE.CircleGeometry(1.95, 14);
    shadowGeom.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0e1711,
      transparent: true,
      opacity: 0.27,
      depthWrite: false,
    });
    const shadows = new THREE.InstancedMesh(shadowGeom, shadowMat, treePositions.length);

    const trunkGeom = new THREE.CylinderGeometry(0.17, 0.26, 2.05, 7);
    const lowerCanopyGeom = new THREE.DodecahedronGeometry(1.52, 1);
    const upperCanopyGeom = new THREE.DodecahedronGeometry(1.12, 1);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4636, roughness: 0.92 });
    const leafMat1 = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.80 });
    const leafMat2 = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76 });

    const trunks = new THREE.InstancedMesh(trunkGeom, trunkMat, treePositions.length);
    const canopies1 = new THREE.InstancedMesh(lowerCanopyGeom, leafMat1, treePositions.length);
    const canopies2 = new THREE.InstancedMesh(upperCanopyGeom, leafMat2, treePositions.length);

    const lowerPalette = [0x3d7047, 0x487d50, 0x548753, 0x366441, 0x5d8d59];
    const upperPalette = [0x589160, 0x69a168, 0x77ab6c, 0x4c8256, 0x82b270];

    treePositions.forEach(([x, y], idx) => {
      const tallAccent = idx % 4 === 2;
      const scale = (0.82 + ((idx * 7) % 5) * 0.09) * treeScaleMultiplier;
      dummy.rotation.set(0, ((idx * 5) % 12) * 0.52, 0);

      dummy.position.set(x + 0.32 * scale, elevationY + 0.008, -y + 0.22 * scale);
      dummy.scale.set(
        scale * (tallAccent ? 0.78 : 1.05),
        1,
        scale * (tallAccent ? 0.78 : 1.05)
      );
      dummy.updateMatrix();
      shadows.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(x, elevationY + 1.02 * scale * (tallAccent ? 1.25 : 1.0), -y);
      dummy.scale.set(scale * (tallAccent ? 0.82 : 1.0), scale * (tallAccent ? 1.25 : 1.0), scale * (tallAccent ? 0.82 : 1.0));
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(x, elevationY + (tallAccent ? 2.85 : 2.32) * scale, -y);
      dummy.scale.set(
        scale * (tallAccent ? 0.74 : 1.1),
        scale * (tallAccent ? 1.28 : 0.92),
        scale * (tallAccent ? 0.74 : 1.1)
      );
      dummy.updateMatrix();
      canopies1.setMatrixAt(idx, dummy.matrix);
      canopies1.setColorAt(idx, color.setHex(lowerPalette[idx % lowerPalette.length]));

      dummy.position.set(
        x + (tallAccent ? 0.08 : 0.24) * scale,
        elevationY + (tallAccent ? 3.95 : 3.22) * scale,
        -y - (tallAccent ? 0.08 : 0.18) * scale
      );
      dummy.scale.set(
        scale * (tallAccent ? 0.62 : 0.92),
        scale * (tallAccent ? 1.15 : 0.95),
        scale * (tallAccent ? 0.62 : 0.92)
      );
      dummy.updateMatrix();
      canopies2.setMatrixAt(idx, dummy.matrix);
      canopies2.setColorAt(idx, color.setHex(upperPalette[idx % upperPalette.length]));
    });

    if (canopies1.instanceColor) canopies1.instanceColor.needsUpdate = true;
    if (canopies2.instanceColor) canopies2.instanceColor.needsUpdate = true;
    group.add(shadows, trunks, canopies1, canopies2);
  }

  if (shrubPositions.length > 0) {
    const shrubGeom = new THREE.DodecahedronGeometry(0.55, 1);
    const shrubMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84 });
    const shrubs = new THREE.InstancedMesh(shrubGeom, shrubMat, shrubPositions.length);
    const shrubPalette = [0x4c7e4f, 0x5f925b, 0x6c9c60, 0x416e47];
    shrubPositions.forEach(([x, y], idx) => {
      const s = 0.75 + (idx % 4) * 0.16;
      dummy.rotation.set(0, idx * 0.8, 0);
      dummy.position.set(x, elevationY + 0.24 * s, -y);
      dummy.scale.set(s * 1.18, s * 0.72, s * 1.18);
      dummy.updateMatrix();
      shrubs.setMatrixAt(idx, dummy.matrix);
      shrubs.setColorAt(idx, color.setHex(shrubPalette[idx % shrubPalette.length]));
    });
    if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
    group.add(shrubs);
  }

  return group;
}

/**
 * Populates architectural site props along the active plot frontage and plaza:
 * warm bronze bollard/streetlamps, timber plaza benches, paved arrival apron, and
 * scale architectural maquette cars so the render feels populated and grounded.
 */
function buildFrontagePlazaAndSiteProps(
  plotRing: Point2D[],
  frontEdge: [Point2D, Point2D],
  groundBuildingPolys: PolygonWithHoles2D[],
  plazaPaverMap: THREE.CanvasTexture
): THREE.Group {
  const group = new THREE.Group();
  const [fA, fB] = frontEdge;
  const dx = fB[0] - fA[0];
  const dy = fB[1] - fA[1];
  const fLen = Math.hypot(dx, dy);
  if (fLen < 4.0) return group;

  const ux = dx / fLen;
  const uy = dy / fLen;
  // Determine inward unit normal pointing into the plot
  const midX = (fA[0] + fB[0]) * 0.5;
  const midY = (fA[1] + fB[1]) * 0.5;
  const n1: Point2D = [-uy, ux];
  const n2: Point2D = [uy, -ux];
  const inward = pointInRing2D([midX + n1[0] * 1.5, midY + n1[1] * 1.5], plotRing) ? n1 : n2;
  const angleY = -Math.atan2(-dy, dx);

  const isClearOfBuilding = (pt: Point2D, minClearance: number): boolean => {
    if (!pointInRing2D(pt, plotRing) || minDistanceToRingEdges(pt, plotRing) < 0.6) return false;
    for (const gp of groundBuildingPolys) {
      if (pointInRing2D(pt, gp.outer) || minDistanceToRingEdges(pt, gp.outer) < minClearance) {
        return false;
      }
    }
    return true;
  };

  // 1. Paved arrival drop-off court / pedestrian plaza apron along frontage
  const apronDepth = Math.min(5.2, Math.max(2.2, fLen * 0.14));
  const apronHalfW = Math.min(fLen * 0.36, 18);
  const apronQuad: Point2D[] = [
    [midX - ux * apronHalfW + inward[0] * 0.45, midY - uy * apronHalfW + inward[1] * 0.45],
    [midX + ux * apronHalfW + inward[0] * 0.45, midY + uy * apronHalfW + inward[1] * 0.45],
    [midX + ux * (apronHalfW * 0.86) + inward[0] * apronDepth, midY + uy * (apronHalfW * 0.86) + inward[1] * apronDepth],
    [midX - ux * (apronHalfW * 0.86) + inward[0] * apronDepth, midY - uy * (apronHalfW * 0.86) + inward[1] * apronDepth],
  ];
  if (apronQuad.every((pt) => pointInRing2D(pt, plotRing))) {
    const apronGeom = createExtrudedSlabGeometry({ outer: apronQuad, holes: [] }, 0.086, 0.058);
    if (apronGeom) {
      const apronMat = new THREE.MeshStandardMaterial({
        map: plazaPaverMap,
        roughness: 0.76,
        metalness: 0.03,
      });
      group.add(new THREE.Mesh(apronGeom, apronMat));
    }
  }

  // 2. Warm architectural streetlamps along frontage promenade
  const lampCount = Math.min(10, Math.max(2, Math.floor(fLen / 9.5)));
  const lampPts: Point2D[] = [];
  for (let i = 0; i < lampCount; i++) {
    const t = (i + 0.5) / lampCount;
    const cand: Point2D = [fA[0] + dx * t + inward[0] * 1.15, fA[1] + dy * t + inward[1] * 1.15];
    if (isClearOfBuilding(cand, 0.8)) lampPts.push(cand);
  }
  if (lampPts.length > 0) {
    const poleGeom = new THREE.CylinderGeometry(0.055, 0.08, 3.4, 6);
    const lanternGeom = new THREE.CylinderGeometry(0.18, 0.13, 0.26, 8);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x2c3238,
      roughness: 0.45,
      metalness: 0.45,
    });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: 0xffcf7a,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });
    const poles = new THREE.InstancedMesh(poleGeom, poleMat, lampPts.length);
    const lanterns = new THREE.InstancedMesh(lanternGeom, lanternMat, lampPts.length);
    const dummy = new THREE.Object3D();
    lampPts.forEach(([x, y], idx) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(x, 0.14 + 1.7, -y);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(x, 0.14 + 3.45, -y);
      dummy.updateMatrix();
      lanterns.setMatrixAt(idx, dummy.matrix);
    });
    group.add(poles, lanterns);
  }

  // 3. Timber plaza benches flanking arrival court
  const benchPts: Point2D[] = [];
  for (const offsetU of [-0.26, -0.14, 0.14, 0.26]) {
    const cand: Point2D = [
      midX + ux * (fLen * offsetU) + inward[0] * Math.min(3.4, apronDepth * 0.72),
      midY + uy * (fLen * offsetU) + inward[1] * Math.min(3.4, apronDepth * 0.72),
    ];
    if (isClearOfBuilding(cand, 1.4)) benchPts.push(cand);
  }
  if (benchPts.length > 0) {
    const seatGeom = new THREE.BoxGeometry(1.75, 0.14, 0.52);
    const legGeom = new THREE.BoxGeometry(1.55, 0.34, 0.42);
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x9b6e44, roughness: 0.72 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x333a42, roughness: 0.5 });
    const seats = new THREE.InstancedMesh(seatGeom, seatMat, benchPts.length);
    const legs = new THREE.InstancedMesh(legGeom, legMat, benchPts.length);
    const dummy = new THREE.Object3D();
    benchPts.forEach(([x, y], idx) => {
      dummy.rotation.set(0, angleY, 0);
      dummy.position.set(x, 0.14 + 0.17, -y);
      dummy.updateMatrix();
      legs.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(x, 0.14 + 0.38, -y);
      dummy.updateMatrix();
      seats.setMatrixAt(idx, dummy.matrix);
    });
    group.add(legs, seats);
  }

  // 4. Clean architectural scale maquette cars in the frontage drop-off lane (for human scale)
  if (fLen >= 16) {
    const carCandidates = [-0.20, 0.05, 0.23];
    const carColors = [0xf4f3ef, 0x4a5562, 0xcbd2d9];
    const placedCars: Array<{ cx: number; cy: number; colorHex: number }> = [];
    carCandidates.forEach((uFrac, idx) => {
      const cx = midX + ux * (fLen * uFrac) + inward[0] * 2.15;
      const cy = midY + uy * (fLen * uFrac) + inward[1] * 2.15;
      if (isClearOfBuilding([cx, cy], 2.8)) {
        placedCars.push({ cx, cy, colorHex: carColors[idx % carColors.length] });
      }
    });

    if (placedCars.length > 0) {
      const shadowG = new THREE.PlaneGeometry(4.5, 2.05);
      shadowG.rotateX(-Math.PI / 2);
      const shadowM = new THREE.MeshBasicMaterial({
        color: 0x0b1016,
        transparent: true,
        opacity: 0.30,
        depthWrite: false,
      });
      const lowerBodyG = new THREE.BoxGeometry(4.15, 0.62, 1.76);
      const upperCabinG = new THREE.BoxGeometry(2.25, 0.48, 1.54);
      const cabinMat = new THREE.MeshStandardMaterial({
        color: 0x263340,
        roughness: 0.22,
        metalness: 0.35,
      });

      for (const { cx, cy, colorHex } of placedCars) {
        const car = new THREE.Group();
        car.position.set(cx, 0.145, -cy);
        car.rotation.y = angleY;

        const sh = new THREE.Mesh(shadowG, shadowM);
        sh.position.y = 0.01;
        const bodyMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.34,
          metalness: 0.22,
        });
        const lowerBody = new THREE.Mesh(lowerBodyG, bodyMat);
        lowerBody.position.y = 0.44;
        const upperCabin = new THREE.Mesh(upperCabinG, cabinMat);
        upperCabin.position.set(-0.15, 0.94, 0);

        car.add(sh, lowerBody, upperCabin);
        group.add(car);
      }
    }
  }

  return group;
}

/**
 * Adds an architectural rooftop crown (perimeter parapet coping rim, recessed gravel/paver deck,
 * louvered elevator/MEP core penthouse with stone cap, and subtle solar/skylight bays) to the
 * topmost floor of each tower or wing.
 */
function buildArchitecturalRooftopCrown(
  targetGroup: THREE.Group,
  polygon: PolygonWithHoles2D,
  roofTopY: number,
  parapetMat: THREE.Material,
  paverMat: THREE.Material,
  mepWallMat: THREE.Material,
  isCompliant: boolean
) {
  const outerArea = ringAreaSqm(polygon.outer);
  if (outerArea < 24) return;

  // 1. Perimeter architectural parapet rim (0.58m tall, 0.46m wide) + recessed technical deck
  const innerRings = insetPolygonMeters(polygon.outer, 0.46);
  if (innerRings.length > 0 && polygon.holes.length === 0 && ringAreaSqm(innerRings[0]) >= 14) {
    const parapetPoly: PolygonWithHoles2D = {
      outer: polygon.outer,
      holes: [innerRings[0]],
    };
    const parapetGeom = createExtrudedSlabGeometry(parapetPoly, roofTopY, 0.58);
    if (parapetGeom) {
      targetGroup.add(new THREE.Mesh(parapetGeom, [parapetMat, parapetMat]));
    }
    const innerDeckGeom = createExtrudedSlabGeometry(
      { outer: innerRings[0], holes: [] },
      roofTopY,
      0.06
    );
    if (innerDeckGeom) {
      targetGroup.add(new THREE.Mesh(innerDeckGeom, [paverMat, parapetMat]));
    }
  }

  // 2. Recessed architectural MEP / elevator overrun penthouse + cantilevered travertine cap
  if (outerArea >= 85 && polygon.holes.length === 0) {
    const coreRings = insetPolygonMeters(
      polygon.outer,
      Math.min(5.4, Math.max(2.4, Math.sqrt(outerArea) * 0.27))
    );
    if (coreRings.length > 0 && ringAreaSqm(coreRings[0]) >= 14) {
      const coreRing = coreRings[0];
      // Cap core area so wide roofs get a proportional core rather than an entire extra story
      const coreArea = ringAreaSqm(coreRing);
      let penthouseRing = coreRing;
      if (coreArea > 95) {
        const tighter = insetPolygonMeters(
          coreRing,
          Math.min(6.0, (Math.sqrt(coreArea) - 8.5) * 0.45)
        );
        if (tighter.length > 0 && ringAreaSqm(tighter[0]) >= 16) {
          penthouseRing = tighter[0];
        }
      }

      const mepPoly: PolygonWithHoles2D = { outer: penthouseRing, holes: [] };
      const mepWalls = createExtrudedSlabGeometry(mepPoly, roofTopY + 0.05, 2.25);
      if (mepWalls) {
        targetGroup.add(new THREE.Mesh(mepWalls, [parapetMat, mepWallMat]));
      }
      const mepCap = createExtrudedSlabGeometry(mepPoly, roofTopY + 2.30, 0.20);
      if (mepCap) {
        targetGroup.add(new THREE.Mesh(mepCap, [parapetMat, parapetMat]));
      }

      // Subtle architectural skylight / solar array frames next to core on larger roofs
      if (outerArea >= 180) {
        let cx = 0, cy = 0;
        for (const [x, y] of penthouseRing) {
          cx += x;
          cy += y;
        }
        cx /= penthouseRing.length;
        cy /= penthouseRing.length;

        const panelMat = new THREE.MeshStandardMaterial({
          color: isCompliant ? 0x283c4f : 0x7f4a4a,
          roughness: 0.25,
          metalness: 0.45,
        });
        for (const [ox, oy] of [[-4.2, 0], [4.2, 0]] as const) {
          const px = cx + ox;
          const py = cy + oy;
          if (
            pointInRing2D([px, py], polygon.outer) &&
            minDistanceToRingEdges([px, py], polygon.outer) > 2.2 &&
            !pointInRing2D([px, py], penthouseRing)
          ) {
            const panel = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 3.2), panelMat);
            panel.position.set(px, roofTopY + 0.22, -py);
            targetGroup.add(panel);
          }
        }
      }
    }
  }
}

/**
 * Adds architectural perimeter colonnade columns & vertical facade fins along outer walls,
 * giving procedural buildings genuine structural rhythm and shadow depth.
 */
function buildArchitecturalColumnsAndFins(
  polys: PolygonWithHoles2D[],
  bottomM: number,
  heightM: number,
  spacingM: number,
  columnWidthM: number,
  colorHex: number
): THREE.InstancedMesh | null {
  const placements: Array<{ x: number; z: number; angleY: number }> = [];

  for (const poly of polys) {
    const ring = poly.outer;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const edgeLen = Math.hypot(dx, dy);
      if (edgeLen < 2.0) continue;

      const angleY = -Math.atan2(-dy, dx);
      const steps = Math.max(1, Math.floor(edgeLen / spacingM));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const px = a[0] + dx * t;
        const py = a[1] + dy * t;
        placements.push({ x: px, z: -py, angleY });
        if (placements.length >= 240) break;
      }
      if (placements.length >= 240) break;
    }
  }

  if (placements.length === 0) return null;

  const colGeom = new THREE.BoxGeometry(columnWidthM, heightM, columnWidthM * 1.15);
  const colMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.52,
    metalness: 0.18,
  });
  const inst = new THREE.InstancedMesh(colGeom, colMat, placements.length);
  const dummy = new THREE.Object3D();

  placements.forEach((p, idx) => {
    dummy.position.set(p.x, bottomM + heightM * 0.5, p.z);
    dummy.rotation.set(0, p.angleY, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  });

  return inst;
}

export function disposeThreeGroup(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.userData?.ownsTexture) {
      textures.add(mesh.userData.ownsTexture as THREE.Texture);
    }
    if (mesh.geometry) {
      geometries.add(mesh.geometry);
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => materials.add(m));
      } else {
        materials.add(mesh.material);
      }
    }
  });
  textures.forEach((t) => t.dispose());
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  root.clear();
}

const ZERO_VEC = new THREE.Vector3(0, 0, 0);

function batchExtrusions(group: THREE.Group) {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const originals: THREE.Mesh[] = [];
  for (const node of group.children) {
    if (
      !(node instanceof THREE.Mesh) ||
      node instanceof THREE.InstancedMesh ||
      !(node.geometry instanceof THREE.ExtrudeGeometry) ||
      !node.position.equals(ZERO_VEC) ||
      node.geometry.index
    ) {
      continue;
    }
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (materials.some((material) => material.transparent)) continue;
    const ranges =
      materials.length === 1
        ? [
            {
              start: 0,
              count: node.geometry.getAttribute("position").count,
              materialIndex: 0,
            },
          ]
        : node.geometry.groups;
    for (const { start, count, materialIndex } of ranges) {
      const material = materials[materialIndex ?? 0];
      const geometry = new THREE.BufferGeometry();
      for (const key of ["position", "normal", "uv"]) {
        const attr = node.geometry.getAttribute(key);
        geometry.setAttribute(
          key,
          new THREE.BufferAttribute(
            attr.array.slice(start * attr.itemSize, (start + count) * attr.itemSize),
            attr.itemSize
          )
        );
      }
      const batch = buckets.get(material) ?? [];
      batch.push(geometry);
      buckets.set(material, batch);
    }
    originals.push(node);
  }

  for (const [material, pieces] of buckets) {
    const batch = pieces.length === 1 ? pieces[0] : mergeGeometries(pieces);
    if (batch) group.add(new THREE.Mesh(batch, material));
    for (const piece of pieces) if (piece !== batch) piece.dispose();
  }
  for (const mesh of originals) {
    mesh.geometry.dispose();
    group.remove(mesh);
  }
}

export function populatePlotThreeGroup(
  targetGroup: THREE.Group,
  evaluation: EvaluationResult,
  selectedDesignIndex: number,
  showAllowedEnvelope: boolean,
  showConcept: boolean
): void {
  disposeThreeGroup(targetGroup);

  const { regulatory, buildingSpec, designs, input } = evaluation;
  const design: ConceptDesign | undefined = showConcept
    ? designs[selectedDesignIndex] ?? designs[0]
    : undefined;
  if (regulatory.plotPolygonMeters.length < 3) return;

  const textures = getProceduralTextures();

  // 1. Site Travertine Plaza Plinth + Subtle Frontage Entry Curb Marker
  const plotPoly: PolygonWithHoles2D = { outer: regulatory.plotPolygonMeters, holes: [] };
  const plinthGeom = createExtrudedSlabGeometry(plotPoly, -0.06, 0.14);
  if (plinthGeom) {
    const plinthMat = new THREE.MeshStandardMaterial({
      map: textures.travertineCap,
      roughness: 0.84,
      metalness: 0.02,
    });
    targetGroup.add(new THREE.Mesh(plinthGeom, plinthMat));

    const borderEdges = new THREE.EdgesGeometry(plinthGeom, 30);
    const borderMat = new THREE.LineBasicMaterial({ color: 0x5c6b7a });
    targetGroup.add(new THREE.LineSegments(borderEdges, borderMat));
  }

  const [fA, fB] = regulatory.frontEdgeSegmentMeters;
  const fLen = Math.hypot(fB[0] - fA[0], fB[1] - fA[1]);
  if (fLen > 1.0) {
    const entryCurbGeom = new THREE.BoxGeometry(Math.min(fLen * 0.92, fLen - 0.5), 0.14, 0.55);
    const entryCurbMat = new THREE.MeshStandardMaterial({ color: 0xac8554, roughness: 0.72 });
    const curbMesh = new THREE.Mesh(entryCurbGeom, entryCurbMat);
    curbMesh.position.set((fA[0] + fB[0]) * 0.5, 0.13, -(fA[1] + fB[1]) * 0.5);
    curbMesh.rotation.y = -Math.atan2(-(fB[1] - fA[1]), fB[0] - fA[0]);
    targetGroup.add(curbMesh);
  }

  // 2. Landscaped Permeable Green Space + Multi-Species Trees, Shrubs & Plaza Site Props
  const grassMat = new THREE.MeshStandardMaterial({
    map: textures.terraceGrass,
    roughness: 0.88,
    metalness: 0.0,
  });

  if (design && design.greenSpacePolygonsMeters.length > 0) {
    for (const planted of design.greenSpacePolygonsMeters) {
      const geometry = createExtrudedSlabGeometry(planted, 0.085, 0.055);
      if (geometry) targetGroup.add(new THREE.Mesh(geometry, grassMat));
    }

    const trees = buildLandscapeTreesGroup(
      design.greenSpacePolygonsMeters,
      0.14,
      1.0,
      6.4,
      78,
      true
    );
    if (trees) {
      targetGroup.add(trees);
    }
  }

  if (design) {
    const groundPolys = design.floors[0]?.polygons ?? [];
    const propsGroup = buildFrontagePlazaAndSiteProps(
      regulatory.plotPolygonMeters,
      regulatory.frontEdgeSegmentMeters,
      groundPolys,
      textures.plazaPaver
    );
    targetGroup.add(propsGroup);

    if (groundPolys.length > 0) {
      const aoSkirt = buildBuildingGroundAoSkirt(
        groundPolys,
        regulatory.plotPolygonMeters,
        0.142
      );
      if (aoSkirt) targetGroup.add(aoSkirt);
    }
  }

  // 3. Articulated Architectural Building Massing + Rooftop Architectural Crown
  if (design && design.floors.length > 0) {
    const isCompliant = design.overallPassed;

    const concreteSlabMat = new THREE.MeshStandardMaterial({
      color: isCompliant ? 0xf3eee6 : 0xe5b4ad,
      roughness: 0.62,
      metalness: 0.04,
    });

    const soffitCapMat = new THREE.MeshStandardMaterial({
      map:
        buildingSpec.id === "CONDO" || buildingSpec.id === "HOTEL"
          ? textures.woodSoffit
          : textures.travertineCap,
      color: isCompliant ? 0xffffff : 0xfca5a5,
      roughness: 0.70,
      metalness: 0.05,
    });

    const roofCapMat = new THREE.MeshStandardMaterial({
      map: textures.travertineCap,
      color: isCompliant ? 0xffffff : 0xfca5a5,
      roughness: 0.76,
      metalness: 0.04,
    });

    const roofPaverMat = new THREE.MeshStandardMaterial({
      map: textures.plazaPaver,
      color: isCompliant ? 0xded9cf : 0xf5b7b1,
      roughness: 0.84,
      metalness: 0.03,
    });

    const mepLouverMat = new THREE.MeshStandardMaterial({
      map: textures.roofMechanical,
      color: isCompliant ? 0xffffff : 0xfca5a5,
      roughness: 0.56,
      metalness: 0.18,
    });

    const towerFacadeMat = new THREE.MeshStandardMaterial({
      map: textures.facadeByType[buildingSpec.id],
      color: isCompliant ? 0xffffff : 0xfca5a5,
      roughness: 0.44,
      metalness: 0.14,
    });

    const podiumFacadeMat = new THREE.MeshStandardMaterial({
      map: textures.podiumFacade,
      color: isCompliant ? 0xffffff : 0xfca5a5,
      roughness: 0.42,
      metalness: 0.12,
    });

    const insetFootprint = (polygon: PolygonWithHoles2D, distance: number) =>
      subtractPolygons2D(
        insetPolygonMeters(polygon.outer, distance),
        polygon.holes.map((outer) => ({ outer, holes: [] }))
      );

    const finColorByType: Record<string, number> = {
      CONDO: 0xc8c0b4,
      MIXED_USE: 0xb8afa2,
      OFFICE: 0x536567,
      COMMERCIAL: 0x94a3b8,
      HOTEL: 0x8c7051,
    };
    for (const floor of design.floors) {
      const next = design.floors[floor.floorNumber];
      const ground = floor.floorNumber === 1;
      const podium = floor.usageLabel === "PODIUM";
      const floorBase = ground ? 0.085 : floor.elevationBottomM;
      const slabTop = floor.elevationBottomM + 0.22;
      const roofBase = floor.elevationTopM - (next ? 0.12 : 0.22);
      for (const polygon of floor.polygons) {
        const slab = createExtrudedSlabGeometry(polygon, floorBase, slabTop - floorBase);
        if (slab) targetGroup.add(new THREE.Mesh(slab, [soffitCapMat, concreteSlabMat]));

        const cap = createExtrudedSlabGeometry(polygon, roofBase, floor.elevationTopM - roofBase);
        if (cap) targetGroup.add(new THREE.Mesh(cap, [roofCapMat, concreteSlabMat]));
        const recess = ground
          ? 0.72
          : podium
            ? 0.32
            : buildingSpec.id === "CONDO" || buildingSpec.id === "HOTEL"
              ? 0.50
              : 0.20;
        const corePolys = insetFootprint(polygon, recess);
        for (const core of corePolys.length > 0 ? corePolys : [polygon]) {
          const wall = createExtrudedSlabGeometry(core, slabTop, roofBase - slabTop);
          if (wall) {
            targetGroup.add(
              new THREE.Mesh(wall, [roofCapMat, podium ? podiumFacadeMat : towerFacadeMat])
            );
          }
        }

        if (ground || (floor.floorNumber % 2 === 0 && recess > 0.3)) {
          const fins = buildArchitecturalColumnsAndFins(
            insetFootprint(polygon, ground ? 0.37 : 0.24),
            slabTop,
            roofBase - slabTop,
            ground ? 4.5 : 6.0,
            ground ? 0.35 : 0.17,
            isCompliant ? finColorByType[buildingSpec.id] : 0xb16a5a
          );
          if (fins) targetGroup.add(fins);
        }

        if (!next) {
          // Architectural rooftop crown (parapet, recessed paver deck, louvered MEP core)
          buildArchitecturalRooftopCrown(
            targetGroup,
            polygon,
            floor.elevationTopM,
            roofCapMat,
            roofPaverMat,
            mepLouverMat,
            isCompliant
          );
          continue;
        }

        // Only render planted terraces on exposed step-back ledges where an upper floor exists.
        if (!floor.hasGreenTerraceRoof) continue;
        const terrace = subtractPolygons2D(insetPolygonMeters(polygon.outer, 0.7), [
          ...next.polygons,
          ...polygon.holes.map((outer) => ({ outer, holes: [] })),
        ]);
        for (const planted of terrace) {
          const deck = createExtrudedSlabGeometry(planted, floor.elevationTopM + 0.015, 0.1);
          if (deck) targetGroup.add(new THREE.Mesh(deck, grassMat));
        }
        const terraceTrees = buildLandscapeTreesGroup(
          terrace,
          floor.elevationTopM + 0.115,
          0.55,
          5.5,
          9,
          false
        );
        if (terraceTrees) targetGroup.add(terraceTrees);
      }
    }
  }

  batchExtrusions(targetGroup);

  // 4. Subtle Sloped 3D Allowed-Space Regulatory Envelope
  if (showAllowedEnvelope && regulatory.envelopeTiers.length > 0) {
    const envFillMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const envWireMat = new THREE.LineBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.65,
    });

    for (const tier of regulatory.envelopeTiers) {
      for (const ring of tier.footprintsMeters) {
        const envGeom = createSlopedEnvelopeGeometry(
          ring,
          tier.elevationMinM,
          tier.elevationMaxM,
          regulatory.frontEdgeSegmentMeters,
          input.roadWidthM
        );
        if (envGeom) {
          targetGroup.add(new THREE.Mesh(envGeom, envFillMat));
          targetGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(envGeom, 24), envWireMat));
        }
      }
    }
  }

  targetGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) obj.frustumCulled = false;
  });
}
