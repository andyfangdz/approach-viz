'use client';

import type { CSSProperties } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { Approach } from '@/lib/cifp/parser';
import { pickDefaultApproachForAirport } from '@/app/default-selections';
import {
  formatApproachLabel,
  isMobileViewport,
  sceneApproachToRuntimeApproach,
  sceneWaypointsToMap,
  type SelectOption
} from '@/app/app-client-utils';
import { Simulator } from './simulator/Simulator';
import { Session } from './simulator/session';
import { HeaderControls } from '@/app/app-client/HeaderControls';
import { HelpPanel } from '@/app/app-client/HelpPanel';
import { InfoPanel } from '@/app/app-client/InfoPanel';
import { LayersPanel } from '@/app/app-client/LayersPanel';
import { OptionsPanel } from '@/app/app-client/OptionsPanel';
import { DebugPanel } from '@/app/app-client/DebugPanel';
import {
  DEFAULT_VERTICAL_SCALE,
  DEFAULT_TRAFFIC_HISTORY_MINUTES,
  MIN_TRAFFIC_HISTORY_MINUTES,
  MAX_TRAFFIC_HISTORY_MINUTES
} from '@/app/app-client/constants';
import { SceneCanvas } from '@/app/app-client/SceneCanvas';
import { usePersistedOptions } from '@/app/app-client/hooks/use-persisted-options';
import { useSceneSelection } from '@/app/app-client/hooks/use-scene-selection';
import { useServiceWorkerDebug } from '@/app/app-client/hooks/use-service-worker-debug';
import { useSurfaceState } from '@/app/app-client/hooks/use-surface-state';
import { useTraconScene } from '@/app/app-client/hooks/use-tracon-scene';
import { useUrlSync } from '@/app/app-client/hooks/use-url-sync';
import { EdgeCompassRose } from '@/app/app-client/tracon/EdgeCompassRose';
import { StarsDcb, STARS_DCB_HEIGHT_PX } from '@/app/app-client/tracon/StarsDcb';
import { StarsSsa } from '@/app/app-client/tracon/StarsSsa';
import {
  availableWxLevels,
  clampRange,
  defaultScopeSettings
} from '@/app/app-client/tracon/scope-settings';
import {
  clampValue,
  normalizeNexradCrossSectionHeadingDeg,
  normalizeNexradCrossSectionRangeNm,
  normalizeNexradMinDbz,
  normalizeNexradOpacity,
  normalizeObstacleMinAglFeet,
  normalizeObstacleRadiusNm,
  normalizeTerrainRadiusNm,
  NEXRAD_DECLUTTER_MODES
} from '@/app/app-client/option-normalizers';
import type {
  ChartType,
  NexradDebugState,
  ShorelineStatus,
  SurfaceMode,
  TraconScopeSettings,
  TrafficDebugState
} from '@/app/app-client/types';
import { CHART_DEBUG_INITIAL, type ChartDebugState } from '@/app/scene/ChartMapSurface';
import { isPresentFiniteNumber } from '@/lib/parse-like';
import type { ObstacleStats } from '@/app/scene/ObstacleOverlay';
import type { AirportOption, SceneData } from '@/lib/types';
import { DEFAULT_TRACON_FACILITY_ID, findTraconFacilityForAirport } from '@/lib/tracon-facilities';

interface AppClientProps {
  initialAirportOptions: AirportOption[];
  initialSceneData: SceneData;
  initialAirportId: string;
  initialApproachId: string;
  isDefaultRoute?: boolean;
}

const EMPTY_NEXRAD_DEBUG_STATE: NexradDebugState = {
  offloadMode: null,
  decodeTransport: null,
  prepareTransport: null,
  workerFailureStage: null,
  workerFailureMessage: null,
  workerFailureAt: null,
  enabled: false,
  loading: false,
  stale: false,
  error: null,
  generatedAt: null,
  scanTime: null,
  lastPollAt: null,
  layerCount: 0,
  voxelCount: 0,
  renderedVoxelCount: 0,
  volumeBrickCount: 0,
  volumeFilledTexelCount: 0,
  volumeCellSizeNm: null,
  volumeCoarsen: null,
  phaseMode: null,
  phaseDetail: null,
  zdrAgeSeconds: null,
  rhohvAgeSeconds: null,
  zdrTimestamp: null,
  rhohvTimestamp: null,
  precipFlagTimestamp: null,
  freezingLevelTimestamp: null,
  phaseCounts: {
    rain: 0,
    mixed: 0,
    snow: 0
  },
  surfaceMosaicCellCount: 0,
  surfaceMosaicMaxDbz: null,
  surfaceMosaicDrape: null,
  volumeGround: null,
  echoTopCellCount: 0,
  echoTopMax18Feet: null,
  echoTopMax30Feet: null,
  echoTopMax50Feet: null,
  echoTopMax60Feet: null,
  echoTop18Timestamp: null,
  echoTop30Timestamp: null,
  echoTop50Timestamp: null,
  echoTop60Timestamp: null,
  timingsMs: {
    pollCycleMs: null,
    volumeFetchMs: null,
    volumeDecodeMs: null,
    volumePrepareMs: null,
    echoTopFetchMs: null,
    echoTopDecodeMs: null,
    echoTopPrepareMs: null,
    instanceUploadMs: null
  }
};
const EMPTY_TRAFFIC_DEBUG_STATE: TrafficDebugState = {
  offloadMode: null,
  feedTransport: null,
  workerTransport: null,
  workerErrorReason: null,
  enabled: false,
  loading: false,
  error: null,
  lastPollAt: null,
  historyBackfillPending: false,
  historyBackfillError: null,
  trackCount: 0,
  renderedTrackCount: 0,
  historyPointCount: 0,
  radiusNm: 80,
  limit: 250,
  historyMinutes: DEFAULT_TRAFFIC_HISTORY_MINUTES,
  timingsMs: {
    pollCycleMs: null,
    fetchMs: null,
    parseMs: null,
    processMs: null,
    recomputeMs: null,
    pruneMs: null,
    markerUploadMs: null,
    workerRoundTripMs: null,
    workerProcessingMs: null
  }
};
const SURFACE_LEGEND_LABELS = {
  terrain: 'Terrain Wireframe',
  satellite: 'Satellite Surface',
  map: 'FAA Chart Map',
  '3dmap': '3D Chart Map'
} as const satisfies Record<SurfaceMode, string>;

interface MainContentStyle extends CSSProperties {
  '--controls-overlay-offset': string;
  '--stars-dcb-height': string;
}

export function AppClient({
  initialAirportOptions,
  initialSceneData,
  initialAirportId,
  initialApproachId,
  isDefaultRoute = false
}: AppClientProps) {
  const [selectorsCollapsed, setSelectorsCollapsed] = useState(false);
  const [controlsOverlayHeight, setControlsOverlayHeight] = useState(0);
  const [scopeLegendOpen, setScopeLegendOpen] = useState(false);
  const [legendCollapsed, setLegendCollapsed] = useState(false);
  const [optionsCollapsed, setOptionsCollapsed] = useState(true);
  const [layersCollapsed, setLayersCollapsed] = useState(true);
  const [debugCollapsed, setDebugCollapsed] = useState(true);
  const [didInitFromLocation, setDidInitFromLocation] = useState(false);
  const [recenterNonce, setRecenterNonce] = useState(0);
  const [nexradDebug, setNexradDebug] = useState<NexradDebugState>(EMPTY_NEXRAD_DEBUG_STATE);
  const [trafficDebug, setTrafficDebug] = useState<TrafficDebugState>(EMPTY_TRAFFIC_DEBUG_STATE);
  const [chartDebug, setChartDebug] = useState<ChartDebugState>(CHART_DEBUG_INITIAL);
  const [obstacleStats, setObstacleStats] = useState<ObstacleStats | null>(null);
  const [workerAvailable, setWorkerAvailable] = useState(false);

  const options = usePersistedOptions();
  const surface = useSurfaceState();
  const selection = useSceneSelection({
    initialAirportOptions,
    initialSceneData,
    initialAirportId,
    initialApproachId,
    isDefaultRoute
  });
  const { sceneData, selectedAirport, selectedApproach } = selection;
  const isTracon = options.viewMode === 'tracon';
  // An explicit facility choice wins; otherwise follow the selected airport.
  const traconFacilityId =
    options.traconFacilityId ||
    findTraconFacilityForAirport(selectedAirport)?.id ||
    DEFAULT_TRACON_FACILITY_ID;
  const { traconScene, traconError, traconLoading } = useTraconScene(traconFacilityId, isTracon);
  const isTracon2d = isTracon && options.traconDimension === '2d';
  // STARS DCB settings live for the session; a new facility starts from its range.
  const [scopeSettings, setScopeSettings] = useState(() => defaultScopeSettings(60));
  const [scopeSettingsFacility, setScopeSettingsFacility] = useState<string | null>(null);
  if (traconScene && traconScene.facilityId !== scopeSettingsFacility) {
    setScopeSettingsFacility(traconScene.facilityId);
    setScopeSettings((current) => ({
      ...current,
      rangeNm: clampRange(traconScene.rangeNm),
      placingRings: false,
      ringCenter: null
    }));
  }
  const [shorelineStatus, setShorelineStatus] = useState<ShorelineStatus>('loading');
  const patchScopeSettings = (patch: Partial<TraconScopeSettings>) =>
    setScopeSettings((current) => ({ ...current, ...patch }));
  const handlePlaceRings = (center: readonly [number, number]) => {
    setScopeSettings((current) => ({
      ...current,
      ringCenter: center,
      placingRings: false,
      ringSpacingNm: current.ringSpacingNm || 10,
      brightness: current.brightness.rings
        ? current.brightness
        : { ...current.brightness, rings: 15 }
    }));
  };
  const handleScopeRangeChange = (rangeNm: number) =>
    patchScopeSettings({ rangeNm: clampRange(rangeNm) });
  const { serviceWorkerDebug } = useServiceWorkerDebug(sceneData.cycleInfo?.dtppCycle);

  useUrlSync({
    enabled: didInitFromLocation,
    selectedAirport,
    selectedApproach,
    surfaceMode: surface.surfaceMode,
    plateOverlayEnabled: surface.plateOverlayEnabled,
    chartType: surface.chartType,
    layers: options.layers,
    nexradPhaseMode: options.nexradPhaseMode,
    nexradSurfaceMosaicDrape: options.nexradSurfaceMosaicDrape,
    nexradSurfaceMosaicProduct: options.nexradSurfaceMosaicProduct,
    nexradDeclutterMode: options.nexradDeclutterMode,
    trafficHistoryMinutes: options.trafficHistoryMinutes,
    showTrafficCallsigns: options.showTrafficCallsigns,
    viewMode: options.viewMode,
    traconDimension: options.traconDimension,
    traconFacilityId
  });

  // Runs after the hooks' mount effects (declaration order), so URL params
  // have been consumed before URL writeback is enabled.
  useEffect(() => {
    if (globalThis.window === undefined) return;
    setWorkerAvailable(globalThis.Worker !== undefined);
    if (isMobileViewport()) {
      setSelectorsCollapsed(true);
      setLegendCollapsed(true);
    }
    setDidInitFromLocation(true);
  }, []);

  const nexradVolumeEnabled = options.layers.mrms;
  const nexradShowEchoTops = options.layers.echotops;
  const nexradShowSurfaceMosaic = options.layers.mosaic;

  const airport = sceneData.airport;
  const menuPortalTarget = globalThis.document === undefined ? undefined : document.body;
  const currentApproach = sceneApproachToRuntimeApproach(sceneData);
  const contextApproach = useMemo<Approach | null>(() => {
    if (currentApproach) return currentApproach;
    if (!airport) return null;
    return {
      airportId: airport.id,
      procedureId: selectedApproach || 'EXTERNAL',
      type: 'EXTERNAL',
      runway: '',
      transitions: new Map(),
      finalLegs: [],
      missedLegs: []
    };
  }, [currentApproach, airport, selectedApproach]);
  const waypoints = sceneWaypointsToMap(sceneData);

  const effectiveAirportOptions: SelectOption[] = useMemo(() => {
    if (selection.airportOptions.length > 0) {
      return selection.airportOptions.map((option) => ({
        value: option.id,
        label: option.label,
        searchText: `${option.id} ${option.label}`.toLowerCase(),
        source: 'cifp' as const
      }));
    }
    if (!airport) return [];
    return [
      {
        value: airport.id,
        label: `${airport.id} - ${airport.name}`,
        searchText: `${airport.id} ${airport.name}`.toLowerCase(),
        source: 'cifp' as const
      }
    ];
  }, [selection.airportOptions, airport]);

  const approachOptions: SelectOption[] = sceneData.approaches.map((approach) => ({
    value: approach.procedureId,
    label: formatApproachLabel(approach),
    searchText:
      `${approach.procedureId} ${approach.type} ${approach.runway} ${approach.source} ${approach.sourceCycle || ''} ${approach.externalApproachName || ''}`.toLowerCase(),
    source: approach.source,
    sourceCycle: approach.sourceCycle,
    externalApproachName: approach.externalApproachName
  }));

  const selectedAirportOption =
    effectiveAirportOptions.find((option) => option.value === selectedAirport) ?? null;

  const selectedApproachOption = useMemo(
    () => approachOptions.find((option) => option.value === selectedApproach) ?? null,
    [approachOptions, selectedApproach]
  );

  const canSimulate =
    !isTracon &&
    !selection.loading &&
    !selection.errorMessage &&
    selectedApproachOption?.source === 'cifp' &&
    airport?.id === selectedAirport &&
    sceneData.currentApproach?.procedureId === selectedApproach;
  const simulator = useMemo(() => (canSimulate ? new Session() : null), [canSimulate, sceneData]);

  const hasApproachPlate = Boolean(sceneData.approachPlate);
  const activeErrorMessage =
    (isTracon ? traconError : null) || selection.errorMessage || surface.surfaceErrorMessage;
  const scopeWeatherOn = isTracon2d && scopeSettings.wxLevels.some(Boolean);
  const showMrmsLoadingIndicator =
    (isTracon2d
      ? scopeWeatherOn
      : nexradVolumeEnabled || nexradShowEchoTops || nexradShowSurfaceMosaic) &&
    nexradDebug.loading;
  const missedApproachStartAltitudeFeet =
    sceneData.minimumsSummary?.da?.altitude ??
    sceneData.minimumsSummary?.mda?.altitude ??
    undefined;
  const minimumsLabel = sceneData.minimumsSummary?.da
    ? 'DA'
    : sceneData.minimumsSummary?.mda
      ? 'MDA'
      : undefined;
  const hasParsedMissedClimbRequirement = Boolean(sceneData.missedApproachClimbRequirement);
  const parsedMissedClimbRequirementLabel = useMemo(() => {
    const requirement = sceneData.missedApproachClimbRequirement;
    if (!requirement) return '';
    const roundedFeetPerNm = Math.round(requirement.feetPerNm * 10) / 10;
    const feetPerNmText =
      Math.abs(roundedFeetPerNm - Math.round(roundedFeetPerNm)) < 1e-6
        ? `${Math.round(roundedFeetPerNm)}`
        : `${roundedFeetPerNm.toFixed(1)}`;
    const targetText = isPresentFiniteNumber(requirement.targetAltitudeFeet)
      ? ` to ${Math.round(requirement.targetAltitudeFeet)} ft`
      : '';
    return `${feetPerNmText} ft/NM${targetText}`;
  }, [sceneData.missedApproachClimbRequirement]);
  const effectiveMissedApproachClimbRequirement =
    options.useParsedMissedClimbGradient && hasParsedMissedClimbRequirement
      ? sceneData.missedApproachClimbRequirement
      : null;
  const surfaceLegendClass =
    surface.plateOverlayEnabled && hasApproachPlate
      ? 'plate'
      : surface.surfaceMode === 'satellite' || surface.surfaceMode === '3dmap'
        ? 'satellite'
        : surface.surfaceMode;
  const surfaceLegendLabel =
    surface.plateOverlayEnabled && hasApproachPlate
      ? `FAA Plate + ${SURFACE_LEGEND_LABELS[surface.surfaceMode]}`
      : SURFACE_LEGEND_LABELS[surface.surfaceMode];

  const handleChartTypeSelected = (chart: ChartType) => {
    surface.setChartType(chart);
  };
  const handlePlateOverlayToggle = (enabled: boolean) => {
    surface.setPlateOverlayEnabled(enabled);
  };

  const toggleOptions = () => {
    setOptionsCollapsed((prev) => {
      if (prev) setLayersCollapsed(true);
      return !prev;
    });
  };
  const toggleLayers = () => {
    setLayersCollapsed((prev) => {
      if (prev) setOptionsCollapsed(true);
      return !prev;
    });
  };

  const { updateOption } = options;
  useEffect(() => {
    if (globalThis.window === undefined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!nexradVolumeEnabled || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tagName = target.tagName.toLowerCase();
        if (
          tagName === 'input' ||
          tagName === 'textarea' ||
          tagName === 'select' ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (event.key.toLowerCase() !== 'v') return;
      event.preventDefault();
      updateOption('nexradDeclutterMode', (current) => {
        const currentIndex = NEXRAD_DECLUTTER_MODES.indexOf(current);
        const nextIndex = (currentIndex + 1) % NEXRAD_DECLUTTER_MODES.length;
        return NEXRAD_DECLUTTER_MODES[nextIndex];
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nexradVolumeEnabled, updateOption]);

  const mainContentStyle: MainContentStyle = {
    // In the TRACON view the DCB takes the top row; floating controls sit below it.
    '--controls-overlay-offset': `${isTracon ? STARS_DCB_HEIGHT_PX : controlsOverlayHeight}px`,
    '--stars-dcb-height': `${STARS_DCB_HEIGHT_PX}px`
  };

  return (
    <div className={isTracon ? 'app scope-app' : 'app'}>
      <HeaderControls
        selectorsCollapsed={selectorsCollapsed}
        onToggleSelectors={() => setSelectorsCollapsed((current) => !current)}
        effectiveAirportOptions={effectiveAirportOptions}
        selectedAirportOption={selectedAirportOption}
        airportOptionsLoading={selection.airportOptionsLoading}
        effectiveAirportOptionsLength={effectiveAirportOptions.length}
        onAirportSelected={(airportId) => {
          const defaultApproachId = pickDefaultApproachForAirport(airportId) || '';
          selection.setSelectedAirport(airportId);
          selection.setSelectedApproach(defaultApproachId);
          selection.requestSceneData(airportId, defaultApproachId, surface.resetSurfaceErrors);
        }}
        approachOptions={approachOptions}
        selectedApproachOption={selectedApproachOption}
        approachOptionsLength={approachOptions.length}
        onApproachSelected={(approachId) => {
          selection.setSelectedApproach(approachId);
          selection.requestSceneData(selectedAirport, approachId, surface.resetSurfaceErrors);
        }}
        surfaceMode={surface.surfaceMode}
        onSurfaceModeSelected={surface.handleSurfaceModeSelected}
        plateOverlayEnabled={surface.plateOverlayEnabled}
        onPlateOverlayToggle={handlePlateOverlayToggle}
        hasApproachPlate={hasApproachPlate}
        chartType={surface.chartType}
        onChartTypeSelected={handleChartTypeSelected}
        viewMode={options.viewMode}
        onViewModeSelected={(mode) => {
          patchScopeSettings({ placingRings: false });
          options.updateOption('viewMode', mode);
        }}
        traconFacilityId={traconFacilityId}
        onTraconFacilitySelected={(facilityId) =>
          options.updateOption('traconFacilityId', facilityId)
        }
        menuPortalTarget={menuPortalTarget}
        onControlsHeightChange={setControlsOverlayHeight}
      />

      <main className="main-content" style={mainContentStyle}>
        {(selection.loading || selection.isPending) && !isTracon && (
          <div className="loading">Loading approach data...</div>
        )}
        {traconLoading && <div className="loading">Loading {traconFacilityId}...</div>}

        <div
          className={
            isTracon
              ? `scope-viewport${scopeSettings.placingRings ? ' placing' : ''}`
              : 'scene-viewport'
          }
        >
          {!airport ? (
            <div className="loading">No airport data available</div>
          ) : (
            <SceneCanvas
              simulator={simulator}
              airport={airport}
              sceneData={sceneData}
              contextApproach={contextApproach}
              waypoints={waypoints}
              verticalScale={options.verticalScale}
              terrainRadiusNm={options.terrainRadiusNm}
              flattenBathymetry={options.flattenBathymetry}
              layers={options.layers}
              hideGroundTraffic={options.hideGroundTraffic}
              showTrafficCallsigns={options.showTrafficCallsigns}
              hideGroundTrafficCallsigns={options.hideGroundTrafficCallsigns}
              showDepartedTrafficTrails={options.showDepartedTrafficTrails}
              trafficHistoryMinutes={options.trafficHistoryMinutes}
              nexradMinDbz={options.nexradMinDbz}
              nexradOpacity={options.nexradOpacity}
              nexradDeclutterMode={options.nexradDeclutterMode}
              nexradPhaseMode={options.nexradPhaseMode}
              nexradSurfaceMosaicDrape={options.nexradSurfaceMosaicDrape}
              nexradSurfaceMosaicProduct={options.nexradSurfaceMosaicProduct}
              nexradCrossSectionHeadingDeg={options.nexradCrossSectionHeadingDeg}
              nexradCrossSectionRangeNm={options.nexradCrossSectionRangeNm}
              obstacleRadiusNm={options.obstacleRadiusNm}
              obstacleMinAglFeet={options.obstacleMinAglFeet}
              showObstacleLabels={options.showObstacleLabels}
              surfaceMode={surface.surfaceMode}
              plateOverlayEnabled={surface.plateOverlayEnabled}
              chartType={surface.chartType}
              satelliteRetryNonce={surface.satelliteRetryNonce}
              satelliteRetryCount={surface.satelliteRetryCount}
              surfaceErrorMessage={surface.surfaceErrorMessage}
              recenterNonce={recenterNonce}
              cameraControlMode={options.cameraControlMode}
              viewMode={options.viewMode}
              traconDimension={options.traconDimension}
              traconScene={traconScene}
              traconScopeSettings={scopeSettings}
              onPlaceRings={handlePlaceRings}
              onTraconScopeRangeChange={handleScopeRangeChange}
              onShorelineStatusChange={setShorelineStatus}
              retinaRendering={options.retinaRendering}
              missedApproachStartAltitudeFeet={missedApproachStartAltitudeFeet}
              minimumsLabel={minimumsLabel}
              missedApproachClimbRequirement={effectiveMissedApproachClimbRequirement}
              onSatelliteRuntimeError={surface.handleSatelliteRuntimeError}
              onNexradDebugChange={setNexradDebug}
              onTrafficDebugChange={setTrafficDebug}
              onChartDebugChange={setChartDebug}
              onObstacleStatsChange={setObstacleStats}
            />
          )}

          {isTracon2d && scopeSettings.brightness.compass > 0 && (
            <EdgeCompassRose brightness={scopeSettings.brightness.compass} />
          )}
        </div>

        {!isTracon && (
          <div
            className={`faa-disclaimer ${selectedApproachOption?.source === 'historical' ? 'historical' : ''}`}
            role="note"
          >
            {selectedApproachOption?.source === 'historical'
              ? `Historical/decommissioned training procedure${selectedApproachOption.sourceCycle ? ` — FAA cycle ${selectedApproachOption.sourceCycle}` : ''} — Do not use for navigation`
              : 'Not official FAA data — Do not use for navigation'}
          </div>
        )}

        {showMrmsLoadingIndicator && !isTracon2d && (
          <div className="mrms-loading-indicator" role="status" aria-live="polite">
            <span className="mrms-loading-spinner" aria-hidden="true" />
            <span>Loading MRMS...</span>
          </div>
        )}

        {isTracon && (
          <StarsDcb
            settings={scopeSettings}
            onSettingsChange={patchScopeSettings}
            dimension={options.traconDimension}
            onDimensionChange={(dimension) => {
              patchScopeSettings({ placingRings: false });
              options.updateOption('traconDimension', dimension);
            }}
            shorelineStatus={shorelineStatus}
            wxAvailableLevels={availableWxLevels(nexradDebug.surfaceMosaicMaxDbz)}
            airspaceLayerVisible={options.layers.airspace}
          />
        )}
        {isTracon && (
          <StarsSsa
            facilityId={traconFacilityId}
            wxLoading={showMrmsLoadingIndicator}
            wxError={nexradDebug.error}
            wxStale={nexradDebug.stale}
            trafficPending={options.layers.adsb && !trafficDebug.lastPollAt}
            settings={scopeSettings}
            wxAvailableLevels={availableWxLevels(nexradDebug.surfaceMosaicMaxDbz)}
            showWeather={isTracon2d}
            trackCount={options.layers.adsb ? trafficDebug.renderedTrackCount : null}
            trafficError={options.layers.adsb ? trafficDebug.error : null}
          />
        )}

        <button
          type="button"
          className="recenter-fab"
          onClick={() => {
            setRecenterNonce((current) => current + 1);
            if (traconScene) handleScopeRangeChange(traconScene.rangeNm);
          }}
          title="Recenter view"
          aria-label="Recenter view"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 4v3M12 17v3M4 12h3M17 12h3"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.7" />
          </svg>
        </button>

        <DebugPanel
          debugCollapsed={debugCollapsed}
          onToggleDebug={() => setDebugCollapsed((current) => !current)}
          airportId={selectedAirport}
          approachId={selectedApproach}
          surfaceMode={surface.surfaceMode}
          workerAvailable={workerAvailable}
          serviceWorkerDebug={serviceWorkerDebug}
          nexradDebug={nexradDebug}
          trafficDebug={trafficDebug}
          chartDebug={chartDebug}
          cycleInfo={sceneData.cycleInfo}
          currentApproach={sceneData.currentApproach}
        />

        {simulator && airport && sceneData.currentApproach && (
          <Simulator
            key={`${airport.id}:${selectedApproach}`}
            session={simulator}
            onOpen={() => {
              if (isMobileViewport()) setSelectorsCollapsed(true);
            }}
            airport={airport}
            approach={sceneData.currentApproach}
            waypoints={sceneData.waypoints}
          />
        )}

        <InfoPanel
          legendCollapsed={isTracon ? !scopeLegendOpen : legendCollapsed}
          onToggleLegend={() =>
            isTracon
              ? setScopeLegendOpen((open) => !open)
              : setLegendCollapsed((current) => !current)
          }
          surfaceLegendClass={surfaceLegendClass}
          surfaceLegendLabel={surfaceLegendLabel}
          surfaceMode={surface.surfaceMode}
          layers={options.layers}
          hasApproachPlate={hasApproachPlate}
          plateOverlayEnabled={surface.plateOverlayEnabled}
          sceneData={sceneData}
          selectedApproachSource={selectedApproachOption?.source}
          viewMode={options.viewMode}
          traconScene={traconScene}
        />

        <LayersPanel
          scope={isTracon ? options.traconDimension : undefined}
          layersCollapsed={layersCollapsed}
          onToggleLayers={toggleLayers}
          layers={options.layers}
          onLayerChange={options.setLayerEnabled}
        />

        <OptionsPanel
          optionsCollapsed={optionsCollapsed}
          onToggleOptions={toggleOptions}
          verticalScale={options.verticalScale}
          onVerticalScaleChange={(scale) =>
            options.updateOption('verticalScale', clampValue(scale, 1, 15, DEFAULT_VERTICAL_SCALE))
          }
          terrainRadiusNm={options.terrainRadiusNm}
          onTerrainRadiusNmChange={(radiusNm) =>
            options.updateOption('terrainRadiusNm', normalizeTerrainRadiusNm(radiusNm))
          }
          flattenBathymetry={options.flattenBathymetry}
          onFlattenBathymetryChange={(value) => options.updateOption('flattenBathymetry', value)}
          cameraControlMode={options.cameraControlMode}
          onCameraControlModeChange={(value) => options.updateOption('cameraControlMode', value)}
          useParsedMissedClimbGradient={options.useParsedMissedClimbGradient}
          hasParsedMissedClimbRequirement={hasParsedMissedClimbRequirement}
          parsedMissedClimbRequirementLabel={parsedMissedClimbRequirementLabel}
          onUseParsedMissedClimbGradientChange={(value) =>
            options.updateOption('useParsedMissedClimbGradient', value)
          }
          layers={options.layers}
          nexradMinDbz={options.nexradMinDbz}
          onNexradMinDbzChange={(dbz) =>
            options.updateOption('nexradMinDbz', normalizeNexradMinDbz(dbz))
          }
          nexradOpacity={options.nexradOpacity}
          onNexradOpacityChange={(opacity) =>
            options.updateOption('nexradOpacity', normalizeNexradOpacity(opacity))
          }
          nexradDeclutterMode={options.nexradDeclutterMode}
          onNexradDeclutterModeChange={(value) =>
            options.updateOption('nexradDeclutterMode', value)
          }
          nexradPhaseMode={options.nexradPhaseMode}
          onNexradPhaseModeChange={(value) => options.updateOption('nexradPhaseMode', value)}
          nexradSurfaceMosaicDrape={options.nexradSurfaceMosaicDrape}
          onNexradSurfaceMosaicDrapeChange={(value) =>
            options.updateOption('nexradSurfaceMosaicDrape', value)
          }
          nexradSurfaceMosaicProduct={options.nexradSurfaceMosaicProduct}
          onNexradSurfaceMosaicProductChange={(value) =>
            options.updateOption('nexradSurfaceMosaicProduct', value)
          }
          nexradCrossSectionHeadingDeg={options.nexradCrossSectionHeadingDeg}
          onNexradCrossSectionHeadingDegChange={(headingDeg) =>
            options.updateOption(
              'nexradCrossSectionHeadingDeg',
              normalizeNexradCrossSectionHeadingDeg(headingDeg)
            )
          }
          nexradCrossSectionRangeNm={options.nexradCrossSectionRangeNm}
          onNexradCrossSectionRangeNmChange={(rangeNm) =>
            options.updateOption(
              'nexradCrossSectionRangeNm',
              normalizeNexradCrossSectionRangeNm(rangeNm)
            )
          }
          hideGroundTraffic={options.hideGroundTraffic}
          onHideGroundTrafficChange={(value) => options.updateOption('hideGroundTraffic', value)}
          showTrafficCallsigns={options.showTrafficCallsigns}
          onShowTrafficCallsignsChange={(value) =>
            options.updateOption('showTrafficCallsigns', value)
          }
          hideGroundTrafficCallsigns={options.hideGroundTrafficCallsigns}
          onHideGroundTrafficCallsignsChange={(value) =>
            options.updateOption('hideGroundTrafficCallsigns', value)
          }
          showDepartedTrafficTrails={options.showDepartedTrafficTrails}
          onShowDepartedTrafficTrailsChange={(value) =>
            options.updateOption('showDepartedTrafficTrails', value)
          }
          trafficHistoryMinutes={options.trafficHistoryMinutes}
          onTrafficHistoryMinutesChange={(minutes) =>
            options.updateOption(
              'trafficHistoryMinutes',
              clampValue(
                Math.round(minutes),
                MIN_TRAFFIC_HISTORY_MINUTES,
                MAX_TRAFFIC_HISTORY_MINUTES,
                DEFAULT_TRAFFIC_HISTORY_MINUTES
              )
            )
          }
          retinaRendering={options.retinaRendering}
          onRetinaRenderingChange={(value) => options.updateOption('retinaRendering', value)}
          obstacleRadiusNm={options.obstacleRadiusNm}
          onObstacleRadiusNmChange={(radiusNm) =>
            options.updateOption('obstacleRadiusNm', normalizeObstacleRadiusNm(radiusNm))
          }
          obstacleMinAglFeet={options.obstacleMinAglFeet}
          onObstacleMinAglFeetChange={(minAglFeet) =>
            options.updateOption('obstacleMinAglFeet', normalizeObstacleMinAglFeet(minAglFeet))
          }
          showObstacleLabels={options.showObstacleLabels}
          onShowObstacleLabelsChange={(value) => options.updateOption('showObstacleLabels', value)}
          obstacleStats={obstacleStats}
        />

        <HelpPanel errorMessage={activeErrorMessage} />
      </main>
    </div>
  );
}
