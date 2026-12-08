"use client";

import { create } from "zustand";
import {
  autoFixPlotPolygonLngLat,
  evaluatePlot,
  computeOriginLngLat,
  isSimplePlotRing,
  lngLatToMeters,
  ringAreaSqm,
  PRESET_P3_SITES,
  resolveSiteContext,
  sanitizePlotPolygonLngLat,
  stripClosingPoint,
  type BuildingTypeId,
  type EvaluationResult,
  type GeoJsonFeatureCollection,
  type LngLat,
  type ResolvedSiteContext,
} from "@gmach/zoning-engine";

export type JourneyStep = "STEP_1_PLOT_2D" | "STEP_2_ROAD_TYPE" | "STEP_3_3D_DESIGN";
export type ToolMode = "SELECT_EDIT" | "DRAW_PLOT" | "PICK_FRONT_EDGE" | "RESHAPE_PLOT";
export type DragControlMode = "PAN" | "ORBIT";
export type BasemapAlbedoMode = "WARM_STUDIO" | "SATELLITE" | "LOW_POLY_RENDER";

export const SATELLITE_MAX_ZOOM = 18;

interface CameraCommand {
  kind: "NONE" | "TO_2D" | "TO_3D" | "ROTATE_LEFT" | "ROTATE_RIGHT" | "ZOOM_IN" | "ZOOM_OUT" | "FIT_PLOT" | "LOCATE";
  seq: number;
  location?: LngLat;
}

interface StudioState {
  allZoningGeoJson: GeoJsonFeatureCollection | null;
  roadsGeoJson: GeoJsonFeatureCollection | null;
  stationsGeoJson: GeoJsonFeatureCollection | null;
  gisLoaded: boolean;
  gisError: string | null;
  drawingError: string | null;
  satelliteZoomLimited: boolean;

  journeyStep: JourneyStep;
  toolMode: ToolMode;
  dragControlMode: DragControlMode;
  spaceInvertDrag: boolean;
  basemapAlbedo: BasemapAlbedoMode;
  autoOrbit: boolean;
  isPresenting: boolean;
  cameraCommand: CameraCommand;

  showAllowedEnvelope: boolean;
  showConcept: boolean;
  showZoningMap: boolean;
  show3dContext: boolean;
  contextRadiusM: number;
  showBmaRoads: boolean;

  activePresetId: string | null;
  plotPolygonLngLat: LngLat[];
  draftPolygonLngLat: LngLat[];
  buildingType: BuildingTypeId;
  frontEdgeIndex: number;
  roadWidthM: number;
  roadWidthOverridden: boolean;
  targetFloorsOverride: number | null;
  enablePublicParkFarBonus: boolean;
  publicOpenSpaceSqm: number;
  selectedDesignIndex: number;

  siteContext: ResolvedSiteContext;
  evaluation: EvaluationResult;

  loadGisDatasets: () => Promise<void>;
  setJourneyStep: (step: JourneyStep) => void;
  selectPresetSite: (presetId: string, stayInCurrentStep?: boolean) => void;
  setPlotPolygon: (ring: LngLat[], preserveOverrides?: boolean) => void;
  movePlotVertex: (vertexIndex: number, lngLat: LngLat) => void;
  insertPlotVertexAfter: (edgeIndex: number, lngLat: LngLat) => void;
  removePlotVertex: (vertexIndex: number) => void;
  setBuildingType: (buildingType: BuildingTypeId) => void;
  setFrontEdgeIndex: (edgeIndex: number) => void;
  setRoadWidthM: (widthM: number) => void;
  resetRoadToDetected: () => void;
  setTargetFloorsOverride: (floors: number | null) => void;
  setEnablePublicParkFarBonus: (enabled: boolean) => void;
  setPublicOpenSpaceSqm: (sqm: number) => void;
  setSelectedDesignIndex: (index: number) => void;
  startDrawingNewPlot: () => void;
  setToolMode: (mode: ToolMode) => void;
  addDraftPoint: (lngLat: LngLat) => void;
  undoDraftPoint: () => void;
  finishDraftPolygon: () => void;
  autoFixDraftPolygon: () => void;
  autoFixPlotOutline: () => void;
  cancelDraftPolygon: () => void;
  setDragControlMode: (mode: DragControlMode) => void;
  setSpaceInvertDrag: (active: boolean) => void;
  setSatelliteZoomLimited: (limited: boolean) => void;
  setBasemapAlbedo: (mode: BasemapAlbedoMode) => void;
  toggleAutoOrbit: () => void;
  issueCameraCommand: (kind: CameraCommand["kind"]) => void;
  locateSite: (location: LngLat) => void;
  setPresenting: (presenting: boolean) => void;
  setSceneView: (view: "CONCEPT" | "ENVELOPE" | "BOTH") => void;
  toggleZoningMap: () => void;
  toggle3dContext: () => void;
  setContextRadiusM: (radiusM: number) => void;
  toggleBmaRoads: () => void;
}

const initialPreset = PRESET_P3_SITES[0];
const initialContext = resolveSiteContext(initialPreset.polygonLngLat, null, null, null);
const initialEvaluation = evaluatePlot({
  plotPolygonLngLat: initialPreset.polygonLngLat,
  buildingType: initialPreset.defaultBuildingType,
  frontEdgeIndex: initialPreset.defaultFrontEdgeIndex,
  roadWidthM: initialPreset.defaultRoadWidthM,
  targetFloorsOverride: null,
  enablePublicParkFarBonus: false,
  publicOpenSpaceSqm: 150,
  siteContext: initialContext,
});

export function getSiteBlockReason(state: Pick<StudioState,
  "gisLoaded" | "gisError" | "siteContext" | "evaluation"
>): string | null {
  if (!state.gisLoaded) return state.gisError ? "Bangkok map data could not load." : "Loading Bangkok map data.";
  if (!state.siteContext.simpleOutline) return "Adjust the plot so its edges do not cross.";
  if (state.evaluation.regulatory.plotAreaSqm < 1) return "Draw a plot with at least 1 m² of area.";
  if (state.siteContext.crossesZoneBoundary) return "The plot crosses the P.3 boundary. Move its corners inside P.3.";
  if (!state.siteContext.inP3Zone) return "Choose a plot inside Commercial Zone P.3.";
  return null;
}

export function getEffectiveDragMode(
  state: Pick<StudioState, "journeyStep" | "toolMode" | "dragControlMode" | "spaceInvertDrag">
): DragControlMode {
  if (state.journeyStep !== "STEP_3_3D_DESIGN" || state.toolMode === "DRAW_PLOT") {
    return "PAN";
  }
  if (!state.spaceInvertDrag) return state.dragControlMode;
  return state.dragControlMode === "PAN" ? "ORBIT" : "PAN";
}

export function getAnalysisBlockReason(state: Pick<StudioState,
  "gisLoaded" | "gisError" | "siteContext" | "evaluation" | "roadWidthOverridden"
>): string | null {
  const blocked = getSiteBlockReason(state);
  if (blocked) return blocked;
  if (!state.roadWidthOverridden && !state.siteContext.detectedRoadWidthKnown) {
    return "Enter the right-of-way width for the selected frontage.";
  }
  return null;
}

let lastSite: {
  keys: readonly unknown[];
  context: ResolvedSiteContext;
} | undefined;

function recomputeAll(params: Pick<StudioState,
  "plotPolygonLngLat" | "buildingType" | "frontEdgeIndex" | "roadWidthM" | "roadWidthOverridden" |
  "targetFloorsOverride" | "enablePublicParkFarBonus" | "publicOpenSpaceSqm" |
  "allZoningGeoJson" | "roadsGeoJson" | "stationsGeoJson"
>) {
  const keys = [params.plotPolygonLngLat, params.allZoningGeoJson, params.roadsGeoJson, params.stationsGeoJson, params.frontEdgeIndex];
  if (!lastSite || keys.some((key, index) => key !== lastSite?.keys[index])) {
    lastSite = {
      keys,
      context: resolveSiteContext(
        params.plotPolygonLngLat, params.allZoningGeoJson, params.roadsGeoJson,
        params.stationsGeoJson, params.frontEdgeIndex,
      ),
    };
  }
  const siteContext = lastSite.context;
  const effectiveRoadWidth = params.roadWidthOverridden
    ? params.roadWidthM
    : siteContext.detectedRoadWidthM;

  const evaluation = evaluatePlot({
    plotPolygonLngLat: params.plotPolygonLngLat,
    buildingType: params.buildingType,
    frontEdgeIndex: params.frontEdgeIndex,
    roadWidthM: effectiveRoadWidth,
    targetFloorsOverride: params.targetFloorsOverride,
    enablePublicParkFarBonus: params.enablePublicParkFarBonus,
    publicOpenSpaceSqm: params.publicOpenSpaceSqm,
    siteContext,
  });

  return {
    siteContext,
    roadWidthM: effectiveRoadWidth,
    evaluation,
  };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  allZoningGeoJson: null,
  roadsGeoJson: null,
  stationsGeoJson: null,
  gisLoaded: false,
  gisError: null,
  drawingError: null,
  satelliteZoomLimited: false,

  journeyStep: "STEP_1_PLOT_2D",
  toolMode: "SELECT_EDIT",
  dragControlMode: "PAN",
  spaceInvertDrag: false,
  basemapAlbedo: "SATELLITE",
  autoOrbit: false,
  isPresenting: false,
  cameraCommand: { kind: "NONE", seq: 0 },

  showAllowedEnvelope: false,
  showConcept: true,
  showZoningMap: true,
  show3dContext: true,
  contextRadiusM: 320,
  showBmaRoads: false,

  activePresetId: initialPreset.id,
  plotPolygonLngLat: initialPreset.polygonLngLat,
  draftPolygonLngLat: [],
  buildingType: initialPreset.defaultBuildingType,
  frontEdgeIndex: initialPreset.defaultFrontEdgeIndex,
  roadWidthM: initialPreset.defaultRoadWidthM,
  roadWidthOverridden: true,
  targetFloorsOverride: null,
  enablePublicParkFarBonus: false,
  publicOpenSpaceSqm: 150,
  selectedDesignIndex: 0,

  siteContext: initialContext,
  evaluation: initialEvaluation,

  loadGisDatasets: async () => {
    if (get().gisLoaded) return;
    set({ gisError: null });
    try {
      const [zoningRes, roadsRes, stationsRes] = await Promise.all([
        fetch("/data/all_zoning.geojson"),
        fetch("/data/roads.geojson"),
        fetch("/data/transit_stations.geojson"),
      ]);
      if (!zoningRes.ok || !roadsRes.ok || !stationsRes.ok) {
        throw new Error("Failed to load Bangkok GIS datasets");
      }
      const [allZoningGeoJson, roadsGeoJson, stationsGeoJson] = (await Promise.all([
        zoningRes.json(),
        roadsRes.json(),
        stationsRes.json(),
      ])) as [GeoJsonFeatureCollection, GeoJsonFeatureCollection, GeoJsonFeatureCollection];

      const s = get();
      const next = recomputeAll({
        plotPolygonLngLat: s.plotPolygonLngLat,
        buildingType: s.buildingType,
        frontEdgeIndex: s.frontEdgeIndex,
        roadWidthM: s.roadWidthM,
        roadWidthOverridden: s.roadWidthOverridden,
        targetFloorsOverride: s.targetFloorsOverride,
        enablePublicParkFarBonus: s.enablePublicParkFarBonus,
        publicOpenSpaceSqm: s.publicOpenSpaceSqm,
        allZoningGeoJson,
        roadsGeoJson,
        stationsGeoJson,
      });

      set({
        allZoningGeoJson,
        roadsGeoJson,
        stationsGeoJson,
        gisLoaded: true,
        gisError: null,
        ...next,
      });
    } catch (err) {
      set({
        gisError: err instanceof Error ? err.message : "Unknown GIS load error",
      });
    }
  },

  setJourneyStep: (step: JourneyStep) => {
    const s = get();
    if (step === "STEP_2_ROAD_TYPE" && s.journeyStep === "STEP_1_PLOT_2D" &&
        (s.toolMode === "DRAW_PLOT" || getSiteBlockReason(s))) return;
    if (step === "STEP_3_3D_DESIGN" && (s.journeyStep === "STEP_1_PLOT_2D" || getAnalysisBlockReason(s))) return;
    if (step === s.journeyStep) return;
    const camKind: CameraCommand["kind"] = step === "STEP_3_3D_DESIGN" ? "TO_3D" : "TO_2D";
    const nextTool: ToolMode = step === "STEP_2_ROAD_TYPE" ? "PICK_FRONT_EDGE" : "SELECT_EDIT";
    const firstPassing = s.evaluation.designs.findIndex((design) => design.overallPassed);
    const selectedDesignIndex = step === "STEP_3_3D_DESIGN" && firstPassing >= 0 &&
      !s.evaluation.designs[s.selectedDesignIndex]?.overallPassed ? firstPassing : s.selectedDesignIndex;

    set({
      journeyStep: step,
      selectedDesignIndex,
      isPresenting: false,
      showZoningMap: step === "STEP_1_PLOT_2D",
      showBmaRoads: false,
      basemapAlbedo: step === "STEP_3_3D_DESIGN" && s.basemapAlbedo === "WARM_STUDIO" ? "LOW_POLY_RENDER" : s.basemapAlbedo,
      dragControlMode: "PAN",
      spaceInvertDrag: false,
      toolMode: nextTool,
      draftPolygonLngLat: [],
      autoOrbit: false,
      cameraCommand: { kind: camKind, seq: s.cameraCommand.seq + 1 },
    });
  },

  selectPresetSite: (presetId: string, stayInCurrentStep = true) => {
    const preset = PRESET_P3_SITES.find((p) => p.id === presetId);
    if (!preset) return;
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: preset.polygonLngLat,
      buildingType: preset.defaultBuildingType,
      frontEdgeIndex: preset.defaultFrontEdgeIndex,
      roadWidthM: preset.defaultRoadWidthM,
      roadWidthOverridden: true,
      targetFloorsOverride: null,
      enablePublicParkFarBonus: false,
      publicOpenSpaceSqm: 150,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    const targetStep = stayInCurrentStep ? s.journeyStep : "STEP_1_PLOT_2D";
    set({
      activePresetId: preset.id,
      plotPolygonLngLat: preset.polygonLngLat,
      draftPolygonLngLat: [],
      journeyStep: targetStep,
      toolMode: targetStep === "STEP_2_ROAD_TYPE" ? "PICK_FRONT_EDGE" : "SELECT_EDIT",
      buildingType: preset.defaultBuildingType,
      frontEdgeIndex: preset.defaultFrontEdgeIndex,
      roadWidthOverridden: true,
      targetFloorsOverride: null,
      enablePublicParkFarBonus: false,
      publicOpenSpaceSqm: 150,
      selectedDesignIndex: 0,
      drawingError: null,
      autoOrbit: false,
      cameraCommand: { kind: "FIT_PLOT", seq: s.cameraCommand.seq + 1 },
      ...next,
    });
  },

  setPlotPolygon: (ring: LngLat[], preserveOverrides = false) => {
    const plotPolygonLngLat = sanitizePlotPolygonLngLat(ring);
    if (plotPolygonLngLat.length < 3) return;
    const s = get();
    const site = resolveSiteContext(plotPolygonLngLat, s.allZoningGeoJson, s.roadsGeoJson, s.stationsGeoJson);
    const frontEdgeIndex = preserveOverrides
      ? Math.min(s.frontEdgeIndex, plotPolygonLngLat.length - 1)
      : site.autoFrontEdgeIndex;
    const updates = {
      plotPolygonLngLat,
      frontEdgeIndex,
      roadWidthOverridden: preserveOverrides && s.roadWidthOverridden,
      targetFloorsOverride: preserveOverrides ? s.targetFloorsOverride : null,
      enablePublicParkFarBonus: preserveOverrides && s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: preserveOverrides ? s.publicOpenSpaceSqm : 150,
    };
    const next = recomputeAll({ ...s, ...updates });
    set({ activePresetId: null, selectedDesignIndex: 0, ...updates, ...next });
  },

  movePlotVertex: (vertexIndex: number, lngLat: LngLat) => {
    const s = get();
    if (vertexIndex < 0 || vertexIndex >= s.plotPolygonLngLat.length) return;
    const updated = s.plotPolygonLngLat.map((pt, i) => (i === vertexIndex ? lngLat : pt));
    const next = recomputeAll({
      plotPolygonLngLat: updated,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ activePresetId: null, plotPolygonLngLat: updated, ...next });
  },

  insertPlotVertexAfter: (edgeIndex: number, lngLat: LngLat) => {
    const s = get();
    const copy = [...s.plotPolygonLngLat];
    copy.splice(edgeIndex + 1, 0, lngLat);
    const newFront = s.frontEdgeIndex > edgeIndex ? s.frontEdgeIndex + 1 : s.frontEdgeIndex;
    const next = recomputeAll({
      plotPolygonLngLat: copy,
      buildingType: s.buildingType,
      frontEdgeIndex: newFront,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ activePresetId: null, plotPolygonLngLat: copy, frontEdgeIndex: newFront, ...next });
  },

  removePlotVertex: (vertexIndex: number) => {
    const s = get();
    if (s.plotPolygonLngLat.length <= 3) return;
    const copy = s.plotPolygonLngLat.filter((_, idx) => idx !== vertexIndex);
    const newFront = Math.min(s.frontEdgeIndex - Number(vertexIndex < s.frontEdgeIndex), copy.length - 1);
    const next = recomputeAll({
      plotPolygonLngLat: copy,
      buildingType: s.buildingType,
      frontEdgeIndex: newFront,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ activePresetId: null, plotPolygonLngLat: copy, frontEdgeIndex: newFront, ...next });
  },

  setBuildingType: (buildingType: BuildingTypeId) => {
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ buildingType, ...next });
  },

  setFrontEdgeIndex: (edgeIndex: number) => {
    const s = get();
    const count = Math.max(1, s.plotPolygonLngLat.length);
    const safeIdx = ((edgeIndex % count) + count) % count;
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: safeIdx,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: safeIdx === s.frontEdgeIndex && s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({
      frontEdgeIndex: safeIdx,
      roadWidthOverridden: safeIdx === s.frontEdgeIndex && s.roadWidthOverridden,
      toolMode: s.journeyStep === "STEP_2_ROAD_TYPE" ? "PICK_FRONT_EDGE" : "SELECT_EDIT",
      ...next,
    });
  },

  setRoadWidthM: (widthM: number) => {
    if (!Number.isFinite(widthM) || widthM <= 0) return;
    const clamped = Math.max(1, Math.min(100, widthM));
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: clamped,
      roadWidthOverridden: true,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ roadWidthOverridden: true, ...next });
  },

  resetRoadToDetected: () => {
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.siteContext.detectedRoadWidthM,
      roadWidthOverridden: false,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthOverridden: false,
      ...next,
    });
  },

  setTargetFloorsOverride: (floors: number | null) => {
    if (floors !== null && !Number.isFinite(floors)) return;
    const clamped = floors === null ? null : Math.max(2, Math.min(45, Math.round(floors)));
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: clamped,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ targetFloorsOverride: clamped, ...next });
  },

  setEnablePublicParkFarBonus: (enabled: boolean) => {
    const s = get();
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: enabled,
      publicOpenSpaceSqm: s.publicOpenSpaceSqm,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ enablePublicParkFarBonus: enabled, ...next });
  },

  setPublicOpenSpaceSqm: (sqm: number) => {
    if (!Number.isFinite(sqm)) return;
    const s = get();
    const clamped = Math.max(0, Math.min(2000, sqm));
    const next = recomputeAll({
      plotPolygonLngLat: s.plotPolygonLngLat,
      buildingType: s.buildingType,
      frontEdgeIndex: s.frontEdgeIndex,
      roadWidthM: s.roadWidthM,
      roadWidthOverridden: s.roadWidthOverridden,
      targetFloorsOverride: s.targetFloorsOverride,
      enablePublicParkFarBonus: s.enablePublicParkFarBonus,
      publicOpenSpaceSqm: clamped,
      allZoningGeoJson: s.allZoningGeoJson,
      roadsGeoJson: s.roadsGeoJson,
      stationsGeoJson: s.stationsGeoJson,
    });
    set({ publicOpenSpaceSqm: clamped, ...next });
  },

  setSelectedDesignIndex: (index: number) => {
    set((s) => ({
      selectedDesignIndex: Math.max(0, Math.min(s.evaluation.designs.length - 1, index)),
      showAllowedEnvelope: s.showAllowedEnvelope && s.showConcept,
      showConcept: true,
      cameraCommand: { kind: "FIT_PLOT", seq: s.cameraCommand.seq + 1 },
    }));
  },

  startDrawingNewPlot: () => {
    const s = get();
    set({
      journeyStep: "STEP_1_PLOT_2D",
      isPresenting: false,
      toolMode: "DRAW_PLOT",
      draftPolygonLngLat: [],
      drawingError: null,
      dragControlMode: "PAN",
      autoOrbit: false,
      cameraCommand: { kind: "TO_2D", seq: s.cameraCommand.seq + 1 },
    });
  },

  setToolMode: (mode: ToolMode) => {
    set({
      toolMode: mode,
      draftPolygonLngLat: mode === "DRAW_PLOT" ? [] : get().draftPolygonLngLat,
    });
  },

  addDraftPoint: (lngLat: LngLat) => {
    set((s) => ({ draftPolygonLngLat: [...s.draftPolygonLngLat, lngLat], drawingError: null }));
  },

  undoDraftPoint: () => {
    set((s) => ({ draftPolygonLngLat: s.draftPolygonLngLat.slice(0, -1), drawingError: null }));
  },

  finishDraftPolygon: () => {
    const s = get();
    const ring = stripClosingPoint(s.draftPolygonLngLat);
    if (!isSimplePlotRing(ring)) {
      set({ drawingError: "Place at least three distinct corners and keep the plot edges from crossing." });
      return;
    }
    const origin = computeOriginLngLat(ring);
    if (ringAreaSqm(ring.map((point) => lngLatToMeters(point, origin))) < 1) {
      set({ drawingError: "Draw a plot with at least 1 m² of area." });
      return;
    }
    get().setPlotPolygon(ring, false);
    set({
      toolMode: "SELECT_EDIT",
      draftPolygonLngLat: [],
      cameraCommand: { kind: "FIT_PLOT", seq: s.cameraCommand.seq + 1 },
    });
  },

  autoFixDraftPolygon: () => {
    const s = get();
    const fixed = autoFixPlotPolygonLngLat(s.draftPolygonLngLat);
    if (fixed.length < 3 || !isSimplePlotRing(fixed)) {
      set({ drawingError: "Place at least three distinct corners and keep the plot edges from crossing." });
      return;
    }
    const origin = computeOriginLngLat(fixed);
    if (ringAreaSqm(fixed.map((point) => lngLatToMeters(point, origin))) < 1) {
      set({ drawingError: "Draw a plot with at least 1 m² of area." });
      return;
    }
    get().setPlotPolygon(fixed, false);
    set({
      toolMode: "SELECT_EDIT",
      draftPolygonLngLat: [],
      drawingError: null,
      cameraCommand: { kind: "FIT_PLOT", seq: s.cameraCommand.seq + 1 },
    });
  },

  autoFixPlotOutline: () => {
    const s = get();
    const fixed = autoFixPlotPolygonLngLat(s.plotPolygonLngLat);
    if (fixed.length >= 3) {
      get().setPlotPolygon(fixed, true);
    }
  },

  cancelDraftPolygon: () => {
    set({ toolMode: "SELECT_EDIT", draftPolygonLngLat: [], drawingError: null });
  },

  setDragControlMode: (mode: DragControlMode) => {
    set({ dragControlMode: mode, autoOrbit: false });
  },

  setSpaceInvertDrag: (active: boolean) => {
    if (get().spaceInvertDrag !== active) {
      set({ spaceInvertDrag: active, ...(active ? { autoOrbit: false } : {}) });
    }
  },

  setSatelliteZoomLimited: (limited) => {
    if (get().satelliteZoomLimited !== limited) set({ satelliteZoomLimited: limited });
  },

  setBasemapAlbedo: (mode: BasemapAlbedoMode) => {
    set({ basemapAlbedo: mode });
  },

  toggleAutoOrbit: () => {
    set((s) => ({ autoOrbit: !s.autoOrbit }));
  },

  issueCameraCommand: (kind: CameraCommand["kind"]) => {
    set((s) => ({
      autoOrbit: false,
      cameraCommand: { kind, seq: s.cameraCommand.seq + 1 },
    }));
  },

  locateSite: (location) => {
    set((s) => ({ cameraCommand: { kind: "LOCATE", location, seq: s.cameraCommand.seq + 1 } }));
  },

  setPresenting: (presenting) => {
    const state = get();
    const design = state.evaluation.designs[state.selectedDesignIndex];
    if (presenting && (state.journeyStep !== "STEP_3_3D_DESIGN" || getAnalysisBlockReason(state) || !design?.floorCount)) return;
    set({
      isPresenting: presenting,
      toolMode: "SELECT_EDIT",
      autoOrbit: false,
      dragControlMode: "PAN",
      spaceInvertDrag: false,
      cameraCommand: { kind: "TO_3D", seq: state.cameraCommand.seq + 1 },
    });
  },

  setSceneView: (view) => {
    set((state) => ({
      showConcept: view !== "ENVELOPE",
      showAllowedEnvelope: view !== "CONCEPT",
      cameraCommand: { kind: "FIT_PLOT", seq: state.cameraCommand.seq + 1 },
    }));
  },

  toggle3dContext: () => {
    set((s) => ({ show3dContext: !s.show3dContext }));
  },

  setContextRadiusM: (radiusM: number) => {
    const clamped = Math.round(Math.min(650, Math.max(100, radiusM)));
    if (get().contextRadiusM !== clamped) {
      set({ contextRadiusM: clamped, show3dContext: true });
    }
  },

  toggleZoningMap: () => {
    set((s) => ({ showZoningMap: !s.showZoningMap }));
  },

  toggleBmaRoads: () => {
    set((s) => ({ showBmaRoads: !s.showBmaRoads }));
  },
}));
