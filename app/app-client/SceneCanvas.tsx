import type { AirspaceFeature } from '@/lib/types';
import { Suspense, memo, useEffect, useMemo, useRef, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ArcballControls, Html, MapControls, OrbitControls } from '@react-three/drei';
import type {
  ArcballControls as ArcballControlsImpl,
  MapControls as MapControlsImpl,
  OrbitControls as OrbitControlsImpl
} from 'three-stdlib';
import { AirportMarker } from '@/app/scene/approach-path/AirportMarker';
import { COLORS } from '@/app/scene/approach-path/constants';
import { AirspaceVolumes } from '@/app/scene/AirspaceVolumes';
import { Aircraft } from '../simulator/Aircraft';
import { ApproachPath } from '@/app/scene/ApproachPath';
import { ApproachPlateSurface } from '@/app/scene/ApproachPlateSurface';
import { ChartMapSurface } from '@/app/scene/ChartMapSurface';
import { SatelliteSurface } from '@/app/scene/SatelliteSurface';
import { SceneErrorBoundary } from '@/app/scene/SceneErrorBoundary';
import { AsyncShaderCompiler } from '@/app/scene/shared/async-shader-compiler';
import { SceneEnvironment } from '@/app/scene/environment/SceneEnvironment';
import { TerrainWireframe } from '@/app/scene/TerrainWireframe';
import { LiveTrafficOverlay, type SceneAirport } from '@/app/scene/LiveTrafficOverlay';
import { NexradVolumeOverlay } from '@/app/scene/NexradVolumeOverlay';
import { ObstacleOverlay } from '@/app/scene/ObstacleOverlay';
import { ProbSevereOverlay } from '@/app/scene/ProbSevereOverlay';
import { altToY } from '@/app/scene/approach-path/coordinates';
import { SCOPE_COLORS, scopeGray } from '@/app/scene/tracon/scope-colors';
import { scopeAirspaceSectors } from '@/app/scene/tracon/scope-geometry';
import { TraconScope } from '@/app/scene/tracon/TraconScope';
import { TraconPerspectiveFraming, TraconScopeCamera } from '@/app/scene/tracon/TraconScopeCamera';
import {
  CAMERA_POSITION,
  DIRECTIONAL_LIGHT_POSITION,
  ORBIT_TARGET,
  SATELLITE_MAX_RETRIES
} from './constants';
import type { SceneCanvasProps } from './types';

interface RecenterControlsApi {
  target: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void };
  update: () => void;
  setTarget?: (x: number, y: number, z: number) => void;
  reset?: () => void;
  saveState?: () => void;
}

interface PointerPosition {
  x: number;
  y: number;
}

interface ThreePointerControls extends RecenterControlsApi {
  _pointers?: number[];
  _pointerPositions?: { [pointerId: number]: PointerPosition };
  state?: number;
  _touchStart?: PointerPosition[];
  _touchCurrent?: PointerPosition[];
  _input?: number;
  disconnect?: () => void;
  connect?: (el: HTMLElement) => void;
}

function asThreePointerControls(controls: RecenterControlsApi | null): ThreePointerControls | null {
  if (controls === null) return null;
  // SAFETY: drei OrbitControls/MapControls/ArcballControls keep pointer-tracking fields on this same object.
  return controls as ThreePointerControls;
}

/** The traffic query's radius ceiling. */
const TRACON_TRAFFIC_MAX_RADIUS_NM = 220;
/** A facility-wide scope holds far more aircraft than one airport's area. */
const TRACON_TRAFFIC_LIMIT = 600;
/**
 * Video map and range ring coverage, as a multiple of the facility range:
 * the display reaches past the range toward its corners and when panned.
 */
const TRACON_MAP_RANGE_FACTOR = 2;
const TRACON_MAX_MAP_RADIUS_NM = 240;
const NO_AIRSPACE: AirspaceFeature[] = [];
const MIN_CAMERA_DISTANCE = 0.35;
const MAX_CAMERA_DISTANCE = 250;
const ORBIT_MIN_POLAR_ANGLE = 0.01;
const ORBIT_MAX_POLAR_ANGLE = Math.PI - 0.01;
const MAP_MIN_POLAR_ANGLE = 0.01;
const MAP_MAX_POLAR_ANGLE = Math.PI / 2 - 0.01;
const CANVAS_DPR_RANGE: [number, number] = [1.0, 2];
const ADAPTIVE_DPR_MIN = 1.0;
const ADAPTIVE_DPR_MAX = 1.5;
const RETINA_DPR = 2;
const ADAPTIVE_DPR_STEP = 0.1;
const ADAPTIVE_DPR_HIGH_FRAME_MS = 22;
const ADAPTIVE_DPR_LOW_FRAME_MS = 15;
const ADAPTIVE_DPR_ADJUST_INTERVAL_MS = 1200;
/**
 * The canvas renders on demand, so the gap before a frame is idle time
 * unless frames are arriving back to back (camera motion, fades). Longer
 * gaps are not frame times and are left out of the average.
 */
const ADAPTIVE_DPR_MAX_SAMPLE_GAP_MS = 250;

function hasFiniteComponents(values: number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Recovers from "stuck pointer" states on mobile multi-touch.
 *
 * Three.js OrbitControls/MapControls call setPointerCapture only for the
 * *first* pointer. When two fingers touch the canvas (pinch/rotate), the
 * second pointer is tracked internally but not captured. If the second
 * finger's pointerup is missed (common on mobile when a finger drifts off
 * the canvas, the browser fires pointercancel, or the OS steals a gesture),
 * the controls keep stale entries in their _pointers array and never release
 * capture — so document-level pointermove/pointerup listeners stay attached
 * and the canvas swallows all subsequent input including taps on FAB buttons.
 *
 * This guard listens on the actual canvas DOM element for lostpointercapture
 * (fired when capture is revoked by the browser) and for pointerdown events
 * that arrive while the controls still think old pointers are active. In
 * both cases it force-clears the controls' internal pointer tracking and
 * resets state to NONE so the next gesture starts clean.
 */
function PointerRecoveryGuard({
  controlsRef
}: {
  controlsRef: RefObject<RecenterControlsApi | null>;
}) {
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const canvas = gl.domElement;

    // Force-clear stale pointer tracking on the underlying three.js controls.
    function resetControlPointers() {
      const controls = asThreePointerControls(controlsRef.current);
      if (!controls) return;

      // OrbitControls / MapControls
      if (controls._pointers && controls._pointers.length > 0) {
        controls._pointers.length = 0;
        if (controls._pointerPositions) {
          for (const key of Object.keys(controls._pointerPositions)) {
            delete controls._pointerPositions[Number(key)];
          }
        }
        controls.state = -1; // _STATE.NONE = -1 in three.js OrbitControls
      }

      // ArcballControls uses Symbol-typed INPUT enum — clearing touch arrays
      // and removing window listeners is sufficient to reset its state.
      if (controls._touchStart) controls._touchStart.length = 0;
      if (controls._touchCurrent) controls._touchCurrent.length = 0;
    }

    // When the browser revokes pointer capture (e.g. finger leaves screen
    // bounds, tab switch, OS gesture override), clear stale state.
    // OrbitControls attaches pointermove/pointerup to ownerDocument while
    // a gesture is active, and only removes them in onPointerUp case 0.
    // We force a disconnect+reconnect to guarantee those listeners are
    // cleaned up, then clear the internal pointer tracking.
    function onLostPointerCapture() {
      const controls = asThreePointerControls(controlsRef.current);
      if (controls?._pointers && controls._pointers.length > 0) {
        // disconnect() removes all listeners including stale document ones,
        // then connect() re-attaches the base pointerdown/wheel/etc listeners.
        if (controls.disconnect && controls.connect) {
          controls.disconnect();
          controls.connect(canvas);
        }
        resetControlPointers();
      }
    }

    // On a new pointerdown, if the controls still have stale tracked pointers
    // from a previous gesture, reset before the new gesture begins.
    function onPointerDown() {
      const controls = asThreePointerControls(controlsRef.current);
      if (controls?._pointers && controls._pointers.length > 0) {
        // Controls think fingers are still down — but we're getting a fresh
        // pointerdown from the browser, meaning the previous gesture is over.
        // Check: are any of the tracked pointers actually still active?
        // We can't query that directly, so we just reset if the tracked count
        // seems stale (>= 2 is always suspect on a fresh pointerdown).
        if (controls._pointers.length >= 2) {
          resetControlPointers();
        }
      }
    }

    canvas.addEventListener('lostpointercapture', onLostPointerCapture);
    canvas.addEventListener('pointerdown', onPointerDown, { capture: true });

    return () => {
      canvas.removeEventListener('lostpointercapture', onLostPointerCapture);
      canvas.removeEventListener('pointerdown', onPointerDown, { capture: true });
    };
  }, [gl, controlsRef]);

  return null;
}

function CameraStabilityGuard({
  controlsRef
}: {
  controlsRef: RefObject<RecenterControlsApi | null>;
}) {
  const { camera } = useThree();
  const fallbackDirectionRef = useRef<[number, number, number]>([1, 0.35, 1]);

  useFrame(() => {
    const controls = controlsRef.current;
    if (!controls) return;

    const target = controls.target;
    const position = camera.position;
    if (!hasFiniteComponents([position.x, position.y, position.z, target.x, target.y, target.z])) {
      camera.position.set(...CAMERA_POSITION);
      camera.up.set(0, 1, 0);
      controls.setTarget?.(...ORBIT_TARGET);
      if (!controls.setTarget) {
        controls.target.set(...ORBIT_TARGET);
      }
      controls.update();
      return;
    }

    const dx = position.x - target.x;
    const dy = position.y - target.y;
    const dz = position.z - target.z;
    let distanceSq = dx * dx + dy * dy + dz * dz;
    if (distanceSq < MIN_CAMERA_DISTANCE * MIN_CAMERA_DISTANCE) {
      let dirX = dx;
      let dirY = dy;
      let dirZ = dz;
      let dirLenSq = distanceSq;
      if (dirLenSq < 1e-9) {
        [dirX, dirY, dirZ] = fallbackDirectionRef.current;
        dirLenSq = dirX * dirX + dirY * dirY + dirZ * dirZ;
      }
      const invLen = 1 / Math.sqrt(dirLenSq);
      position.set(
        target.x + dirX * invLen * MIN_CAMERA_DISTANCE,
        target.y + dirY * invLen * MIN_CAMERA_DISTANCE,
        target.z + dirZ * invLen * MIN_CAMERA_DISTANCE
      );
      controls.update();
      distanceSq = MIN_CAMERA_DISTANCE * MIN_CAMERA_DISTANCE;
    }

    if (distanceSq >= 1e-9) {
      fallbackDirectionRef.current = [dx, dy, dz];
    }

    const up = camera.up;
    if (!hasFiniteComponents([up.x, up.y, up.z]) || up.lengthSq() < 1e-9) {
      up.set(0, 1, 0);
      controls.update();
    }
  });

  return null;
}

function LoadingFallback() {
  return (
    <Html center>
      <div className="loading-3d">Loading 3D scene...</div>
    </Html>
  );
}

function RecenterCamera({
  recenterNonce,
  controlsRef
}: {
  recenterNonce: number;
  controlsRef: RefObject<RecenterControlsApi | null>;
}) {
  const { camera, invalidate } = useThree();

  useEffect(() => {
    if (recenterNonce <= 0) return;
    camera.position.set(...CAMERA_POSITION);
    camera.up.set(0, 1, 0);
    camera.lookAt(...ORBIT_TARGET);
    const controls = controlsRef.current;
    if (controls) {
      controls.reset?.();
      if (controls.setTarget) {
        controls.setTarget(...ORBIT_TARGET);
      } else {
        controls.target.set(...ORBIT_TARGET);
      }
      controls.update();
      controls.saveState?.();
    }
    invalidate();
  }, [camera, controlsRef, recenterNonce, invalidate]);

  return null;
}

function AdaptiveDprController({ retinaRendering }: { retinaRendering: boolean }) {
  const setDpr = useThree((state) => state.setDpr);
  const currentDprRef = useRef(ADAPTIVE_DPR_MAX);
  const frameMsEmaRef = useRef(16);
  const lastAdjustAtRef = useRef(0);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (retinaRendering) {
      currentDprRef.current = RETINA_DPR;
      setDpr(RETINA_DPR);
      initializedRef.current = true;
      return;
    }
    const devicePixelRatio = globalThis.window !== undefined ? window.devicePixelRatio || 1 : 1;
    const initialDpr = clamp(devicePixelRatio, ADAPTIVE_DPR_MIN, ADAPTIVE_DPR_MAX);
    currentDprRef.current = initialDpr;
    setDpr(initialDpr);
    initializedRef.current = true;
  }, [setDpr, retinaRendering]);

  useFrame((_, deltaSeconds) => {
    if (!initializedRef.current || retinaRendering) return;
    if (globalThis.document !== undefined && document.visibilityState !== 'visible') return;

    const frameMs = Math.max(1, deltaSeconds * 1000);
    if (frameMs > ADAPTIVE_DPR_MAX_SAMPLE_GAP_MS) return;
    frameMsEmaRef.current = frameMsEmaRef.current * 0.9 + frameMs * 0.1;
    const now = performance.now();
    if (now - lastAdjustAtRef.current < ADAPTIVE_DPR_ADJUST_INTERVAL_MS) {
      return;
    }

    let nextDpr = currentDprRef.current;
    if (frameMsEmaRef.current > ADAPTIVE_DPR_HIGH_FRAME_MS) {
      nextDpr = clamp(
        currentDprRef.current - ADAPTIVE_DPR_STEP,
        ADAPTIVE_DPR_MIN,
        ADAPTIVE_DPR_MAX
      );
    } else if (frameMsEmaRef.current < ADAPTIVE_DPR_LOW_FRAME_MS) {
      nextDpr = clamp(
        currentDprRef.current + ADAPTIVE_DPR_STEP,
        ADAPTIVE_DPR_MIN,
        ADAPTIVE_DPR_MAX
      );
    }

    if (Math.abs(nextDpr - currentDprRef.current) >= 0.01) {
      currentDprRef.current = Number(nextDpr.toFixed(2));
      setDpr(currentDprRef.current);
    }
    lastAdjustAtRef.current = now;
  });

  return null;
}

export const SceneCanvas = memo(function SceneCanvas({
  simulator,
  airport,
  sceneData,
  contextApproach,
  waypoints,
  verticalScale,
  terrainRadiusNm,
  flattenBathymetry,
  layers,
  hideGroundTraffic,
  showTrafficCallsigns,
  hideGroundTrafficCallsigns,
  showDepartedTrafficTrails,
  trafficHistoryMinutes,
  nexradMinDbz,
  nexradOpacity,
  nexradDeclutterMode,
  nexradPhaseMode,
  nexradSurfaceMosaicDrape,
  nexradSurfaceMosaicProduct,
  nexradCrossSectionHeadingDeg,
  nexradCrossSectionRangeNm,
  obstacleRadiusNm,
  obstacleMinAglFeet,
  showObstacleLabels,
  surfaceMode,
  plateOverlayEnabled,
  chartType,
  satelliteRetryNonce,
  satelliteRetryCount,
  surfaceErrorMessage,
  recenterNonce,
  cameraControlMode,
  viewMode,
  traconDimension,
  traconScene,
  traconScopeSettings,
  onTraconScopeRangeChange,
  onPlaceRings,
  onShorelineStatusChange,
  retinaRendering,
  missedApproachStartAltitudeFeet,
  minimumsLabel,
  missedApproachClimbRequirement,
  onSatelliteRuntimeError,
  onNexradDebugChange,
  onTrafficDebugChange,
  onChartDebugChange,
  onObstacleStatsChange
}: SceneCanvasProps) {
  const approachVisible = layers.approach;
  const airspaceVisible = layers.airspace;
  const obstaclesVisible = layers.obstacles;
  const liveTrafficEnabled = layers.adsb;
  const nexradVolumeEnabled = layers.mrms;
  const probSevereEnabled = layers.probsevere;
  const nexradShowEchoTops = layers.echotops;
  const nexradShowSurfaceMosaic = layers.mosaic;
  const nexradShowAltitudeGuides = layers.guides;
  const nexradCrossSectionEnabled = layers.slice;
  const controlsRef = useRef<RecenterControlsApi | null>(null);
  const handleOrbitControlsRef = (controls: OrbitControlsImpl | null) => {
    controlsRef.current = controls;
  };
  const handleMapControlsRef = (controls: MapControlsImpl | null) => {
    controlsRef.current = controls;
  };
  const handleArcballControlsRef = (controls: ArcballControlsImpl | null) => {
    controlsRef.current = controls;
  };
  // The TRACON view is centered on the facility rather than the selected
  // airport, and replaces the ground surface with its scope backdrop.
  const isTracon = viewMode === 'tracon';
  const isTracon2d = isTracon && traconDimension === '2d';
  const tracon = isTracon ? traconScene : null;
  const traconPrimary = tracon?.airports[0]?.airport ?? null;
  // Facility-framed layers wait for the facility; airport-framed ones are hidden.
  const frameReady = !isTracon || traconPrimary !== null;
  const frameLat = tracon?.centerLat ?? airport.lat;
  const frameLon = tracon?.centerLon ?? airport.lon;
  const floorElevationFeet = traconPrimary?.elevation ?? airport.elevation;
  const traconMapRadiusNm = Math.min(
    TRACON_MAX_MAP_RADIUS_NM,
    (tracon?.rangeNm ?? terrainRadiusNm) * TRACON_MAP_RANGE_FACTOR
  );
  const traconRingMaxRadiusNm = traconMapRadiusNm;
  const traconFloorY = altToY(floorElevationFeet, verticalScale);
  const scopeWeather = useMemo(
    () => ({
      levels: traconScopeSettings.wxLevels,
      floorY: traconFloorY,
      brightness: traconScopeSettings.brightness.weather
    }),
    [traconScopeSettings.wxLevels, traconFloorY, traconScopeSettings.brightness.weather]
  );
  const sceneAirports = useMemo<SceneAirport[]>(() => {
    if (tracon) {
      return tracon.airports.map(({ airport: member }) => ({
        lat: member.lat,
        lon: member.lon,
        elevation: member.elevation
      }));
    }
    const list: SceneAirport[] = [
      { lat: airport.lat, lon: airport.lon, elevation: airport.elevation }
    ];
    for (const ea of sceneData.elevationAirports) {
      list.push({ lat: ea.lat, lon: ea.lon, elevation: ea.elevation });
    }
    return list;
  }, [tracon, airport, sceneData.elevationAirports]);
  const traconMaps = traconScopeSettings.maps;
  const traconMapB = traconScopeSettings.brightness.mapB;
  const airspaceFeatures = useMemo(
    () =>
      tracon
        ? scopeAirspaceSectors(
            tracon.airspace,
            { classB: traconMaps.classB, classCD: traconMaps.classCD },
            traconMapB
          )
        : sceneData.airspace,
    [tracon, traconMaps.classB, traconMaps.classCD, traconMapB, sceneData.airspace]
  );
  const hasApproachPlate = Boolean(sceneData.approachPlate);
  const isTiledSurface = !isTracon && (surfaceMode === 'satellite' || surfaceMode === '3dmap');
  const showFlatPlateSurface =
    !isTracon && plateOverlayEnabled && hasApproachPlate && !isTiledSurface;
  const showTerrainSurface = !isTracon && surfaceMode === 'terrain' && !showFlatPlateSurface;
  const showChartMapSurface = !isTracon && surfaceMode === 'map';
  const showTiledSurface = isTiledSurface;
  const chartOverlay = surfaceMode === '3dmap' ? { chartType, radiusNm: terrainRadiusNm } : null;

  return (
    <Canvas
      // Render only when something changed: controls, React prop updates,
      // and imperative uploads all invalidate. A static scene then costs the
      // main thread nothing per display refresh.
      frameloop="demand"
      camera={{ position: CAMERA_POSITION, fov: 60, near: 0.1, far: 500 }}
      dpr={CANVAS_DPR_RANGE}
      gl={{
        antialias: true,
        alpha: false,
        stencil: false,
        powerPreference: 'high-performance'
      }}
    >
      <color attach="background" args={[isTracon ? SCOPE_COLORS.background : '#0a0a14']} />

      <Suspense fallback={<LoadingFallback />}>
        <AdaptiveDprController retinaRendering={retinaRendering} />
        <PointerRecoveryGuard controlsRef={controlsRef} />
        {!isTracon && <RecenterCamera recenterNonce={recenterNonce} controlsRef={controlsRef} />}
        {isTracon && !isTracon2d && tracon && (
          <TraconPerspectiveFraming
            key={`tracon-3d-${tracon.facilityId}-${recenterNonce}`}
            rangeNm={tracon.rangeNm}
            floorY={traconFloorY}
            controlsRef={controlsRef}
          />
        )}
        <CameraStabilityGuard controlsRef={controlsRef} />
        <ambientLight intensity={0.4} />
        <directionalLight position={DIRECTIONAL_LIGHT_POSITION} intensity={0.8} />
        <SceneEnvironment />
        <AsyncShaderCompiler />

        {tracon && traconPrimary && (
          <TraconScope
            centerLat={tracon.centerLat}
            centerLon={tracon.centerLon}
            videoMapData={tracon.videoMap}
            airspace={airspaceVisible ? tracon.airspace : NO_AIRSPACE}
            floorY={traconFloorY}
            settings={traconScopeSettings}
            onPlaceRings={onPlaceRings}
            ringMaxRadiusNm={traconRingMaxRadiusNm}
            shorelineRadiusNm={traconMapRadiusNm}
            is2d={isTracon2d}
            onShorelineStatusChange={onShorelineStatusChange}
          />
        )}

        {showTerrainSurface && (
          <TerrainWireframe
            refLat={airport.lat}
            refLon={airport.lon}
            radiusNm={terrainRadiusNm}
            verticalScale={verticalScale}
          />
        )}

        {showChartMapSurface && (
          <ChartMapSurface
            refLat={airport.lat}
            refLon={airport.lon}
            radiusNm={terrainRadiusNm}
            verticalScale={verticalScale}
            chartType={chartType}
            airportElevationFeet={airport.elevation}
            onDebugChange={onChartDebugChange}
          />
        )}

        {showFlatPlateSurface && sceneData.approachPlate && (
          <ApproachPlateSurface
            plate={sceneData.approachPlate}
            refLat={airport.lat}
            refLon={airport.lon}
            airportElevationFeet={airport.elevation}
            verticalScale={verticalScale}
          />
        )}

        {showTiledSurface && (
          <SceneErrorBoundary
            resetKey={`${airport.id}:${satelliteRetryNonce}`}
            onError={(error) => onSatelliteRuntimeError('3D tiles renderer crashed.', error)}
            fallback={
              <Html center>
                <div className="loading-3d">
                  {surfaceErrorMessage ||
                    `Retrying 3D tiles (${satelliteRetryCount + 1}/${SATELLITE_MAX_RETRIES})...`}
                </div>
              </Html>
            }
          >
            {!surfaceErrorMessage && (
              <SatelliteSurface
                key={`${airport.id}:${satelliteRetryNonce}`}
                refLat={airport.lat}
                refLon={airport.lon}
                airportElevationFeet={airport.elevation}
                geoidSeparationFeet={sceneData.geoidSeparationFeet}
                verticalScale={verticalScale}
                flattenBathymetry={flattenBathymetry}
                plateOverlay={
                  plateOverlayEnabled && isTiledSurface ? sceneData.approachPlate : null
                }
                chartOverlay={chartOverlay}
                onRuntimeError={onSatelliteRuntimeError}
              />
            )}
          </SceneErrorBoundary>
        )}

        {!isTracon && (
          <AirportMarker
            airport={airport}
            runways={sceneData.runways}
            verticalScale={verticalScale}
            refLat={airport.lat}
            refLon={airport.lon}
            runwayColor={COLORS.runway}
            airportLabelColor={COLORS.runway}
            showRunwayLabels
            applyEarthCurvatureCompensation={isTiledSurface}
          />
        )}

        {!isTracon &&
          sceneData.nearbyAirports.map(({ airport: nearbyAirport, runways: nearbyRunways }) => (
            <AirportMarker
              key={`nearby-${nearbyAirport.id}`}
              airport={nearbyAirport}
              runways={nearbyRunways}
              verticalScale={verticalScale}
              refLat={airport.lat}
              refLon={airport.lon}
              runwayColor={COLORS.nearbyRunway}
              airportLabelColor={COLORS.nearbyAirport}
              showRunwayLabels={false}
              applyEarthCurvatureCompensation={isTiledSurface}
            />
          ))}

        {simulator && (
          <Aircraft session={simulator} verticalScale={verticalScale} curved={isTiledSurface} />
        )}

        {!isTracon && approachVisible && contextApproach && (
          <ApproachPath
            key={`${airport.id}:${contextApproach.procedureId}`}
            approach={contextApproach}
            waypoints={waypoints}
            airport={airport}
            verticalScale={verticalScale}
            missedApproachStartAltitudeFeet={missedApproachStartAltitudeFeet}
            minimumsLabel={minimumsLabel}
            missedApproachClimbRequirement={missedApproachClimbRequirement}
            showHoldProtectedAreas={layers.holdareas}
          />
        )}

        {frameReady && airspaceVisible && !isTracon2d && airspaceFeatures.length > 0 && (
          <AirspaceVolumes
            features={airspaceFeatures}
            refLat={frameLat}
            refLon={frameLon}
            verticalScale={verticalScale}
            airportElevationFeet={floorElevationFeet}
            presentation={isTracon ? 'outline' : 'volume'}
            outlineColor={isTracon ? scopeGray(traconMapB) : undefined}
          />
        )}

        {!isTracon && obstaclesVisible && (
          <ObstacleOverlay
            airportId={airport.id}
            refLat={airport.lat}
            refLon={airport.lon}
            verticalScale={verticalScale}
            radiusNm={obstacleRadiusNm}
            minAglFeet={obstacleMinAglFeet}
            showLabels={showObstacleLabels}
            applyEarthCurvatureCompensation={isTiledSurface}
            onStatsChange={onObstacleStatsChange}
          />
        )}

        {frameReady && liveTrafficEnabled && (
          <SceneErrorBoundary
            resetKey={`traffic:${tracon?.facilityId ?? airport.id}`}
            fallback={null}
          >
            <LiveTrafficOverlay
              refLat={frameLat}
              refLon={frameLon}
              sceneAirports={sceneAirports}
              verticalScale={verticalScale}
              hideGroundTargets={hideGroundTraffic}
              showCallsignLabels={showTrafficCallsigns}
              hideGroundCallsignLabels={hideGroundTrafficCallsigns}
              showDepartedTrafficTrails={showDepartedTrafficTrails}
              historyMinutes={trafficHistoryMinutes}
              applyEarthCurvatureCompensation={isTiledSurface}
              scopeSettings={isTracon ? traconScopeSettings : undefined}
              showAltitudeStalks={isTracon && !isTracon2d}
              radiusNm={
                tracon ? Math.min(traconMapRadiusNm, TRACON_TRAFFIC_MAX_RADIUS_NM) : undefined
              }
              limit={tracon ? TRACON_TRAFFIC_LIMIT : undefined}
              onDebugChange={onTrafficDebugChange}
            />
          </SceneErrorBoundary>
        )}

        {frameReady && isTracon2d && scopeWeather.levels.some(Boolean) && (
          <NexradVolumeOverlay
            refLat={frameLat}
            refLon={frameLon}
            verticalScale={verticalScale}
            minDbz={nexradMinDbz}
            enabled
            showVolume={false}
            showEchoTops={false}
            showSurfaceMosaic
            surfaceMosaicDrape="flat"
            surfaceMosaicProduct="composite"
            surfaceElevationFeet={floorElevationFeet}
            showAltitudeGuides={false}
            scopeWeather={scopeWeather}
            onDebugChange={onNexradDebugChange}
          />
        )}

        {frameReady &&
          !isTracon2d &&
          (nexradVolumeEnabled || nexradShowEchoTops || nexradShowSurfaceMosaic) && (
            <NexradVolumeOverlay
              refLat={frameLat}
              refLon={frameLon}
              verticalScale={verticalScale}
              minDbz={nexradMinDbz}
              enabled={nexradVolumeEnabled || nexradShowEchoTops || nexradShowSurfaceMosaic}
              showVolume={nexradVolumeEnabled}
              opacity={nexradOpacity}
              declutterMode={nexradDeclutterMode}
              phaseMode={nexradPhaseMode}
              showEchoTops={nexradShowEchoTops}
              showSurfaceMosaic={nexradShowSurfaceMosaic}
              surfaceMosaicDrape={nexradSurfaceMosaicDrape}
              surfaceMosaicProduct={nexradSurfaceMosaicProduct}
              surfaceElevationFeet={floorElevationFeet}
              showAltitudeGuides={nexradShowAltitudeGuides}
              showCrossSection={nexradCrossSectionEnabled}
              crossSectionHeadingDeg={nexradCrossSectionHeadingDeg}
              crossSectionRangeNm={nexradCrossSectionRangeNm}
              applyEarthCurvatureCompensation={isTiledSurface}
              groundOcclusion={isTiledSurface ? 'terrain' : 'none'}
              onDebugChange={onNexradDebugChange}
            />
          )}

        {frameReady && probSevereEnabled && (
          <ProbSevereOverlay
            refLat={frameLat}
            refLon={frameLon}
            verticalScale={verticalScale}
            enabled={probSevereEnabled}
            applyEarthCurvatureCompensation={isTiledSurface}
          />
        )}
        {isTracon2d && (
          <TraconScopeCamera
            key={`tracon-${tracon?.facilityId ?? ''}-${recenterNonce}`}
            rangeNm={traconScopeSettings.rangeNm}
            floorY={traconFloorY}
            controlsRef={handleMapControlsRef}
            onRangeChange={onTraconScopeRangeChange}
          />
        )}
        {!isTracon2d && cameraControlMode === 'orbit' && (
          <OrbitControls
            key={`orbit-${recenterNonce}`}
            ref={handleOrbitControlsRef}
            enableDamping
            dampingFactor={0.05}
            minDistance={MIN_CAMERA_DISTANCE}
            maxDistance={MAX_CAMERA_DISTANCE}
            minPolarAngle={ORBIT_MIN_POLAR_ANGLE}
            maxPolarAngle={ORBIT_MAX_POLAR_ANGLE}
            target={ORBIT_TARGET}
          />
        )}
        {!isTracon2d && cameraControlMode === 'map' && (
          <MapControls
            key={`map-${recenterNonce}`}
            ref={handleMapControlsRef}
            enableDamping
            dampingFactor={0.05}
            minDistance={MIN_CAMERA_DISTANCE}
            maxDistance={MAX_CAMERA_DISTANCE}
            minPolarAngle={MAP_MIN_POLAR_ANGLE}
            maxPolarAngle={MAP_MAX_POLAR_ANGLE}
            target={ORBIT_TARGET}
          />
        )}
        {!isTracon2d && cameraControlMode === 'arcball' && (
          <ArcballControls
            key={`arcball-${recenterNonce}`}
            ref={handleArcballControlsRef}
            minDistance={MIN_CAMERA_DISTANCE}
            maxDistance={MAX_CAMERA_DISTANCE}
            target={ORBIT_TARGET}
          />
        )}
      </Suspense>
    </Canvas>
  );
});
