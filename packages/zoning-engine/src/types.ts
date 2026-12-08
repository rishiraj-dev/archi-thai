/**
 * Core domain types for the Bangkok Zone P.3 regulatory and 3D massing engine.
 * All units are SI (meters, square meters, ratios, percentages) unless noted.
 */

export type LngLat = [number, number];
export type Point2D = [number, number];

export interface PolygonWithHoles2D {
  outer: Point2D[];
  holes: Point2D[][];
}

export type BuildingTypeId =
  | "CONDO"
  | "MIXED_USE"
  | "OFFICE"
  | "COMMERCIAL"
  | "HOTEL";

export interface BuildingTypeSpec {
  id: BuildingTypeId;
  labelEn: string;
  labelTh: string;
  shortDesc: string;
  category: "RESIDENTIAL" | "MIXED_USE" | "OFFICE" | "COMMERCIAL" | "HOSPITALITY";
  isProhibitedInP3: boolean;
  exemptFromFarAndOsr: boolean;
  isPublicBuildingEligibleForBonus: boolean;
  bcaOpenSpaceMinPercent: number;
  typicalFloorHeightM: number;
  podiumFloorHeightM: number;
  targetSlabDepthM: number;
  sqmPerUnitOrRoom: number;
  unitLabel: string;
}

export interface ResolvedSiteContext {
  inP3Zone: boolean;
  simpleOutline: boolean;
  crossesZoneBoundary: boolean;
  detectedZoneCodeTh: string;
  subzoneCodeTh: string | null;
  farFromGis: number;
  osrPercentFromGis: number;
  detectedRoadName: string | null;
  detectedRoadWidthM: number;
  detectedRoadWidthKnown: boolean;
  autoFrontEdgeIndex: number;
  nearestStationName: string | null;
  nearestStationDistanceM: number | null;
  nearestStationCoord: LngLat | null;
  within500mTransit: boolean;
}

export interface EvaluationInput {
  plotPolygonLngLat: LngLat[];
  buildingType: BuildingTypeId;
  frontEdgeIndex: number;
  roadWidthM: number;
  /** Optional user floor-count override (e.g. 4 to 45 stories); null uses automatic compliant optimum. */
  targetFloorsOverride?: number | null;
  publicOpenSpaceSqm?: number;
  enablePublicParkFarBonus?: boolean;
  siteContext: ResolvedSiteContext;
}

export interface EnvelopeTier {
  tierId: "LOW_RISE_0_TO_9M" | "MID_RISE_9_TO_23M" | "HIGH_RISE_23M_PLUS";
  label: string;
  elevationMinM: number;
  elevationMaxM: number;
  setbackM: number;
  footprintsMeters: Point2D[][];
  footprintAreaSqm: number;
}

export interface RegulatorySummary {
  originLngLat: LngLat;
  plotPolygonMeters: Point2D[];
  sanitizedPlotLngLat: LngLat[];
  canonicalFrontEdgeIndex: number;
  frontEdgeSegmentMeters: [Point2D, Point2D];
  frontageLengthM: number;
  plotAreaSqm: number;
  baseFar: number;
  bonusFar: number;
  effectiveFar: number;
  maxAllowableGfaSqm: number;
  osrMinPercentOfGfa: number;
  bcaMinOpenSpacePercentOfPlot: number;
  permeableGreenMinPercentOfOsr: number;
  narrowRoadExtraSetbackM: number;
  roadHeightPlaneMultiplier: number;
  maxEnvelopeHeightAtRearM: number;
  maxEnvelopeHeightAtFrontSetbackM: number;
  envelopeTiers: EnvelopeTier[];
  applicableRulesSummary: {
    ruleId: string;
    label: string;
    valueText: string;
    citation: string;
  }[];
}

export interface FloorPlate {
  floorNumber: number;
  usageLabel: "PODIUM" | "TOWER" | "COURTYARD_WING" | "TERRACE_TIER";
  elevationBottomM: number;
  elevationTopM: number;
  floorHeightM: number;
  /** Supports single or multi-building / twin-tower floor footprints on the same level. */
  polygons: PolygonWithHoles2D[];
  areaSqm: number;
  hasGreenTerraceRoof?: boolean;
}

export interface ChecklistItem {
  checkId: string;
  label: string;
  passed: boolean;
  actualText: string;
  requirementText: string;
  citation: string;
}

export interface ConceptDesign {
  designId:
    | "DESIGN_A_PODIUM_TOWER"
    | "DESIGN_B_MIDRISE_COURTYARD"
    | "DESIGN_C_STEPPED_TERRACE";
  name: string;
  shortTabLabel: string;
  subtitle: string;
  strategySummary: string;
  overallPassed: boolean;
  structureCount: number;
  floors: FloorPlate[];
  totalGfaSqm: number;
  achievedFar: number;
  maxBuildingHeightM: number;
  floorCount: number;
  groundFootprintSqm: number;
  openSpaceSqm: number;
  achievedOsrPercentOfGfa: number;
  permeableGreenSqm: number;
  requiredOpenSpaceSqm: number;
  requiredPermeableGreenSqm: number;
  appliedSetbackM: number;
  estimatedUnitsOrRooms: number;
  unitLabel: string;
  greenSpacePolygonsMeters: PolygonWithHoles2D[];
  checklist: ChecklistItem[];
}

export interface EvaluationResult {
  input: EvaluationInput;
  buildingSpec: BuildingTypeSpec;
  regulatory: RegulatorySummary;
  designs: ConceptDesign[];
  computeTimeMs: number;
}

export interface PresetSite {
  id: string;
  name: string;
  neighborhood: string;
  subzoneHint: string;
  description: string;
  defaultBuildingType: BuildingTypeId;
  defaultRoadWidthM: number;
  defaultFrontEdgeIndex: number;
  polygonLngLat: LngLat[];
}
