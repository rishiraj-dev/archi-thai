"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl, { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput } from "maplibre-gl";
import * as turf from "@turf/turf";
import * as THREE from "three";
import { Protocol } from "pmtiles";
import {
  closeRing,
  computeOriginLngLat,
  lngLatToMeters,
  metersToLngLat,
  ringAreaSqm,
  type LngLat,
} from "@gmach/zoning-engine";
import { text, useLanguage, useLocale } from "@/lib/locale";
import {
  getAnalysisBlockReason,
  getEffectiveDragMode,
  SATELLITE_MAX_ZOOM,
  useStudioStore,
} from "@/store/useStudioStore";
import { disposeThreeGroup, populatePlotThreeGroup } from "@/three/buildPlotScene";
import { frameStudy } from "@/three/frameStudy";
import { applyContextBasemapMode, populateContextBuildings, populateContextRoads } from "@/three/buildContextScene";
import { onSatelliteRoofUpdate } from "@/three/satelliteRoofTexture";
import {
  CONTEXT_MIN_ZOOM,
  CONTEXT_TILE_ZOOM,
  OVERTURE_ARCHIVE,
  contextBuildingsOnPlot,
  mergeContextBuildings,
  mergeContextRoads,
  type ContextFeature,
} from "@/three/contextFeatures";

const OPENFREEMAP_LIBERTY_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ESRI_SATELLITE_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const DEFAULT_MAX_ZOOM = 22;
const OVERTURE_SOURCE_ID = "overture-buildings";
const OVERTURE_QUERY_LAYER = "overture-buildings-query";
const OVERTURE_PARTS_QUERY = "overture-parts-query";
const FALLBACK_BUILDING_QUERY = "fallback-buildings-query";
const ROAD_QUERY = "context-road-query";
const MAX_RADIUS_BUILDINGS = 1800;
const MAX_RADIUS_ROADS = 550;
const RASTER_PIXEL_BUDGET = 2_200_000;

function mapPixelRatio(container: HTMLElement) {
  const pixels = Math.max(1, container.clientWidth * container.clientHeight);
  return Math.min(window.devicePixelRatio, 1.25, Math.sqrt(RASTER_PIXEL_BUDGET / pixels));
}

function radiusBoundsLngLat(origin: LngLat, radiusM: number): [number, number, number, number] {
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = Math.max(1e-3, 111412.84 * Math.cos((origin[1] * Math.PI) / 180));
  const dLng = radiusM / metersPerDegLng;
  const dLat = radiusM / metersPerDegLat;
  return [origin[0] - dLng, origin[1] - dLat, origin[0] + dLng, origin[1] + dLat];
}

function requiredContextTileKeys(origin: LngLat, radiusM: number): string[] {
  const [west, south, east, north] = radiusBoundsLngLat(origin, radiusM);
  const n = 2 ** CONTEXT_TILE_ZOOM;
  const nw = MercatorCoordinate.fromLngLat([west, north]);
  const se = MercatorCoordinate.fromLngLat([east, south]);
  const minTx = Math.max(0, Math.floor(nw.x * n));
  const maxTx = Math.min(n - 1, Math.floor(se.x * n));
  const minTy = Math.max(0, Math.floor(nw.y * n));
  const maxTy = Math.min(n - 1, Math.floor(se.y * n));
  const keys: string[] = [];
  for (let tx = minTx; tx <= maxTx; tx++) {
    for (let ty = minTy; ty <= maxTy; ty++) {
      keys.push(`${CONTEXT_TILE_ZOOM}/${tx}/${ty}`);
    }
  }
  return keys;
}

function radiusFeatures(
  map: maplibregl.Map,
  queries: Array<{ sourceId: string; sourceLayer: string; layerId: string }>,
  origin: LngLat,
  radiusM: number,
  maxCap: number,
  options: { roads?: boolean; strictZoom?: number } = {}
) {
  const { roads = false, strictZoom } = options;
  const raw: ContextFeature[] = [];
  for (const { sourceId, sourceLayer, layerId } of queries) {
    try {
      const srcFeats = map.querySourceFeatures(sourceId, { sourceLayer }) as ContextFeature[];
      for (const f of srcFeats) {
        if (!f.layer) f.layer = { id: layerId };
        raw.push(f);
      }
    } catch {
      // Source not ready yet
    }
  }

  const seenTiles = new Set<string>();
  let maxLoadedZoom = 0;
  for (const f of raw) {
    const tile =
      f.tile ?? (f._z === undefined ? undefined : { x: f._x!, y: f._y!, z: f._z });
    if (tile) {
      seenTiles.add(`${tile.z}/${tile.x}/${tile.y}`);
      if (tile.z > maxLoadedZoom) maxLoadedZoom = tile.z;
    }
  }
  const targetZoom = strictZoom ?? (maxLoadedZoom >= 13 ? maxLoadedZoom : undefined);

  const metersPerDegLat = 111132.92;
  const metersPerDegLng = Math.max(1e-3, 111412.84 * Math.cos((origin[1] * Math.PI) / 180));
  const seen = new Set<string>();

  const items = raw
    .flatMap((feature) => {
      const tile =
        feature.tile ??
        (feature._z === undefined ? undefined : { x: feature._x!, y: feature._y!, z: feature._z });
      if (tile && targetZoom !== undefined && tile.z !== targetZoom) return [];
      if (tile && tile.z < 13) return [];

      const geometry = feature.geometry;
      if (!geometry) return [];
      if (
        roads &&
        (feature.properties?.brunnel === "tunnel" ||
          ["path", "rail", "transit", "ferry", "aerialway"].includes(
            String(feature.properties?.class)
          ))
      ) {
        return [];
      }

      const [west, south, east, north] = turf.bbox(geometry);
      const dxM = Math.max(west - origin[0], 0, origin[0] - east) * metersPerDegLng;
      const dyM = Math.max(south - origin[1], 0, origin[1] - north) * metersPerDegLat;
      const distM = Math.hypot(dxM, dyM);
      if (distM > radiusM) return [];

      const id = String(
        feature.properties?.id ??
          feature.id ??
          `${west.toFixed(6)},${south.toFixed(6)},${east.toFixed(6)},${north.toFixed(6)}`
      );
      const key = `${feature.layer?.id ?? "src"}/${tile?.z ?? "z"}/${tile?.x ?? "x"}/${tile?.y ?? "y"}/${id}`;
      if (seen.has(key)) return [];
      seen.add(key);

      return [{ feature, tile, key, distM }];
    })
    .sort((a, b) => a.distM - b.distM)
    .slice(0, maxCap)
    .map(({ feature, tile, key }) => {
      if (tile) feature.tile = tile;
      return { feature, key };
    });

  return { items, seenTiles };
}

function emptyFeatureCollection() {
  return { type: "FeatureCollection" as const, features: [] };
}

function buildPlotOverlayFeatures(
  ring: LngLat[],
  frontEdgeIndex: number,
  nearestStation: LngLat | null,
  within500m: boolean,
  origin: LngLat,
  show2dFill: boolean
) {
  if (ring.length < 3) return emptyFeatureCollection();
  const closed = closeRing(ring);
  const safeIdx = ((frontEdgeIndex % ring.length) + ring.length) % ring.length;
  const frontA = ring[safeIdx];
  const frontB = ring[(safeIdx + 1) % ring.length];

  const features: Array<Record<string, unknown>> = [
    {
      type: "Feature",
      properties: { kind: "plot-fill", show2dFill: show2dFill ? 1 : 0 },
      geometry: { type: "Polygon", coordinates: [closed] },
    },
    {
      type: "Feature",
      properties: { kind: "front-edge", show2dFill: show2dFill ? 1 : 0 },
      geometry: { type: "LineString", coordinates: [frontA, frontB] },
    },
  ];

  for (let i = 0; i < ring.length; i++) {
    features.push({
      type: "Feature",
      properties: { kind: "plot-edge-hit", edgeIndex: i },
      geometry: {
        type: "LineString",
        coordinates: [ring[i], ring[(i + 1) % ring.length]],
      },
    });
  }

  if (within500m && nearestStation) {
    features.push({
      type: "Feature",
      properties: { kind: "transit-link" },
      geometry: { type: "LineString", coordinates: [origin, nearestStation] },
    });
  }

  return { type: "FeatureCollection" as const, features };
}

function buildDraftOverlayFeatures(draft: LngLat[], cursor: LngLat | null) {
  if (draft.length === 0) return emptyFeatureCollection();
  const previewPts = cursor ? [...draft, cursor] : draft;

  const features: Array<Record<string, unknown>> = draft.map((pt, idx) => ({
    type: "Feature",
    properties: { kind: idx === 0 && draft.length >= 3 ? "draft-origin-snap" : "draft-pt", idx },
    geometry: { type: "Point", coordinates: pt },
  }));

  if (previewPts.length >= 2) {
    features.push({
      type: "Feature",
      properties: { kind: "draft-line" },
      geometry: {
        type: "LineString",
        coordinates: previewPts.length >= 3 ? [...previewPts, previewPts[0]] : previewPts,
      },
    });
  }

  if (previewPts.length >= 3) {
    features.push({
      type: "Feature",
      properties: { kind: "draft-fill" },
      geometry: {
        type: "Polygon",
        coordinates: [[...previewPts, previewPts[0]]],
      },
    });
  }

  return { type: "FeatureCollection" as const, features };
}

export default function MapStudioCanvas() {
  const { locale, t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const plotGroupRef = useRef<THREE.Group | null>(null);
  const contextGroupRef = useRef<THREE.Group | null>(null);
  const contextRoadRef = useRef<THREE.Group | null>(null);
  const contextAnchorRef = useRef<MercatorCoordinate | null>(null);
  const refreshContextRef = useRef<() => void>(() => {});
  const updateBasemapRef = useRef<() => void>(() => {});
  const draggingCornerRef = useRef<number | null>(null);
  const isOrbitDraggingRef = useRef(false);
  const contextLockedRef = useRef(false);
  const anchorOriginRef = useRef<LngLat>([100.533036, 13.758616]);
  const vertexMarkersRef = useRef<maplibregl.Marker[]>([]);
  const midpointMarkersRef = useRef<maplibregl.Marker[]>([]);
  const styleReadyRef = useRef(false);
  const vectorSourceIdRef = useRef<string | null>(null);
  const cursorLngLatRef = useRef<LngLat | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [cursorHint, setCursorHint] = useState<{
    x: number;
    y: number;
    segmentLenM: number | null;
    areaSqm: number | null;
    canClose: boolean;
  } | null>(null);

  const loadGisDatasets = useStudioStore((s) => s.loadGisDatasets);
  const allZoningGeoJson = useStudioStore((s) => s.allZoningGeoJson);
  const roadsGeoJson = useStudioStore((s) => s.roadsGeoJson);
  const stationsGeoJson = useStudioStore((s) => s.stationsGeoJson);
  const evaluation = useStudioStore((s) => s.evaluation);
  const siteContext = useStudioStore((s) => s.siteContext);
  const plotPolygonLngLat = useStudioStore((s) => s.plotPolygonLngLat);
  const draftPolygonLngLat = useStudioStore((s) => s.draftPolygonLngLat);
  const frontEdgeIndex = useStudioStore((s) => s.frontEdgeIndex);
  const selectedDesignIndex = useStudioStore((s) => s.selectedDesignIndex);
  const isPresenting = useStudioStore((s) => s.isPresenting);
  const showConcept = useStudioStore((s) => s.showConcept);
  const showAllowedEnvelope = useStudioStore((s) => s.showAllowedEnvelope);
  const show3dContext = useStudioStore((s) => s.show3dContext);
  const contextRadiusM = useStudioStore((s) => s.contextRadiusM);
  const showZoningMap = useStudioStore((s) => s.showZoningMap);
  const showBmaRoads = useStudioStore((s) => s.showBmaRoads);
  const journeyStep = useStudioStore((s) => s.journeyStep);
  const toolMode = useStudioStore((s) => s.toolMode);
  const effectiveDragMode = useStudioStore(getEffectiveDragMode);
  const basemapAlbedo = useStudioStore((s) => s.basemapAlbedo);
  const autoOrbit = useStudioStore((s) => s.autoOrbit);
  const cameraCommand = useStudioStore((s) => s.cameraCommand);

  useEffect(() => {
    void loadGisDatasets();
  }, [loadGisDatasets]);

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null): boolean {
      return (
        target instanceof HTMLElement &&
        Boolean(
          target.closest(
            'input:not([type="range"]):not([type="checkbox"]), textarea, select, [contenteditable]'
          )
        )
      );
    }

    function onKeyDown(ev: KeyboardEvent) {
      const st = useStudioStore.getState();

      if (
        ev.code === "Space" &&
        st.journeyStep === "STEP_3_3D_DESIGN" &&
        st.toolMode !== "DRAW_PLOT" &&
        !isTypingTarget(ev.target)
      ) {
        ev.preventDefault();
        if (!ev.repeat) {
          st.setSpaceInvertDrag(true);
        }
        return;
      }

      if (ev.key === "Escape" && st.isPresenting) {
        ev.preventDefault();
        st.setPresenting(false);
        return;
      }
      if (ev.key === "Escape" && st.toolMode === "RESHAPE_PLOT") {
        st.setToolMode("SELECT_EDIT");
        return;
      }
      if (
        st.toolMode !== "DRAW_PLOT" ||
        (ev.key !== "Escape" &&
          ev.target instanceof HTMLElement &&
          ev.target.closest("input, select, textarea, button, [contenteditable]"))
      ) {
        return;
      }
      if (ev.key === "Enter" && st.draftPolygonLngLat.length >= 3) {
        ev.preventDefault();
        st.finishDraftPolygon();
      } else if (ev.key === "Backspace" && st.draftPolygonLngLat.length > 0) {
        ev.preventDefault();
        st.undoDraftPoint();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        st.cancelDraftPolygon();
      }
    }

    function onKeyUp(ev: KeyboardEvent) {
      if (ev.code === "Space") {
        const st = useStudioStore.getState();
        if (st.spaceInvertDrag) {
          ev.preventDefault();
          st.setSpaceInvertDrag(false);
        }
      }
    }

    function onWindowBlur() {
      const st = useStudioStore.getState();
      if (st.spaceInvertDrag) {
        st.setSpaceInvertDrag(false);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, []);

  // Initialize MapLibre GL JS + exact flat WebMercator Three.js CustomLayerInterface (zero ECEF tilt!)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let disposed = false;
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    const initialOrigin = useStudioStore.getState().evaluation.regulatory.originLngLat;
    anchorOriginRef.current = initialOrigin;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_LIBERTY_STYLE,
      center: initialOrigin,
      zoom: 17.65,
      pitch: 0,
      bearing: 0,
      maxPitch: 68,
      pixelRatio: mapPixelRatio(containerRef.current),
      maxTileCacheSize: 16,
      maxZoom: DEFAULT_MAX_ZOOM,
      canvasContextAttributes: { antialias: false },
    });
    mapRef.current = map;
    map.doubleClickZoom.disable();
    map.once("idle", () => { if (!disposed) setMapReady(true); });

    const resizeObserver = new ResizeObserver(() => {
      if (!disposed) {
        const ratio = mapPixelRatio(map.getContainer());
        if (Math.abs(ratio - map.getPixelRatio()) > 0.01) map.setPixelRatio(ratio);
        else map.resize();
        const state = useStudioStore.getState();
        if (state.isPresenting) {
          map.jumpTo(frameStudy(map, state.evaluation, state.selectedDesignIndex, {
            presenting: true, concept: true, envelope: false, bearing: map.getBearing(),
          }));
        }
      }
    });
    resizeObserver.observe(containerRef.current);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let setMapLanguage: (() => void) | undefined;
    const unsubscribeLocale = useLocale.subscribe(() => setMapLanguage?.());
    const unsubscribeRoofAtlas = onSatelliteRoofUpdate(() => {
      if (contextGroupRef.current) {
        const st = useStudioStore.getState();
        applyContextBasemapMode(
          contextGroupRef.current,
          st.evaluation.regulatory.originLngLat,
          st.basemapAlbedo === "SATELLITE"
        );
      }
      map.triggerRepaint();
    });
    let cachedTileKey: string | null = null;
    let cachedRoadTileKey: string | null = null;
    let cachedBuildings: ReturnType<typeof mergeContextBuildings> = [];
    let cachedRoads: ReturnType<typeof mergeContextRoads> = [];
    let lastPlot: LngLat[] | null | undefined;
    let lastRemovalKey: string | null = null;
    let lastLowPoly = false;
    let lastRadiusM = -1;
    let lastOriginKey = "";
    let usingOverture = false;
    let buildingsLocked = false;
    let roadsLocked = false;
    let tilesChanged = true;
    let contextActive = false;

    function isContextRadiusLocked() {
      const st = useStudioStore.getState();
      if (!st.show3dContext || st.journeyStep !== "STEP_3_3D_DESIGN") return false;
      const origin = st.evaluation.regulatory.originLngLat;
      const originKey = `${origin[0].toFixed(5)},${origin[1].toFixed(5)}`;
      const lowPoly = st.basemapAlbedo === "LOW_POLY_RENDER";
      const locked =
        originKey === lastOriginKey &&
        st.contextRadiusM === lastRadiusM &&
        buildingsLocked &&
        (!lowPoly || roadsLocked);
      contextLockedRef.current = locked;
      return locked;
    }

    function refreshContext() {
      const group = contextGroupRef.current;
      const roadsGroup = contextRoadRef.current;
      const source = vectorSourceIdRef.current;
      if (!styleReadyRef.current || !group || !roadsGroup || !source) return;
      const state = useStudioStore.getState();
      const enabled =
        state.show3dContext &&
        state.journeyStep === "STEP_3_3D_DESIGN" &&
        map.getZoom() >= CONTEXT_MIN_ZOOM;
      const lowPoly = enabled && state.basemapAlbedo === "LOW_POLY_RENDER";
      const radiusM = state.contextRadiusM;
      group.visible = enabled;
      roadsGroup.visible = lowPoly;
      if (!enabled) {
        setContextLoading(false);
        if (contextActive) {
          disposeThreeGroup(group);
          disposeThreeGroup(roadsGroup);
          cachedTileKey = null;
          cachedRoadTileKey = null;
          cachedBuildings = [];
          cachedRoads = [];
          lastPlot = undefined;
          lastRemovalKey = null;
          lastRadiusM = -1;
          lastOriginKey = "";
          usingOverture = false;
          buildingsLocked = false;
          roadsLocked = false;
          contextLockedRef.current = false;
          tilesChanged = true;
        }
        contextActive = false;
        return;
      }
      contextActive = true;

      const replacementPlot = getAnalysisBlockReason(state) ? null : state.plotPolygonLngLat;
      const origin = state.evaluation.regulatory.originLngLat;
      const originKey = `${origin[0].toFixed(5)},${origin[1].toFixed(5)}`;
      const radiusChanged = radiusM !== lastRadiusM || originKey !== lastOriginKey;
      const plotChanged = lastPlot !== replacementPlot;
      let roadsChanged = lastLowPoly !== lowPoly || radiusChanged;

      if (radiusChanged) {
        buildingsLocked = false;
        roadsLocked = false;
        contextLockedRef.current = false;
      }
      if (lastLowPoly !== lowPoly) {
        roadsLocked = false;
        contextLockedRef.current = false;
      }

      // Fast exit: once the exact circle (origin, radiusM) is built from Overture tiles,
      // camera orbit, tilt, or panning far away never re-queries or rebuilds geometry.
      if (buildingsLocked && (!lowPoly || roadsLocked) && !plotChanged && !roadsChanged) {
        setContextLoading(false);
        applyContextBasemapMode(group, origin, state.basemapAlbedo === "SATELLITE");
        return;
      }

      // Never run heavy polygon union / BufferGeometry upload mid-gesture while orbiting or panning.
      const cameraBusy = map.isMoving() || isOrbitDraggingRef.current || state.autoOrbit;
      if (cameraBusy && !radiusChanged && !plotChanged && cachedTileKey !== null) {
        return;
      }

      const overtureSourceIdle = map.isSourceLoaded(OVERTURE_SOURCE_ID);
      let sceneChanged = false;

      if (!buildingsLocked && (tilesChanged || radiusChanged)) {
        const overtureRes = radiusFeatures(
          map,
          [
            { sourceId: OVERTURE_SOURCE_ID, sourceLayer: "building", layerId: OVERTURE_QUERY_LAYER },
            { sourceId: OVERTURE_SOURCE_ID, sourceLayer: "building_part", layerId: OVERTURE_PARTS_QUERY },
          ],
          origin,
          radiusM,
          MAX_RADIUS_BUILDINGS,
          { strictZoom: CONTEXT_TILE_ZOOM }
        );

        const reqTiles = requiredContextTileKeys(origin, radiusM);
        const allReqOvertureTilesPresent =
          reqTiles.length > 0 && reqTiles.every((tk) => overtureRes.seenTiles.has(tk));

        if (overtureRes.items.length > 0) {
          usingOverture = true;
          const key = `ov|${originKey}|${radiusM}|${overtureRes.items.map(({ key: k }) => k).sort().join("|")}`;
          if (key !== cachedTileKey) {
            cachedTileKey = key;
            cachedBuildings = mergeContextBuildings(overtureRes.items.map(({ feature }) => feature));
            sceneChanged = true;
          }
          if (allReqOvertureTilesPresent || overtureSourceIdle) {
            buildingsLocked = true;
          }
        } else if (!usingOverture) {
          // Only use fallback buildings during initial load before Overture arrives;
          // never thrash back to fallback during orbit/pan.
          const fallbackRes = radiusFeatures(
            map,
            [{ sourceId: source, sourceLayer: "building", layerId: FALLBACK_BUILDING_QUERY }],
            origin,
            radiusM,
            MAX_RADIUS_BUILDINGS
          );
          if (fallbackRes.items.length > 0) {
            const key = `fb|${originKey}|${radiusM}|${fallbackRes.items.map(({ key: k }) => k).sort().join("|")}`;
            if (key !== cachedTileKey) {
              cachedTileKey = key;
              cachedBuildings = mergeContextBuildings(fallbackRes.items.map(({ feature }) => feature));
              sceneChanged = true;
            }
          }
        } else if (radiusChanged && cachedBuildings.length > 0) {
          sceneChanged = true;
        }
      }

      if (lowPoly && !roadsLocked && (tilesChanged || roadsChanged)) {
        const roadSourceIdle = map.isSourceLoaded(source);
        const roadsRes = radiusFeatures(
          map,
          [{ sourceId: source, sourceLayer: "transportation", layerId: ROAD_QUERY }],
          origin,
          radiusM + 20,
          MAX_RADIUS_ROADS,
          { roads: true }
        );
        const bounds = radiusBoundsLngLat(origin, radiusM + 20);
        const roadKey = `${originKey}|${radiusM}|${roadsRes.items.map(({ key: k }) => k).sort().join("|")}`;
        if (roadKey !== cachedRoadTileKey && (roadsRes.items.length > 0 || roadSourceIdle)) {
          cachedRoadTileKey = roadKey;
          cachedRoads = mergeContextRoads(roadsRes.items.map(({ feature }) => feature), bounds);
          roadsChanged = true;
        }
        if (roadSourceIdle && roadsRes.items.length > 0) {
          roadsLocked = true;
        }
      }

      if (buildingsLocked && (!lowPoly || roadsLocked)) {
        tilesChanged = false;
      }

      if (cachedTileKey === null) {
        setContextLoading(!overtureSourceIdle);
        return;
      }
      if (!sceneChanged && !roadsChanged && !plotChanged && !radiusChanged) {
        if (buildingsLocked || overtureSourceIdle) setContextLoading(false);
        applyContextBasemapMode(group, origin, state.basemapAlbedo === "SATELLITE");
        return;
      }

      const visibleBuildings = cachedBuildings;
      setContextLoading(!buildingsLocked && !overtureSourceIdle && visibleBuildings.length < 10);
      const sanitizedPlot = replacementPlot ? state.evaluation.regulatory.sanitizedPlotLngLat : [];
      const hidden = contextBuildingsOnPlot(visibleBuildings, sanitizedPlot);
      const removalKey = [...hidden].sort().join("|");
      const rebuildBuildings = sceneChanged || radiusChanged || lastRemovalKey !== removalKey;
      if (rebuildBuildings) {
        populateContextBuildings(
          group,
          origin,
          visibleBuildings.filter(({ buildingId }) => !hidden.has(buildingId)),
          state.basemapAlbedo === "SATELLITE"
        );
        contextAnchorRef.current = MercatorCoordinate.fromLngLat(origin);
      } else {
        applyContextBasemapMode(group, origin, state.basemapAlbedo === "SATELLITE");
      }
      if (rebuildBuildings || roadsChanged || (lowPoly && plotChanged)) {
        const anchor = contextAnchorRef.current?.toLngLat();
        populateContextRoads(
          roadsGroup,
          anchor ? [anchor.lng, anchor.lat] : origin,
          lowPoly ? cachedRoads : [],
          sanitizedPlot,
          radiusM
        );
      }
      lastPlot = replacementPlot;
      lastRemovalKey = removalKey;
      lastLowPoly = lowPoly;
      lastRadiusM = radiusM;
      lastOriginKey = originKey;
      contextLockedRef.current = buildingsLocked && (!lowPoly || roadsLocked);
      map.triggerRepaint();
    }

    function scheduleContext() {
      if (disposed || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        refreshContext();
      }, 155);
    }
    refreshContextRef.current = scheduleContext;

    function syncZoomLimit() {
      const state = useStudioStore.getState();
      state.setSatelliteZoomLimited(map.getZoom() >= DEFAULT_MAX_ZOOM - 0.001);
    }
    map.on("zoom", syncZoomLimit);

    map.on("style.load", () => {
      if (disposed) return;

      const style = map.getStyle();
      const vectorSourceId =
        Object.keys(style.sources).find((k) => style.sources[k]?.type === "vector") ?? null;
      vectorSourceIdRef.current = vectorSourceId;

      const layerList = style.layers ?? [];
      const lastGroundLayer = layerList.reduce((index, layer, i) =>
        layer.type === "fill" || layer.type === "fill-extrusion" || layer.type === "line" ? i : index, -1);
      const labelAnchor = layerList.slice(lastGroundLayer + 1).find((layer) => layer.type === "symbol")?.id;
      const flatBuildings = layerList.filter((layer) => layer.type === "fill" && layer["source-layer"] === "building");
      const extrusions = layerList.filter((layer) => layer.type === "fill-extrusion" && layer["source-layer"] === "building");
      const labels = layerList.filter((layer) => layer.type === "symbol");
      setMapLanguage = () => {
        const lang = useLocale.getState().locale;
        for (const layer of labels) {
          const sourceLayer = layer["source-layer"] ?? "";
          const original = layer.layout?.["text-field"];
          if (!original || !["place", "poi", "water_name", "transportation_name", "aerodrome_label"].includes(sourceLayer) ||
              /shield/.test(layer.id)) continue;
          map.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", `name:${lang}`], ["get", `name_${lang}`], ["get", "name"], ""]);
        }
      };
      setMapLanguage();


      updateBasemapRef.current = () => {
        const state = useStudioStore.getState();
        const satellite = state.basemapAlbedo === "SATELLITE";
        const analysis = state.journeyStep === "STEP_3_3D_DESIGN";
        const context = state.show3dContext && analysis;
        const lowPoly = context && state.basemapAlbedo === "LOW_POLY_RENDER" && map.getZoom() >= CONTEXT_MIN_ZOOM;
        const visibility = (id: string, visible: boolean) => {
          const next = visible ? "visible" : "none";
          if (map.getLayoutProperty(id, "visibility") !== next) map.setLayoutProperty(id, "visibility", next);
        };
        visibility("esri-satellite-layer", satellite);
        visibility(OVERTURE_QUERY_LAYER, context);
        visibility(OVERTURE_PARTS_QUERY, context);
        if (vectorSourceId) {
          visibility(FALLBACK_BUILDING_QUERY, context);
          visibility(ROAD_QUERY, lowPoly);
        }
        visibility("bma-roads-line", state.showBmaRoads && !state.isPresenting);
        visibility("osm-stations-circle", !state.isPresenting);
        visibility("active-plot-transit-link", !analysis);
        for (const label of labels) {
          const localLabel = ["poi", "housenumber", "transportation"].includes(label["source-layer"] ?? "");
          visibility(label.id, !state.isPresenting && !(analysis && localLabel) && label.layout?.visibility !== "none");
        }
        for (const id of ["bma-zoning-other-fill", "bma-zoning-p3-fill", "bma-zoning-p3-border"]) {
          visibility(id, state.showZoningMap && !state.isPresenting);
        }
        for (const layer of flatBuildings) visibility(layer.id, !satellite && state.basemapAlbedo !== "LOW_POLY_RENDER");
        for (const layer of extrusions) visibility(layer.id, false);
        if (contextGroupRef.current) {
          applyContextBasemapMode(
            contextGroupRef.current,
            state.evaluation.regulatory.originLngLat,
            satellite
          );
        }

      };

      // Improve base map albedo: warm architectural ground & higher-contrast asphalt road fills
      for (const lyr of style.layers ?? []) {
        if (lyr.type === "background") {
          try {
            map.setPaintProperty(lyr.id, "background-color", "#efeae0");
          } catch {
            // Ignore
          }
        }
      }

      // Add Esri World Imagery Satellite source + layer (placed cleanly beneath zoning & labels)
      map.addSource("esri-satellite", {
        type: "raster",
        tiles: [ESRI_SATELLITE_TILES],
        tileSize: 256,
        maxzoom: SATELLITE_MAX_ZOOM,
        attribution: "Esri World Imagery",
      });
      map.addLayer(
        {
          id: "esri-satellite-layer",
          type: "raster",
          source: "esri-satellite",
          layout: {
            visibility:
              useStudioStore.getState().basemapAlbedo === "SATELLITE" ? "visible" : "none",
          },
          paint: {
            "raster-opacity": 1,
            "raster-contrast": 0.08,
            "raster-resampling": "linear",
          },
        },
        labelAnchor
      );

      map.addSource(OVERTURE_SOURCE_ID, {
        type: "vector",
        url: `pmtiles://${OVERTURE_ARCHIVE}`,
        attribution: "Building footprints © Overture Maps Foundation",
      });
      for (const [id, source, layer] of [
        [OVERTURE_QUERY_LAYER, OVERTURE_SOURCE_ID, "building"],
        [OVERTURE_PARTS_QUERY, OVERTURE_SOURCE_ID, "building_part"],
        ...(vectorSourceId ? [[FALLBACK_BUILDING_QUERY, vectorSourceId, "building"]] : []),
      ]) {
        map.addLayer({ id, type: "fill", source, "source-layer": layer, minzoom: CONTEXT_MIN_ZOOM,
          layout: { visibility: "none" }, paint: { "fill-opacity": 0 } }, labelAnchor);
      }
      if (vectorSourceId) {
        map.addLayer({ id: ROAD_QUERY, type: "line", source: vectorSourceId, "source-layer": "transportation",
          minzoom: CONTEXT_MIN_ZOOM, layout: { visibility: "none" }, paint: { "line-opacity": 0, "line-width": 8 } }, labelAnchor);
      }

      // Add GIS and interactive sources
      map.addSource("bma-all-zoning", {
        type: "geojson",
        data: (useStudioStore.getState().allZoningGeoJson ?? emptyFeatureCollection()) as never,
      });
      map.addSource("bma-roads", {
        type: "geojson",
        data: (useStudioStore.getState().roadsGeoJson ?? emptyFeatureCollection()) as never,
      });
      map.addSource("osm-stations", {
        type: "geojson",
        data: (useStudioStore.getState().stationsGeoJson ?? emptyFeatureCollection()) as never,
      });
      map.addSource("active-plot", {
        type: "geojson",
        data: emptyFeatureCollection(),
      });
      map.addSource("draft-plot", {
        type: "geojson",
        data: emptyFeatureCollection(),
      });

      // Full-Bangkok Colored Comprehensive Plan Zoning Map
      map.addLayer(
        {
          id: "bma-zoning-other-fill",
          type: "fill",
          source: "bma-all-zoning",
          filter: ["!=", ["get", "is_p3"], true],
          paint: {
            "fill-color": ["get", "hex"],
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.22, 15, 0.12, 17, 0.05],
          },
        },
        labelAnchor
      );
      map.addLayer(
        {
          id: "bma-zoning-p3-fill",
          type: "fill",
          source: "bma-all-zoning",
          filter: ["==", ["get", "is_p3"], true],
          paint: {
            "fill-color": "#dc2626",
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.34, 15, 0.18, 17.5, 0.09],
          },
        },
        labelAnchor
      );
      map.addLayer(
        {
          id: "bma-zoning-p3-border",
          type: "line",
          source: "bma-all-zoning",
          filter: ["==", ["get", "is_p3"], true],
          paint: {
            "line-color": "#b91c1c",
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 15, 2.0],
            "line-opacity": 0.72,
          },
        },
        labelAnchor
      );

      map.addLayer(
        {
          id: "bma-roads-line",
          type: "line",
          source: "bma-roads",
          layout: {
            visibility: useStudioStore.getState().showBmaRoads ? "visible" : "none",
          },
          paint: {
            "line-color": "#d97706",
            "line-width": 3.0,
            "line-opacity": 0.8,
          },
        },
        labelAnchor
      );

      // Active Plot layers
      map.addLayer({
        id: "active-plot-fill-2d",
        type: "fill",
        source: "active-plot",
        filter: ["all", ["==", ["get", "kind"], "plot-fill"], ["==", ["get", "show2dFill"], 1]],
        paint: { "fill-color": "#f59e0b", "fill-opacity": 0.24 },
      });
      map.addLayer({
        id: "active-plot-transit-link",
        type: "line",
        source: "active-plot",
        filter: ["==", ["get", "kind"], "transit-link"],
        paint: { "line-color": "#059669", "line-width": 2.2, "line-dasharray": [2, 2] },
      });
      map.addLayer({
        id: "active-plot-outline",
        type: "line",
        source: "active-plot",
        filter: ["==", ["get", "kind"], "plot-fill"],
        paint: { "line-color": "#0f172a", "line-width": 2.6, "line-opacity": ["get", "show2dFill"] },
      });
      map.addLayer({
        id: "active-plot-edge-hit",
        type: "line",
        source: "active-plot",
        filter: ["==", ["get", "kind"], "plot-edge-hit"],
        paint: { "line-color": "#f59e0b", "line-width": 14, "line-opacity": 0.0 },
      });
      map.addLayer({
        id: "active-plot-front-edge",
        type: "line",
        source: "active-plot",
        filter: ["==", ["get", "kind"], "front-edge"],
        paint: { "line-color": "#d97706", "line-width": 6, "line-opacity": ["get", "show2dFill"] },
      });

      // CAD Draft Drawing layers
      map.addLayer({
        id: "draft-plot-fill",
        type: "fill",
        source: "draft-plot",
        filter: ["==", ["get", "kind"], "draft-fill"],
        paint: { "fill-color": "#0ea5e9", "fill-opacity": 0.22 },
      });
      map.addLayer({
        id: "draft-plot-line",
        type: "line",
        source: "draft-plot",
        filter: ["==", ["get", "kind"], "draft-line"],
        paint: { "line-color": "#0284c7", "line-width": 2.5, "line-dasharray": [2, 1.5] },
      });
      map.addLayer({
        id: "draft-plot-points",
        type: "circle",
        source: "draft-plot",
        filter: ["==", ["get", "kind"], "draft-pt"],
        paint: {
          "circle-radius": 5.5,
          "circle-color": "#ffffff",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#0284c7",
        },
      });
      map.addLayer({
        id: "draft-plot-origin-snap",
        type: "circle",
        source: "draft-plot",
        filter: ["==", ["get", "kind"], "draft-origin-snap"],
        paint: {
          "circle-radius": 8,
          "circle-color": "#10b981",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#ffffff",
        },
      });

      map.addLayer({
        id: "osm-stations-circle",
        type: "circle",
        source: "osm-stations",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1.6, 13, 2.8, 15.5, 5.2],
          "circle-color": "#059669",
          "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 15, 1.8],
          "circle-stroke-color": "#ffffff",
          "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.55, 14, 0.95],
        },
      });

      // Exact Flat WebMercator Three.js CustomLayerInterface:
      // +X = East (m), +Y = Up (m, 100% perpendicular to flat map!), +Z = South (m)
      const scene = new THREE.Scene();
      const camera = new THREE.Camera();

      const hemiLight = new THREE.HemisphereLight(0xfffaf0, 0x8a9186, 1.32);
      scene.add(hemiLight);

      const sunLight = new THREE.DirectionalLight(0xfff0d4, 2.28);
      sunLight.position.set(165, 290, 140);
      scene.add(sunLight);

      const fillLight = new THREE.DirectionalLight(0xd9e8f6, 0.78);
      fillLight.position.set(-165, 185, -135);
      scene.add(fillLight);

      const rimBounceLight = new THREE.DirectionalLight(0xf7e6ce, 0.42);
      rimBounceLight.position.set(-85, 95, 195);
      scene.add(rimBounceLight);

      const contextRoot = new THREE.Group();
      const contextGroup = new THREE.Group();
      const roadGroup = new THREE.Group();
      const plotGroup = new THREE.Group();
      contextRoot.add(contextGroup, roadGroup);
      scene.add(contextRoot, plotGroup);
      contextGroupRef.current = contextGroup;
      contextRoadRef.current = roadGroup;
      plotGroupRef.current = plotGroup;

      let renderer: THREE.WebGLRenderer | null = null;
      const projMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const rotXHalfPi = new THREE.Matrix4().makeRotationX(Math.PI / 2);
      const scaleVec = new THREE.Vector3();
      let cachedMercOriginLng = NaN;
      let cachedMercOriginLat = NaN;
      let cachedMerc = MercatorCoordinate.fromLngLat(anchorOriginRef.current, 0);
      let cachedMercScale = cachedMerc.meterInMercatorCoordinateUnits();
      let cachedPlotScaleX = 1;
      let cachedPlotScaleZ = 1;

      const flatMercatorThreeLayer: CustomLayerInterface = {
        id: "p3-flat-mercator-3d",
        type: "custom",
        renderingMode: "3d",
        onAdd(mapInstance, gl) {
          renderer = new THREE.WebGLRenderer({
            canvas: mapInstance.getCanvas(),
            context: gl,
            antialias: false,
          });
          renderer.autoClear = false;
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = 1.06;
        },
        render(_gl, options: CustomRenderMethodInput) {
          if (!renderer || useStudioStore.getState().journeyStep !== "STEP_3_3D_DESIGN") return;
          const origin = anchorOriginRef.current;
          if (origin[0] !== cachedMercOriginLng || origin[1] !== cachedMercOriginLat) {
            cachedMercOriginLng = origin[0];
            cachedMercOriginLat = origin[1];
            cachedMerc = MercatorCoordinate.fromLngLat(origin, 0);
            cachedMercScale = cachedMerc.meterInMercatorCoordinateUnits();
            const metreRef = MercatorCoordinate.fromLngLat(metersToLngLat([100, 100], origin));
            cachedPlotScaleX = (metreRef.x - cachedMerc.x) / (100 * cachedMercScale);
            cachedPlotScaleZ = (cachedMerc.y - metreRef.y) / (100 * cachedMercScale);
          }
          const merc = cachedMerc;
          const s = cachedMercScale;

          projMat.fromArray(
            options.defaultProjectionData.mainMatrix as unknown as number[]
          );
          localMat
            .makeTranslation(merc.x, merc.y, merc.z)
            .scale(scaleVec.set(s, -s, s))
            .multiply(rotXHalfPi);

          const contextAnchor = contextAnchorRef.current;
          if (contextAnchor) {
            contextRoot.position.set(
              (contextAnchor.x - merc.x) / s,
              0,
              (contextAnchor.y - merc.y) / s
            );
            contextRoot.scale.setScalar(contextAnchor.meterInMercatorCoordinateUnits() / s);
          }
          plotGroup.scale.set(cachedPlotScaleX, 1, cachedPlotScaleZ);
          camera.projectionMatrix.multiplyMatrices(projMat, localMat);
          renderer.resetState();
          renderer.clearDepth();
          renderer.render(scene, camera);
        },
        onRemove() {
          renderer?.dispose();
          renderer = null;
        },
      };

      map.addLayer(flatMercatorThreeLayer, labelAnchor);
      styleReadyRef.current = true;

      updateBasemapRef.current();
      syncPlotAndThree();
      scheduleContext();
    });

    map.on("sourcedata", (event) => {
      if (event.sourceId === vectorSourceIdRef.current || event.sourceId === OVERTURE_SOURCE_ID) {
        if (isContextRadiusLocked()) return;
        tilesChanged = true;
        if (!isOrbitDraggingRef.current && !useStudioStore.getState().autoOrbit) {
          scheduleContext();
        }
      }
    });
    map.on("moveend", () => {
      if (isOrbitDraggingRef.current || useStudioStore.getState().autoOrbit) return;
      if (styleReadyRef.current) updateBasemapRef.current();
      if (isContextRadiusLocked()) return;
      tilesChanged = true;
      scheduleContext();
    });

    map.on("mousedown", () => {
      const state = useStudioStore.getState();
      if (state.autoOrbit) state.toggleAutoOrbit();
    });

    map.on("click", (e) => {
      if (!styleReadyRef.current) return;
      const state = useStudioStore.getState();
      const clickedLngLat: LngLat = [e.lngLat.lng, e.lngLat.lat];

      if (state.toolMode === "DRAW_PLOT") {
        if (e.originalEvent.detail > 1) return;
        if (state.draftPolygonLngLat.length >= 3) {
          const firstPt = map.project(state.draftPolygonLngLat[0]);
          const distPx = Math.hypot(firstPt.x - e.point.x, firstPt.y - e.point.y);
          if (distPx < 18) {
            setCursorHint(null);
            state.finishDraftPolygon();
            return;
          }
        }
        state.addDraftPoint(clickedLngLat);
        return;
      }

      if (state.toolMode === "PICK_FRONT_EDGE" || state.journeyStep === "STEP_2_ROAD_TYPE") {
        const hits = map.queryRenderedFeatures(e.point, {
          layers: ["active-plot-edge-hit"],
        });
        if (hits.length > 0 && typeof hits[0].properties?.edgeIndex === "number") {
          state.setFrontEdgeIndex(hits[0].properties.edgeIndex);
          return;
        }
      }

      if (state.showBmaRoads && state.journeyStep !== "STEP_1_PLOT_2D") {
        const roadHits = map.queryRenderedFeatures(e.point, {
          layers: ["bma-roads-line"],
        });
        if (roadHits.length > 0) {
          const row = Number(roadHits[0].properties?.RIDEOFWAY ?? 0);
          if (row > 0) {
            state.setRoadWidthM(row);
          }
        }
      }
    });

    map.on("mousemove", (e) => {
      if (!styleReadyRef.current) return;
      const state = useStudioStore.getState();
      if (state.toolMode === "DRAW_PLOT") {
        map.getCanvas().style.cursor = "crosshair";
        const cur: LngLat = [e.lngLat.lng, e.lngLat.lat];
        cursorLngLatRef.current = cur;

        const draft = state.draftPolygonLngLat;
        const draftSrc = map.getSource("draft-plot") as maplibregl.GeoJSONSource | undefined;
        if (draftSrc) {
          draftSrc.setData(buildDraftOverlayFeatures(draft, cur) as never);
        }

        let segLen: number | null = null;
        let areaSqm: number | null = null;
        let canClose = false;

        if (draft.length >= 1) {
          const last = draft[draft.length - 1];
          segLen = turf.distance(turf.point(last), turf.point(cur), { units: "meters" });
        }
        if (draft.length >= 2) {
          const candidate = [...draft, cur];
          const orig = computeOriginLngLat(candidate);
          areaSqm = ringAreaSqm(candidate.map((p) => lngLatToMeters(p, orig)));
        }
        if (draft.length >= 3) {
          const firstPx = map.project(draft[0]);
          canClose = Math.hypot(firstPx.x - e.point.x, firstPx.y - e.point.y) < 18;
        }

        setCursorHint({
          x: e.point.x,
          y: e.point.y,
          segmentLenM: segLen,
          areaSqm,
          canClose,
        });
      } else {
        if (cursorLngLatRef.current !== null) {
          cursorLngLatRef.current = null;
          setCursorHint(null);
        }
        if (getEffectiveDragMode(state) === "ORBIT") {
          map.getCanvas().style.cursor = "grab";
        } else if (state.toolMode === "PICK_FRONT_EDGE" || state.journeyStep === "STEP_2_ROAD_TYPE") {
          const hits = map.queryRenderedFeatures(e.point, {
            layers: ["active-plot-edge-hit"],
          });
          map.getCanvas().style.cursor = hits.length > 0 ? "pointer" : "";
        } else {
          map.getCanvas().style.cursor = "";
        }
      }
    });

    function syncPlotAndThree() {
      const m = mapRef.current;
      const grp = plotGroupRef.current;
      if (!m || !styleReadyRef.current) return;

      const st = useStudioStore.getState();
      const { originLngLat } = st.evaluation.regulatory;
      anchorOriginRef.current = originLngLat;

      const show3dBuilding = st.journeyStep === "STEP_3_3D_DESIGN" && !getAnalysisBlockReason(st);

      const plotSrc = m.getSource("active-plot") as maplibregl.GeoJSONSource | undefined;
      if (plotSrc) {
        plotSrc.setData(
          buildPlotOverlayFeatures(
            st.toolMode === "DRAW_PLOT" ? [] : st.plotPolygonLngLat,
            st.frontEdgeIndex,
            st.siteContext.nearestStationCoord,
            st.siteContext.within500mTransit,
            originLngLat,
            !show3dBuilding
          ) as never
        );
      }

      if (grp) {
        if (!show3dBuilding) {
          disposeThreeGroup(grp);
        } else {
          populatePlotThreeGroup(grp, st.evaluation, st.selectedDesignIndex, st.showAllowedEnvelope && !st.isPresenting, st.showConcept || st.isPresenting);
        }
      }
      m.triggerRepaint();
    }

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      unsubscribeLocale();
      unsubscribeRoofAtlas();
      if (timer !== undefined) clearTimeout(timer);
      refreshContextRef.current = () => {};
      updateBasemapRef.current = () => {};
      contextAnchorRef.current = null;
      styleReadyRef.current = false;
      vertexMarkersRef.current.forEach((mk) => mk.remove());
      midpointMarkersRef.current.forEach((mk) => mk.remove());
      vertexMarkersRef.current = [];
      midpointMarkersRef.current = [];
      if (plotGroupRef.current) disposeThreeGroup(plotGroupRef.current);
      if (contextGroupRef.current) disposeThreeGroup(contextGroupRef.current);
      if (contextRoadRef.current) disposeThreeGroup(contextRoadRef.current);
      map.remove();
      maplibregl.removeProtocol("pmtiles");
      mapRef.current = null;
    };
  }, []);

  // Left-drag 3D Orbit mode (reacts instantly to both toolbar toggle and Spacebar hold)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvas();

    if (effectiveDragMode === "ORBIT" && toolMode !== "DRAW_PLOT") {
      map.dragPan.disable();
      canvas.style.cursor = "grab";
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let pendingDx = 0;
      let pendingDy = 0;
      let rafId: number | null = null;

      const flushOrbit = () => {
        rafId = null;
        if (!dragging || (pendingDx === 0 && pendingDy === 0)) return;
        const nextBearing = map.getBearing() + pendingDx * 0.45;
        const nextPitch = Math.max(0, Math.min(75, map.getPitch() - pendingDy * 0.35));
        pendingDx = 0;
        pendingDy = 0;
        map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
      };

      const onDown = (ev: MouseEvent) => {
        if (ev.button !== 0) return;
        dragging = true;
        isOrbitDraggingRef.current = true;
        lastX = ev.clientX;
        lastY = ev.clientY;
        pendingDx = 0;
        pendingDy = 0;
        canvas.style.cursor = "grabbing";
      };
      const onMove = (ev: MouseEvent) => {
        if (!dragging) return;
        pendingDx += ev.clientX - lastX;
        pendingDy += ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushOrbit);
        }
      };
      const onUp = () => {
        if (!dragging) return;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          flushOrbit();
        }
        dragging = false;
        isOrbitDraggingRef.current = false;
        canvas.style.cursor = "grab";
        if (!contextLockedRef.current) {
          refreshContextRef.current();
        }
      };

      canvas.addEventListener("mousedown", onDown);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        isOrbitDraggingRef.current = false;
        canvas.removeEventListener("mousedown", onDown);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        canvas.style.cursor = "";
        map.dragPan.enable();
      };
    } else {
      canvas.style.cursor = "";
      map.dragPan.enable();
    }
  }, [effectiveDragMode, toolMode]);

  // Turntable spin
  useEffect(() => {
    const map = mapRef.current;
    if (!autoOrbit || !map) return;
    const state = useStudioStore.getState();
    const frame = frameStudy(map, state.evaluation, state.selectedDesignIndex, {
      concept: state.showConcept || state.isPresenting,
      envelope: state.showAllowedEnvelope && !state.isPresenting,
      presenting: state.isPresenting, bearing: map.getBearing(), fullOrbit: true,
    });
    map.jumpTo({ ...frame, zoom: Math.min(frame.zoom, map.getZoom()) });
    let frameId = 0;
    let previousTime: number | undefined;
    const spin = (time: number) => {
      if (previousTime === undefined) previousTime = time;
      if (time - previousTime >= 40) {
        map.jumpTo({ bearing: (map.getBearing() + Math.min(time - previousTime, 120) * 0.012) % 360 });
        previousTime = time;
      }
      frameId = requestAnimationFrame(spin);
    };
    frameId = requestAnimationFrame(spin);
    return () => {
      cancelAnimationFrame(frameId);
      refreshContextRef.current();
    };
  }, [autoOrbit]);

  // Camera commands
  useEffect(() => {
    const map = mapRef.current;
    if (!map || cameraCommand.seq === 0) return;
    map.resize();
    const state = useStudioStore.getState();
    const origin = state.evaluation.regulatory.originLngLat;
    const bounds = new maplibregl.LngLatBounds();
    state.plotPolygonLngLat.forEach((coord) => bounds.extend(coord));
    const fittedZoom = bounds.isEmpty() ? undefined : map.cameraForBounds(bounds, {
      padding: Math.round(Math.min(map.getCanvas().clientWidth, map.getCanvas().clientHeight) * 0.28),
      maxZoom: 19.5,
    })?.zoom;

    const frame = (bearing?: number) => frameStudy(map, state.evaluation, state.selectedDesignIndex, {
      concept: state.showConcept || state.isPresenting,
      envelope: state.showAllowedEnvelope && !state.isPresenting,
      presenting: state.isPresenting, bearing,
    });
    const flatPadding = { top: 0, bottom: 0, left: 0, right: 0 };

    switch (cameraCommand.kind) {
      case "TO_2D":
        map.easeTo({
          center: state.toolMode === "DRAW_PLOT" ? map.getCenter() : origin,
          pitch: 0, bearing: 0, padding: flatPadding, duration: 650,
        });
        break;
      case "TO_3D":
        map.easeTo({ ...frame(), duration: 720 });
        break;
      case "ROTATE_LEFT":
        map.easeTo({ bearing: map.getBearing() - 45, duration: 350 });
        break;
      case "ROTATE_RIGHT":
        map.easeTo({ bearing: map.getBearing() + 45, duration: 350 });
        break;
      case "ZOOM_IN":
        map.zoomIn({ duration: 250 });
        break;
      case "ZOOM_OUT":
        map.zoomOut({ duration: 250 });
        break;
      case "LOCATE":
        if (cameraCommand.location) map.easeTo({
          center: cameraCommand.location, pitch: 0, bearing: 0, padding: flatPadding, zoom: 16.8, duration: 650,
        });
        break;
      case "FIT_PLOT":
        if (state.journeyStep === "STEP_3_3D_DESIGN") {
          map.easeTo({ ...frame(map.getBearing()), duration: 650 });
        } else {
          map.easeTo({ center: origin, zoom: fittedZoom ?? 17.3, pitch: 0, bearing: 0, padding: flatPadding, duration: 650 });
        }
        break;
    }
  }, [cameraCommand]);

  // Push GIS datasets
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    if (allZoningGeoJson) {
      (map.getSource("bma-all-zoning") as maplibregl.GeoJSONSource | undefined)?.setData(
        allZoningGeoJson as never
      );
    }
    if (roadsGeoJson) {
      (map.getSource("bma-roads") as maplibregl.GeoJSONSource | undefined)?.setData(
        roadsGeoJson as never
      );
    }
    if (stationsGeoJson) {
      (map.getSource("osm-stations") as maplibregl.GeoJSONSource | undefined)?.setData(
        stationsGeoJson as never
      );
    }
  }, [allZoningGeoJson, roadsGeoJson, stationsGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getMaxZoom() !== DEFAULT_MAX_ZOOM) map.setMaxZoom(DEFAULT_MAX_ZOOM);
    useStudioStore.getState().setSatelliteZoomLimited(
      map.getZoom() >= DEFAULT_MAX_ZOOM - 0.001
    );
    updateBasemapRef.current();
    refreshContextRef.current();
  }, [
    basemapAlbedo,
    showZoningMap,
    showBmaRoads,
    journeyStep,
    isPresenting,
    show3dContext,
    contextRadiusM,
  ]);

  // Draft overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const src = map.getSource("draft-plot") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(buildDraftOverlayFeatures(draftPolygonLngLat, cursorLngLatRef.current) as never);
    }
    if (toolMode !== "DRAW_PLOT") setCursorHint(null);
  }, [draftPolygonLngLat, toolMode]);

  // Sync plot, textured neighborhood context, and procedural 3D building
  useEffect(() => {
    const map = mapRef.current;
    const grp = plotGroupRef.current;
    if (!map || !styleReadyRef.current) return;

    const { originLngLat } = evaluation.regulatory;
    anchorOriginRef.current = originLngLat;
    const state = useStudioStore.getState();
    const show3dBuilding = journeyStep === "STEP_3_3D_DESIGN" && !getAnalysisBlockReason(state);
    refreshContextRef.current();

    const plotSrc = map.getSource("active-plot") as maplibregl.GeoJSONSource | undefined;
    if (plotSrc) {
      plotSrc.setData(
        buildPlotOverlayFeatures(
          toolMode === "DRAW_PLOT" ? [] : plotPolygonLngLat,
          frontEdgeIndex,
          siteContext.nearestStationCoord,
          siteContext.within500mTransit,
          originLngLat,
          !show3dBuilding
        ) as never
      );
    }

    if (grp) {
      if (!show3dBuilding) {
        disposeThreeGroup(grp);
      } else {
        populatePlotThreeGroup(grp, evaluation, selectedDesignIndex, showAllowedEnvelope && !isPresenting, showConcept || isPresenting);
      }
    }
    map.triggerRepaint();
  }, [
    evaluation,
    plotPolygonLngLat,
    frontEdgeIndex,
    siteContext,
    selectedDesignIndex,
    showAllowedEnvelope,
    showConcept,
    isPresenting,
    journeyStep,
    toolMode,
  ]);

  // Keep the dragged marker mounted while the engine and midpoint overlays update.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    vertexMarkersRef.current.forEach((mk) => mk.remove());
    vertexMarkersRef.current = [];

    const ring = useStudioStore.getState().plotPolygonLngLat;
    if (isPresenting || toolMode === "DRAW_PLOT" || ring.length < 3 ||
        (journeyStep !== "STEP_1_PLOT_2D" && toolMode !== "RESHAPE_PLOT")) return;

    const isStep1 = journeyStep === "STEP_1_PLOT_2D";
    ring.forEach((coord, idx) => {
      const el = document.createElement("div");
      el.className = isStep1
        ? "h-4 w-4 rounded-full border-2 border-slate-950 bg-white shadow-lg cursor-grab active:cursor-grabbing hover:border-sky-500"
        : "h-3 w-3 rounded-full border-2 border-slate-900 bg-white shadow cursor-grab active:cursor-grabbing hover:border-sky-500";
      el.title =
        ring.length > 3
          ? text(locale, `Corner ${idx + 1}: Drag to reshape, Right-click to delete`, `จุดมุม ${idx + 1} ลากเพื่อปรับ คลิกขวาเพื่อลบ`)
          : text(locale, `Corner ${idx + 1}: Drag to reshape`, `จุดมุม ${idx + 1} ลากเพื่อปรับ`);

      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        useStudioStore.getState().removePlotVertex(idx);
      });

      el.setAttribute("aria-label", text(locale, `Plot corner ${idx + 1}`, `จุดมุมแปลง ${idx + 1}`));
      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat(coord)
        .addTo(map);

      marker.on("dragstart", () => {
        draggingCornerRef.current = idx;
      });
      marker.on("dragend", () => {
        draggingCornerRef.current = null;
      });
      let lastEdit = 0;
      const commitPosition = () => {
        const pos = marker.getLngLat();
        const current = useStudioStore.getState().plotPolygonLngLat[idx];
        if (current && (pos.lng !== current[0] || pos.lat !== current[1])) {
          useStudioStore.getState().movePlotVertex(idx, [pos.lng, pos.lat]);
        }
      };
      marker.on("drag", () => {
        const now = performance.now();
        if (now - lastEdit < 75) return;
        lastEdit = now;
        commitPosition();
      });
      marker.on("dragend", commitPosition);
      el.addEventListener("click", (event) => event.stopPropagation());

      vertexMarkersRef.current.push(marker);
    });

  }, [plotPolygonLngLat.length, toolMode, journeyStep, isPresenting, locale]);

  useEffect(() => {
    for (const [index, marker] of vertexMarkersRef.current.entries()) {
      if (index !== draggingCornerRef.current) marker.setLngLat(plotPolygonLngLat[index]);
    }
    refreshContextRef.current();
  }, [plotPolygonLngLat]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    midpointMarkersRef.current.forEach((marker) => marker.remove());
    midpointMarkersRef.current = [];
    if (isPresenting || toolMode === "DRAW_PLOT" || plotPolygonLngLat.length < 3 ||
        (journeyStep === "STEP_3_3D_DESIGN" && toolMode === "SELECT_EDIT")) return;
    const isStep1 = journeyStep === "STEP_1_PLOT_2D";

    plotPolygonLngLat.forEach((coordA, idx) => {
      const coordB = plotPolygonLngLat[(idx + 1) % plotPolygonLngLat.length];
      const mid: LngLat = [(coordA[0] + coordB[0]) * 0.5, (coordA[1] + coordB[1]) * 0.5];
      const edgeLenM = turf.distance(turf.point(coordA), turf.point(coordB), { units: "meters" });
      const isFront = idx === frontEdgeIndex;
      const isPickingRoad =
        toolMode === "PICK_FRONT_EDGE" || journeyStep === "STEP_2_ROAD_TYPE";

      const el = document.createElement("button");
      el.type = "button";

      if (isPickingRoad) {
        el.className = isFront
          ? "px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-500 text-slate-950 border-2 border-white shadow-lg cursor-pointer"
          : "px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-900/90 text-slate-200 border border-amber-400/70 shadow cursor-pointer hover:bg-amber-500 hover:text-slate-950";
        el.textContent = isFront
          ? text(locale, `Front (${edgeLenM.toFixed(0)}m)`, `ด้านหน้า (${edgeLenM.toFixed(0)} ม.)`)
          : text(locale, `Edge ${idx + 1} (${edgeLenM.toFixed(0)}m)`, `ด้าน ${idx + 1} (${edgeLenM.toFixed(0)} ม.)`);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          useStudioStore.getState().setFrontEdgeIndex(idx);
        });
      } else if (isStep1) {
        el.className =
          "px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-900/85 text-white border border-slate-600 shadow cursor-pointer hover:bg-sky-600";
        el.textContent = `+ ${edgeLenM.toFixed(1)}m`;
        el.title = text(locale, "Click to split this edge and add a new corner", "คลิกเพื่อแบ่งด้านและเพิ่มจุดมุม");
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          useStudioStore.getState().insertPlotVertexAfter(idx, mid);
        });
      } else {
        el.className = isFront
          ? "h-2.5 w-2.5 rounded-full bg-amber-500 border border-white shadow cursor-pointer"
          : "h-2 w-2 rounded-full bg-slate-700/80 border border-white shadow cursor-pointer hover:bg-sky-500";
        el.title = text(locale, `Edge ${idx + 1} (${edgeLenM.toFixed(1)}m) - Click to split edge`, `ด้าน ${idx + 1} (${edgeLenM.toFixed(1)} ม.) คลิกเพื่อแบ่งด้าน`);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          useStudioStore.getState().insertPlotVertexAfter(idx, mid);
        });
      }

      const mk = new maplibregl.Marker({ element: el }).setLngLat(mid).addTo(map);
      midpointMarkersRef.current.push(mk);
    });
  }, [plotPolygonLngLat, frontEdgeIndex, toolMode, journeyStep, isPresenting, locale]);

  return (
    <div className="relative h-full w-full select-none">
      <div ref={containerRef} className="h-full w-full" />
      {!mapReady && <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center bg-[#eceadf] text-xs text-[var(--muted)]">{t("Loading Bangkok map…", "กำลังโหลดแผนที่กรุงเทพฯ…")}</div>}
      {mapReady && contextLoading && <div role="status" className="studio-map-chrome pointer-events-none absolute bottom-24 left-2 px-2.5 py-1.5 text-xs md:left-4">{t("Loading nearby buildings…", "กำลังโหลดอาคารโดยรอบ…")}</div>}

      {toolMode === "DRAW_PLOT" && cursorHint && (
        <div
          style={{ left: cursorHint.x + 16, top: cursorHint.y + 16 }}
          className="pointer-events-none absolute z-30 rounded-lg border border-sky-500/60 bg-slate-950/90 px-2.5 py-1.5 text-[11px] text-slate-100 shadow-xl backdrop-blur"
        >
          {cursorHint.canClose ? (
            <div className="font-bold text-emerald-400">{t("Click green start point to close plot", "คลิกจุดเริ่มต้นสีเขียวเพื่อปิดขอบแปลง")}</div>
          ) : (
            <div className="font-medium text-sky-300">
              {draftPolygonLngLat.length === 0
                ? t("Click map to place Corner 1", "คลิกบนแผนที่เพื่อวางจุดมุมแรก")
                : t(`Edge: ${cursorHint.segmentLenM?.toFixed(1)} m`, `ความยาวด้าน ${cursorHint.segmentLenM?.toFixed(1)} ม.`)}
            </div>
          )}
          {cursorHint.areaSqm !== null && cursorHint.areaSqm > 1 && (
            <div className="font-mono text-[10px] text-slate-300">
              {t("Area", "พื้นที่")} {Math.round(cursorHint.areaSqm).toLocaleString(locale)} {t("m²", "ตร.ม.")}
            </div>
          )}
          {draftPolygonLngLat.length >= 3 && !cursorHint.canClose && (
            <div className="text-[10px] text-slate-400">{t("Press Enter to finish", "กด Enter เพื่อยืนยัน")}</div>
          )}
        </div>
      )}
    </div>
  );
}
