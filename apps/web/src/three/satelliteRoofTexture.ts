import * as THREE from "three";
import { MercatorCoordinate } from "maplibre-gl";
import type { LngLat } from "@gmach/zoning-engine";

const ESRI_SATELLITE_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ROOF_TILE_ZOOM = 17;
const GRID_RADIUS = 2; // 5x5 tiles (~1.5km x 1.5km around origin)
const SAMPLE_TILE_PX = 128; // Downsampled per-tile buffer for fast CPU roof color averaging
const MAX_CACHED_TILES = 96;

export interface SatelliteRoofColorSampler {
  width: number;
  height: number;
  gridSpan: number;
  minMercX: number;
  maxMercX: number;
  minMercY: number;
  maxMercY: number;
  pixels: Uint8ClampedArray | null;
  loadedTiles: Uint8Array;
  loadedCount: number;
}

const tileCache = new Map<string, HTMLImageElement>();
let activeKey = "";
let activeSampler: SatelliteRoofColorSampler | null = null;
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function onSatelliteRoofUpdate(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function scheduleNotify() {
  if (notifyTimer !== null) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    for (const cb of listeners) cb();
  }, 90);
}

export function getSatelliteRoofSampler(origin: LngLat): SatelliteRoofColorSampler {
  const n = 2 ** ROOF_TILE_ZOOM;
  const centerMerc = MercatorCoordinate.fromLngLat(origin);
  const cx = Math.floor(centerMerc.x * n);
  const cy = Math.floor(centerMerc.y * n);
  const key = `${ROOF_TILE_ZOOM}/${cx}/${cy}`;

  if (activeSampler && activeKey === key) {
    return activeSampler;
  }

  const gridSpan = GRID_RADIUS * 2 + 1;
  const minTileX = cx - GRID_RADIUS;
  const minTileY = cy - GRID_RADIUS;
  const width = gridSpan * SAMPLE_TILE_PX;
  const height = gridSpan * SAMPLE_TILE_PX;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const sampler: SatelliteRoofColorSampler = {
    width,
    height,
    gridSpan,
    minMercX: minTileX / n,
    maxMercX: (minTileX + gridSpan) / n,
    minMercY: minTileY / n,
    maxMercY: (minTileY + gridSpan) / n,
    pixels: null,
    loadedTiles: new Uint8Array(gridSpan * gridSpan),
    loadedCount: 0,
  };

  activeKey = key;
  activeSampler = sampler;

  if (!ctx) return sampler;

  let syncDraws = 0;
  const refreshPixels = () => {
    try {
      sampler.pixels = ctx.getImageData(0, 0, width, height).data;
    } catch {
      sampler.pixels = null;
    }
  };

  for (let dx = 0; dx < gridSpan; dx++) {
    for (let dy = 0; dy < gridSpan; dy++) {
      const tx = minTileX + dx;
      const ty = minTileY + dy;
      const tileIdx = dy * gridSpan + dx;
      const tileKey = `${ROOF_TILE_ZOOM}/${tx}/${ty}`;

      const commitTile = (img: HTMLImageElement, isAsync: boolean) => {
        if (activeSampler !== sampler) return;
        ctx.drawImage(
          img,
          dx * SAMPLE_TILE_PX,
          dy * SAMPLE_TILE_PX,
          SAMPLE_TILE_PX,
          SAMPLE_TILE_PX
        );
        if (sampler.loadedTiles[tileIdx] === 0) {
          sampler.loadedTiles[tileIdx] = 1;
          sampler.loadedCount++;
        }
        if (isAsync) {
          refreshPixels();
          scheduleNotify();
        } else {
          syncDraws++;
        }
      };

      const cached = tileCache.get(tileKey);
      if (cached) {
        if (cached.complete && cached.naturalWidth > 0) {
          commitTile(cached, false);
        }
        continue;
      }

      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (tileCache.size >= MAX_CACHED_TILES) {
          const oldest = tileCache.keys().next().value;
          if (oldest !== undefined) tileCache.delete(oldest);
        }
        tileCache.set(tileKey, img);
        commitTile(img, true);
      };
      img.src = ESRI_SATELLITE_TILES.replace("{z}", String(ROOF_TILE_ZOOM))
        .replace("{y}", String(ty))
        .replace("{x}", String(tx));
    }
  }

  if (syncDraws > 0) {
    refreshPixels();
  }

  return sampler;
}

/**
 * Computes the average satellite roof color for a single building footprint by sampling
 * interior points across its outer polygon ring (avoiding street/shadow edges and UV skew).
 */
export function sampleBuildingAverageRoofColor(
  sampler: SatelliteRoofColorSampler,
  outerRingLngLat: number[][]
): THREE.Color | null {
  const { pixels, width, height, gridSpan, minMercX, maxMercX, minMercY, maxMercY, loadedTiles } =
    sampler;
  if (!pixels || outerRingLngLat.length < 3) return null;

  const spanX = maxMercX - minMercX;
  const spanY = maxMercY - minMercY;
  if (spanX <= 0 || spanY <= 0) return null;

  const ringCount =
    outerRingLngLat.length > 3 &&
    outerRingLngLat[0][0] === outerRingLngLat[outerRingLngLat.length - 1][0] &&
    outerRingLngLat[0][1] === outerRingLngLat[outerRingLngLat.length - 1][1]
      ? outerRingLngLat.length - 1
      : outerRingLngLat.length;

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ringCount; i++) {
    cx += outerRingLngLat[i][0];
    cy += outerRingLngLat[i][1];
  }
  cx /= ringCount;
  cy /= ringCount;

  const candidates: Array<[number, number]> = [[cx, cy]];
  const step = Math.max(1, Math.floor(ringCount / 8));
  for (let i = 0; i < ringCount && candidates.length < 13; i += step) {
    const vx = outerRingLngLat[i][0];
    const vy = outerRingLngLat[i][1];
    // Inset 45% toward centroid so samples hit roof interior rather than street shadow
    candidates.push([cx * 0.45 + vx * 0.55, cy * 0.45 + vy * 0.55]);
    candidates.push([cx * 0.72 + vx * 0.28, cy * 0.72 + vy * 0.28]);
  }

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let fallbackCount = 0;

  for (const [lng, lat] of candidates) {
    const merc = MercatorCoordinate.fromLngLat([lng, lat]);
    const u = (merc.x - minMercX) / spanX;
    const v = (merc.y - minMercY) / spanY;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;

    const tileX = Math.min(gridSpan - 1, Math.floor(u * gridSpan));
    const tileY = Math.min(gridSpan - 1, Math.floor(v * gridSpan));
    if (loadedTiles[tileY * gridSpan + tileX] === 0) continue;

    const px = Math.min(width - 1, Math.floor(u * width));
    const py = Math.min(height - 1, Math.floor(v * height));
    const idx = (py * width + px) * 4;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    fallbackR += r;
    fallbackG += g;
    fallbackB += b;
    fallbackCount++;

    // Reject deep cast-shadow pixels when cleaner roof pixels exist
    if (luma >= 34) {
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
    }
  }

  const finalCount = count > 0 ? count : fallbackCount;
  if (finalCount === 0) return null;

  let nr = (count > 0 ? rSum : fallbackR) / (finalCount * 255);
  let ng = (count > 0 ? gSum : fallbackG) / (finalCount * 255);
  let nb = (count > 0 ? bSum : fallbackB) / (finalCount * 255);

  // Calibrate albedo for 3D lighting + procedural roof detail multiplication
  const color = new THREE.Color().setRGB(nr, ng, nb, THREE.SRGBColorSpace);
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  hsl.s = Math.min(0.52, hsl.s * 1.12);
  hsl.l = THREE.MathUtils.clamp(0.32 + hsl.l * 0.56, 0.30, 0.88);
  color.setHSL(hsl.h, hsl.s, hsl.l);
  return color;
}
