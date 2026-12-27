import type { Approach } from '@/lib/cifp/parser';
import type { Waypoint } from '@/lib/cifp/parser';
import type { SelectOption } from '@/app/app-client-utils';
import type { SceneData, TraconSceneData } from '@/lib/types';
import type { ChartDebugState } from '@/app/scene/ChartMapSurface';
import type { ObstacleStats } from '@/app/scene/ObstacleOverlay';

export type SurfaceMode = 'terrain' | 'satellite' | 'map' | '3dmap';
export type ChartType = 'vfr' | 'tac' | 'low' | 'high';
export type NexradDeclutterMode = 'all' | 'low' | 'mid' | 'high';
export type NexradPhaseMode = 'thermo' | 'surface';
/** Base surface the ground mosaic is draped on: pinned to field elevation, or
 *  following sampled terrain relief. */
export type NexradSurfaceMosaicDrape = 'flat' | 'terrain';
/** Vertical reduction the ground mosaic applies to each column: the column
 *  maximum (composite reflectivity) or the lowest echo (base reflectivity). */
export type NexradSurfaceMosaicProduct = 'composite' | 'base';
export type CameraControlMode = 'orbit' | 'arcball' | 'map';
/** `scene`: the approach visualization. `tracon`: a radar-scope presentation
 *  of the same airport, airspace, and traffic data. */
export type ViewMode = 'scene' | 'tracon';
/** TRACON scope projection: top-down orthographic scope, or perspective 3D. */
export type TraconDimension = '2d' | '3d';

/** STARS video maps the TRACON scope can show (DCB MAPS buttons). */
export interface ScopeMapVisibility {
  /** GEO: sea-level shoreline. */
  shoreline: boolean;
  runways: boolean;
  /** Approach final segments with FAF ticks. */
  finals: boolean;
  /** Approach fixes (IAF, IF, FAF). */
  fixes: boolean;
  /** VORs and NDBs. */
  navaids: boolean;
  /** STAR routes and their fixes. */
  arrivals: boolean;
  classB: boolean;
  classCD: boolean;
  /** Minimum vectoring altitude sectors. */
  mva: boolean;
  /** Special use airspace. */
  specialUse: boolean;
}

export type ShorelineStatus = 'loading' | 'ready' | 'unavailable';

/** STARS BRITE groups, in percent. */
export interface ScopeBrightness {
  mapA: number;
  mapB: number;
  rings: number;
  compass: number;
  full: number;
  limited: number;
  primary: number;
  history: number;
  weather: number;
  lists: number;
  dcb: number;
}

export interface ScopeCharacterSize {
  blocks: number;
  lists: number;
  position: number;
  dcb: number;
}

/** STARS display-control-bar settings for the TRACON scope (not persisted). */
export interface TraconScopeSettings {
  /** RANGE: NM from the display center to the nearer edge (2D). */
  rangeNm: number;
  /** RR: range ring spacing; 0 hides the rings. */
  ringSpacingNm: number;
  /** Local east/south NM. Null follows the scope center in 2D. */
  ringCenter: readonly [number, number] | null;
  placingRings: boolean;
  brightness: ScopeBrightness;
  characterSize: ScopeCharacterSize;
  /** Index in LEADER_DIRECTIONS and STARS length step (0–7). */
  leaderDirection: number;
  leaderLength: number;
  /** QL ALL expands in-filter associated tracks without changing selections. */
  quickLook: boolean;
  maps: ScopeMapVisibility;
  /** WX1-WX6 selections. */
  wxLevels: readonly boolean[];
  /** HISTORY: dots per target. */
  historyDotCount: number;
  /** PTL LNTH in minutes. */
  ptlMinutes: number;
  /** PTL ALL: draw predicted track lines on every track. */
  ptlAll: boolean;
  /** Altitude filter upper limit (feet); tracks above it have no data block. */
  altitudeFilterHighFeet: number;
}

export interface NexradTimingDebugState {
  pollCycleMs: number | null;
  volumeFetchMs: number | null;
  volumeDecodeMs: number | null;
  volumePrepareMs: number | null;
  echoTopFetchMs: number | null;
  echoTopDecodeMs: number | null;
  echoTopPrepareMs: number | null;
  instanceUploadMs: number | null;
}

export interface NexradDebugState {
  offloadMode: string | null;
  decodeTransport: string | null;
  prepareTransport: string | null;
  workerFailureStage: string | null;
  workerFailureMessage: string | null;
  workerFailureAt: string | null;
  enabled: boolean;
  loading: boolean;
  stale: boolean;
  error: string | null;
  generatedAt: string | null;
  scanTime: string | null;
  lastPollAt: string | null;
  layerCount: number;
  voxelCount: number;
  renderedVoxelCount: number;
  /** Resident bricks in the raymarch volume's brick pool. */
  volumeBrickCount: number;
  /** Logical texels holding an echo in the raymarch volume. */
  volumeFilledTexelCount: number;
  /** Horizontal cell size of the raymarch volume, NM, and the whole
   *  source-footprint multiple it covers (`1` = full resolution). */
  volumeCellSizeNm: number | null;
  volumeCoarsen: number | null;
  phaseMode: string | null;
  phaseDetail: string | null;
  zdrAgeSeconds: number | null;
  rhohvAgeSeconds: number | null;
  zdrTimestamp: string | null;
  rhohvTimestamp: string | null;
  precipFlagTimestamp: string | null;
  freezingLevelTimestamp: string | null;
  phaseCounts: {
    rain: number;
    mixed: number;
    snow: number;
  };
  surfaceMosaicCellCount: number;
  surfaceMosaicMaxDbz: number | null;
  surfaceMosaicDrape: string | null;
  volumeGround: string | null;
  echoTopCellCount: number;
  echoTopMax18Feet: number | null;
  echoTopMax30Feet: number | null;
  echoTopMax50Feet: number | null;
  echoTopMax60Feet: number | null;
  echoTop18Timestamp: string | null;
  echoTop30Timestamp: string | null;
  echoTop50Timestamp: string | null;
  echoTop60Timestamp: string | null;
  timingsMs: NexradTimingDebugState;
}

export interface TrafficTimingDebugState {
  pollCycleMs: number | null;
  fetchMs: number | null;
  parseMs: number | null;
  processMs: number | null;
  recomputeMs: number | null;
  pruneMs: number | null;
  markerUploadMs: number | null;
  workerRoundTripMs: number | null;
  workerProcessingMs: number | null;
}

export interface TrafficDebugState {
  offloadMode: string | null;
  feedTransport: string | null;
  workerTransport: string | null;
  workerErrorReason: string | null;
  enabled: boolean;
  loading: boolean;
  error: string | null;
  lastPollAt: string | null;
  historyBackfillPending: boolean;
  historyBackfillError: string | null;
  trackCount: number;
  renderedTrackCount: number;
  historyPointCount: number;
  radiusNm: number;
  limit: number;
  historyMinutes: number;
  timingsMs: TrafficTimingDebugState;
}

export interface ServiceWorkerCacheDebugState {
  supported: boolean;
  registered: boolean;
  controlling: boolean;
  activeState: string | null;
  scope: string | null;
  dtppCycle: string | null;
}

export interface HeaderControlsProps {
  selectorsCollapsed: boolean;
  onToggleSelectors: () => void;
  effectiveAirportOptions: SelectOption[];
  selectedAirportOption: SelectOption | null;
  airportOptionsLoading: boolean;
  effectiveAirportOptionsLength: number;
  onAirportSelected: (airportId: string) => void;
  approachOptions: SelectOption[];
  selectedApproachOption: SelectOption | null;
  approachOptionsLength: number;
  onApproachSelected: (approachId: string) => void;
  surfaceMode: SurfaceMode;
  onSurfaceModeSelected: (mode: SurfaceMode) => void;
  plateOverlayEnabled: boolean;
  onPlateOverlayToggle: (enabled: boolean) => void;
  hasApproachPlate: boolean;
  chartType: ChartType;
  onChartTypeSelected: (chart: ChartType) => void;
  viewMode: ViewMode;
  onViewModeSelected: (mode: ViewMode) => void;
  traconFacilityId: string;
  onTraconFacilitySelected: (facilityId: string) => void;
  menuPortalTarget?: HTMLElement;
  onControlsHeightChange?: (height: number) => void;
}

export interface SceneCanvasProps {
  simulator: import('../simulator/session').Session | null;
  airport: NonNullable<SceneData['airport']>;
  sceneData: SceneData;
  contextApproach: Approach | null;
  waypoints: Map<string, Waypoint>;
  verticalScale: number;
  terrainRadiusNm: number;
  flattenBathymetry: boolean;
  layers: LayerState;
  hideGroundTraffic: boolean;
  showTrafficCallsigns: boolean;
  hideGroundTrafficCallsigns: boolean;
  showDepartedTrafficTrails: boolean;
  trafficHistoryMinutes: number;
  nexradMinDbz: number;
  nexradOpacity: number;
  nexradDeclutterMode: NexradDeclutterMode;
  nexradPhaseMode: NexradPhaseMode;
  nexradSurfaceMosaicDrape: NexradSurfaceMosaicDrape;
  nexradSurfaceMosaicProduct: NexradSurfaceMosaicProduct;
  nexradCrossSectionHeadingDeg: number;
  nexradCrossSectionRangeNm: number;
  obstacleRadiusNm: number;
  obstacleMinAglFeet: number;
  showObstacleLabels: boolean;
  surfaceMode: SurfaceMode;
  plateOverlayEnabled: boolean;
  chartType: ChartType;
  satelliteRetryNonce: number;
  satelliteRetryCount: number;
  surfaceErrorMessage: string;
  recenterNonce: number;
  cameraControlMode: CameraControlMode;
  viewMode: ViewMode;
  traconDimension: TraconDimension;
  /** The TRACON facility scope; null while loading or outside the TRACON view. */
  traconScene: TraconSceneData | null;
  traconScopeSettings: TraconScopeSettings;
  onPlaceRings: (center: readonly [number, number]) => void;
  onTraconScopeRangeChange: (rangeNm: number) => void;
  onShorelineStatusChange?: (status: ShorelineStatus) => void;
  retinaRendering: boolean;
  missedApproachStartAltitudeFeet?: number;
  minimumsLabel?: string;
  missedApproachClimbRequirement: SceneData['missedApproachClimbRequirement'];
  onSatelliteRuntimeError: (message: string, error?: Error) => void;
  onNexradDebugChange?: (debug: NexradDebugState) => void;
  onTrafficDebugChange?: (debug: TrafficDebugState) => void;
  onChartDebugChange?: (debug: ChartDebugState) => void;
  onObstacleStatsChange?: (stats: ObstacleStats) => void;
}

export interface InfoPanelProps {
  legendCollapsed: boolean;
  onToggleLegend: () => void;
  surfaceLegendClass: 'terrain' | 'plate' | 'satellite' | 'map';
  surfaceLegendLabel: string;
  surfaceMode: SurfaceMode;
  layers: LayerState;
  hasApproachPlate: boolean;
  plateOverlayEnabled: boolean;
  sceneData: SceneData;
  selectedApproachSource?: SelectOption['source'];
  viewMode: ViewMode;
  traconScene: TraconSceneData | null;
}

export interface OptionsPanelProps {
  optionsCollapsed: boolean;
  onToggleOptions: () => void;
  verticalScale: number;
  onVerticalScaleChange: (scale: number) => void;
  terrainRadiusNm: number;
  onTerrainRadiusNmChange: (radiusNm: number) => void;
  flattenBathymetry: boolean;
  onFlattenBathymetryChange: (enabled: boolean) => void;
  cameraControlMode: CameraControlMode;
  onCameraControlModeChange: (mode: CameraControlMode) => void;
  useParsedMissedClimbGradient: boolean;
  hasParsedMissedClimbRequirement: boolean;
  parsedMissedClimbRequirementLabel: string;
  onUseParsedMissedClimbGradientChange: (enabled: boolean) => void;
  layers: LayerState;
  nexradMinDbz: number;
  onNexradMinDbzChange: (dbz: number) => void;
  nexradOpacity: number;
  onNexradOpacityChange: (opacity: number) => void;
  nexradDeclutterMode: NexradDeclutterMode;
  onNexradDeclutterModeChange: (mode: NexradDeclutterMode) => void;
  nexradPhaseMode: NexradPhaseMode;
  onNexradPhaseModeChange: (mode: NexradPhaseMode) => void;
  nexradSurfaceMosaicDrape: NexradSurfaceMosaicDrape;
  onNexradSurfaceMosaicDrapeChange: (mode: NexradSurfaceMosaicDrape) => void;
  nexradSurfaceMosaicProduct: NexradSurfaceMosaicProduct;
  onNexradSurfaceMosaicProductChange: (mode: NexradSurfaceMosaicProduct) => void;
  nexradCrossSectionHeadingDeg: number;
  onNexradCrossSectionHeadingDegChange: (headingDeg: number) => void;
  nexradCrossSectionRangeNm: number;
  onNexradCrossSectionRangeNmChange: (rangeNm: number) => void;
  hideGroundTraffic: boolean;
  onHideGroundTrafficChange: (enabled: boolean) => void;
  showTrafficCallsigns: boolean;
  onShowTrafficCallsignsChange: (enabled: boolean) => void;
  hideGroundTrafficCallsigns: boolean;
  onHideGroundTrafficCallsignsChange: (enabled: boolean) => void;
  showDepartedTrafficTrails: boolean;
  onShowDepartedTrafficTrailsChange: (enabled: boolean) => void;
  trafficHistoryMinutes: number;
  onTrafficHistoryMinutesChange: (minutes: number) => void;
  retinaRendering: boolean;
  onRetinaRenderingChange: (enabled: boolean) => void;
  obstacleRadiusNm: number;
  onObstacleRadiusNmChange: (radiusNm: number) => void;
  obstacleMinAglFeet: number;
  onObstacleMinAglFeetChange: (minAglFeet: number) => void;
  showObstacleLabels: boolean;
  onShowObstacleLabelsChange: (enabled: boolean) => void;
  obstacleStats: ObstacleStats | null;
}

export type LayerId =
  | 'approach'
  | 'airspace'
  | 'obstacles'
  | 'adsb'
  | 'mrms'
  | 'mosaic'
  | 'probsevere'
  | 'echotops'
  | 'slice'
  | 'guides'
  | 'holdareas';

export interface LayerState {
  approach: boolean;
  airspace: boolean;
  obstacles: boolean;
  adsb: boolean;
  mrms: boolean;
  mosaic: boolean;
  probsevere: boolean;
  echotops: boolean;
  slice: boolean;
  guides: boolean;
  holdareas: boolean;
}
