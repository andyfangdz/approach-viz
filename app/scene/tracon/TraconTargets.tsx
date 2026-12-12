import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TraconScopeSettings } from '@/app/app-client/types';
import type { TrafficRenderBuffers } from '../traffic/traffic-worker-client';
import { SceneLabels, type SceneLabel } from '../labels/SceneLabels';
import {
  DATA_BLOCK_LABEL_STYLE,
  POSITION_SYMBOL_LABEL_STYLE,
  SHORT_DATA_BLOCK_LABEL_STYLE
} from '../labels/label-styles';
import { buildEdgeCompassRose } from './scope-geometry';
import { useScopeTap } from './use-scope-tap';
import { ScreenMarks, type ScreenMarkGlyph } from './ScreenMarks';
import { SCOPE_COLORS, SCOPE_HISTORY_SHADES, scopeGreen } from './scope-colors';
import {
  dataBlockKind,
  shortDataBlockLine,
  toggleDataBlock,
  type DataBlockOverride
} from './data-block';
import {
  type DataBlockToPlace,
  type ScreenBox,
  dataBlockLayout,
  TARGET_SYMBOL_PX,
  LEADER_DIRECTIONS,
  placeDataBlocks
} from './label-declutter';

/** Fused-track target symbol: a filled blue disc under the position symbol. */
const TARGET_GLYPH: ScreenMarkGlyph = { kind: 'dot', sizePx: TARGET_SYMBOL_PX };
const HISTORY_GLYPH: ScreenMarkGlyph = { kind: 'dot', sizePx: 5 };
const TARGET_COLORS = [SCOPE_COLORS.target] as const;
const LEADER_COLORS = [SCOPE_COLORS.dataBlock] as const;
const POSITION_SYMBOL = '*';
const POSITION_SYMBOL_SIZING = { mode: 'screen', offsetPx: [0, -1] } as const;
/** Each data block line carries its own placement from its leader direction. */
const DATA_BLOCK_SIZING = { mode: 'screen' } as const;
/** A click within this many CSS px of a target selects it. */
const PICK_RADIUS_PX = 12;

const HISTORY_RENDER_ORDER = 950;
const TARGET_RENDER_ORDER = 955;
const LEADER_RENDER_ORDER = 960;

function segmentsGeometry(segments: Float32Array): THREE.BufferGeometry | null {
  if (segments.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(segments, 3));
  return geometry;
}

/**
 * Index of the target nearest `(px, py)` (CSS px in the canvas) within
 * `PICK_RADIUS_PX`, or -1.
 */
function pickTarget(
  positions: Float32Array,
  matrixWorld: THREE.Matrix4,
  camera: THREE.Camera,
  width: number,
  height: number,
  px: number,
  py: number
): number {
  const point = new THREE.Vector3();
  let best = -1;
  let bestDistanceSq = PICK_RADIUS_PX * PICK_RADIUS_PX;
  for (let i = 0; i < positions.length / 3; i += 1) {
    point
      .set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
      .applyMatrix4(matrixWorld)
      .project(camera);
    if (point.z < -1 || point.z > 1) continue;
    const dx = ((point.x + 1) / 2) * width - px;
    const dy = ((1 - point.y) / 2) * height - py;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq < bestDistanceSq) {
      bestDistanceSq = distanceSq;
      best = i;
    }
  }
  return best;
}

interface DataBlock {
  /** Index into the target columns. */
  target: number;
  hex: string;
  position: readonly [number, number, number];
  /** One line (partial or limited) or two (full). */
  lines: readonly string[];
}

/**
 * Leader direction per data block at the current view, recomputed when the
 * view or the blocks change. Each block keeps its last direction while that
 * stays clear (see `placeDataBlocks`). Every target symbol is kept clear,
 * including targets with no data block (above the altitude filter).
 */
function useLeaderDirections(
  blocks: readonly DataBlock[],
  targetPositions: Float32Array,
  groupRef: RefObject<THREE.Group | null>,
  layout: ReturnType<typeof dataBlockLayout>,
  reserved: readonly ScreenBox[]
): readonly number[] {
  const [directions, setDirections] = useState<readonly number[]>([]);
  const previousByHex = useRef(new Map<string, number>());
  const last = useRef<{
    view: THREE.Matrix4;
    width: number;
    height: number;
    blocks: readonly DataBlock[] | null;
    layout?: ReturnType<typeof dataBlockLayout>;
    reserved?: readonly ScreenBox[];
  }>({ view: new THREE.Matrix4(), width: 0, height: 0, blocks: null });

  useFrame(({ camera, size }) => {
    const group = groupRef.current;
    if (!group) return;
    const view = new THREE.Matrix4()
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(group.matrixWorld);
    const previous = last.current;
    if (
      previous.blocks === blocks &&
      previous.layout === layout &&
      previous.reserved === reserved &&
      previous.width === size.width &&
      previous.height === size.height &&
      previous.view.equals(view)
    ) {
      return;
    }
    if (previous.layout?.preferred !== layout.preferred) previousByHex.current.clear();
    last.current = { view, width: size.width, height: size.height, blocks, layout, reserved };

    const point = new THREE.Vector4();
    const toScreen = (x: number, y: number, z: number): readonly [number, number] | null => {
      point.set(x, y, z, 1).applyMatrix4(view);
      if (
        point.w <= 0 ||
        Math.abs(point.x) > point.w ||
        Math.abs(point.y) > point.w ||
        Math.abs(point.z) > point.w
      ) {
        return null;
      }
      return [
        ((point.x / point.w + 1) / 2) * size.width,
        ((1 - point.y / point.w) / 2) * size.height
      ];
    };
    const withBlock = new Set(blocks.map(({ target }) => target));
    const otherTargets: (readonly [number, number])[] = [];
    for (let i = 0; i < targetPositions.length / 3; i += 1) {
      if (withBlock.has(i)) continue;
      const screen = toScreen(
        targetPositions[i * 3],
        targetPositions[i * 3 + 1],
        targetPositions[i * 3 + 2]
      );
      if (screen) otherTargets.push(screen);
    }
    const candidates: DataBlockToPlace[] = blocks.map(({ hex, position, lines }) => {
      return {
        screen: toScreen(position[0], position[1], position[2]),
        chars: Math.max(...lines.map((line) => line.length)),
        lines: lines.length === 2 ? 2 : 1,
        previous: previousByHex.current.get(hex) ?? null
      };
    });
    const placed = placeDataBlocks(
      candidates,
      otherTargets,
      layout,
      [4, 4, size.width - 4, size.height - 4],
      reserved
    );
    const remembered = new Map<string, number>();
    blocks.forEach(({ hex }, index) => {
      remembered.set(hex, placed[index]);
      // Off-screen aircraft keep their previous direction for re-entry but
      // must not project orphan leaders or text back into the viewport.
      if (!candidates[index].screen) placed[index] = -1;
    });
    previousByHex.current = remembered;
    setDirections((current) =>
      current.length === placed.length && current.every((value, i) => value === placed[i])
        ? current
        : placed
    );
  });

  return directions;
}

/**
 * STARS presentation of the live traffic the worker prepared, for fused
 * (ADS-B) tracks: blue history dots that darken with age, white predicted
 * track lines, the blue target symbol with its position symbol, and a data
 * block on a leader line. In 3D also altitude stalks to the floor plane.
 *
 * With no ownership feed, the scope uses a valid non-1200 squawk to show
 * callsigns automatically. Taps can collapse those blocks or force others
 * open, even outside the altitude filter. Leader directions are picked per
 * view to reduce overlap with other blocks and targets.
 */
export function TraconTargets({
  renderBuffers,
  showAltitudeStalks,
  settings
}: {
  renderBuffers: TrafficRenderBuffers;
  showAltitudeStalks: boolean;
  settings: TraconScopeSettings;
}) {
  const {
    altitudeFilterHighFeet,
    brightness,
    characterSize,
    leaderLength,
    leaderDirection,
    placingRings,
    quickLook
  } = settings;
  const layout = useMemo(
    () => dataBlockLayout(leaderDirection, leaderLength, characterSize.blocks),
    [leaderDirection, leaderLength, characterSize.blocks]
  );
  const leaderGlyphs = useMemo(
    () =>
      layout.leaders.map(
        ({ fromPx, toPx }): ScreenMarkGlyph => ({
          kind: 'leader',
          sizePx: 1,
          fromPx,
          toPx
        })
      ),
    [layout]
  );
  const predictedTrackGeometry = useMemo(
    () => segmentsGeometry(renderBuffers.predictedTrackSegments),
    [renderBuffers]
  );
  const stalkGeometry = useMemo(
    () => segmentsGeometry(renderBuffers.altitudeStalkSegments),
    [renderBuffers]
  );
  useEffect(() => () => predictedTrackGeometry?.dispose(), [predictedTrackGeometry]);
  useEffect(() => () => stalkGeometry?.dispose(), [stalkGeometry]);

  const [blockOverrides, setBlockOverrides] = useState<ReadonlyMap<string, DataBlockOverride>>(
    () => new Map()
  );
  const filter = useMemo(
    () => ({ lowFeet: null, highFeet: altitudeFilterHighFeet }),
    [altitudeFilterHighFeet]
  );
  const groupRef = useRef<THREE.Group>(null);
  const camera = useThree((state) => state.camera);
  useScopeTap(!placingRings, (x, y, width, height) => {
    const group = groupRef.current;
    if (!group) return;
    const index = pickTarget(
      renderBuffers.targetPositions,
      group.matrixWorld,
      camera,
      width,
      height,
      x,
      y
    );
    const hex = index >= 0 ? renderBuffers.targetHexes[index] : undefined;
    if (!hex) return;
    const automatic = dataBlockKind(
      renderBuffers.targetIdentity[index],
      renderBuffers.targetAltitudeFeet[index],
      undefined,
      filter
    );
    setBlockOverrides((current) => {
      const next = new Map(current);
      const override = toggleDataBlock(automatic, current.get(hex));
      if (override) next.set(hex, override);
      else next.delete(hex);
      return next;
    });
  });

  const { symbols, blocks } = useMemo(() => {
    const symbolStyle = { ...POSITION_SYMBOL_LABEL_STYLE, fontSizePx: 13 + characterSize.position };
    const symbolLabels: SceneLabel[] = [];
    const selectedBlocks: DataBlock[] = [];
    const fullBlocks: DataBlock[] = [];
    const shortBlocks: DataBlock[] = [];
    const { targetPositions, targetHexes, targetAltitudeFeet, targetIdentity } = renderBuffers;
    for (let i = 0; i < targetHexes.length; i += 1) {
      const position = [
        targetPositions[i * 3],
        targetPositions[i * 3 + 1],
        targetPositions[i * 3 + 2]
      ] as const;
      symbolLabels.push({ text: POSITION_SYMBOL, position, style: symbolStyle });
      const override = blockOverrides.get(targetHexes[i]);
      const kind = dataBlockKind(
        targetIdentity[i],
        targetAltitudeFeet[i],
        override,
        filter,
        quickLook
      );
      if (kind === 'none' || (kind !== 'full' && brightness.limited === 0)) continue;
      const fields = renderBuffers.dataBlockFields[i];
      if (kind === 'full') {
        const lines = [renderBuffers.dataBlockIdents[i], fields];
        (override === 'full' ? selectedBlocks : fullBlocks).push({
          target: i,
          hex: targetHexes[i],
          position,
          lines
        });
      } else {
        const lines = [shortDataBlockLine(fields, kind)];
        shortBlocks.push({ target: i, hex: targetHexes[i], position, lines });
      }
    }
    // Selected (full) blocks claim their places first.
    return { symbols: symbolLabels, blocks: [...selectedBlocks, ...fullBlocks, ...shortBlocks] };
  }, [
    renderBuffers,
    blockOverrides,
    filter,
    brightness.limited,
    characterSize.position,
    quickLook
  ]);

  // Reserve the status list and compass digits when placing data blocks.
  // Keep the list estimate in sync with .stars-ssa (CSS px in the scope).
  const size = useThree((state) => state.size);
  const reserved = useMemo(() => {
    const left = Math.max(36, Math.min(72, size.width * 0.04));
    const top = size.width <= 730 ? 34 : 42;
    const fontSize = 12 + characterSize.lists;
    const boxes: ScreenBox[] = [[left, top, left + 10 * fontSize, top + 14 + 5 * fontSize]];
    if (!showAltitudeStalks && brightness.compass > 0) {
      for (const { x, y } of buildEdgeCompassRose(size.width, size.height).labels) {
        boxes.push([x - 12, y - 6, x + 12, y + 6]);
      }
    }
    return boxes;
  }, [size, characterSize.lists, showAltitudeStalks, brightness.compass]);
  const directions = useLeaderDirections(
    blocks,
    renderBuffers.targetPositions,
    groupRef,
    layout,
    reserved
  );

  const placedBlocks = useMemo(() => {
    const fullStyle = {
      ...DATA_BLOCK_LABEL_STYLE,
      fontSizePx: layout.fontSize,
      color: scopeGreen(brightness.full)
    };
    const shortStyle = {
      ...SHORT_DATA_BLOCK_LABEL_STYLE,
      fontSizePx: layout.fontSize,
      color: scopeGreen(brightness.limited)
    };
    const lineLabels: SceneLabel[] = [];
    const leaders = LEADER_DIRECTIONS.map((): number[] => []);
    blocks.forEach(({ position, lines }, index) => {
      const direction = directions.length === blocks.length ? directions[index] : layout.preferred;
      if (direction < 0) return;
      leaders[direction].push(...position);
      const anchor = layout.leaders[direction];
      const style = lines.length === 2 ? fullStyle : shortStyle;
      lines.forEach((text, line) => {
        lineLabels.push({
          text,
          position,
          style,
          placement: {
            offsetPx: [anchor.x, anchor.y + ((lines.length - 1) / 2 - line) * layout.lineHeight],
            align: anchor.side > 0 ? 'start' : 'end'
          }
        });
      });
    });
    return { lineLabels, leaders: leaders.map((list) => new Float32Array(list)) };
  }, [blocks, directions, layout, brightness.full, brightness.limited]);

  return (
    <group ref={groupRef}>
      {showAltitudeStalks && stalkGeometry && (
        <lineSegments geometry={stalkGeometry} frustumCulled={false} renderOrder={940}>
          <lineBasicMaterial
            color={SCOPE_COLORS.altitudeStalk}
            transparent
            opacity={0.28}
            depthWrite={false}
            toneMapped={false}
          />
        </lineSegments>
      )}
      {predictedTrackGeometry && (
        <lineSegments geometry={predictedTrackGeometry} frustumCulled={false} renderOrder={945}>
          <lineBasicMaterial
            color={SCOPE_COLORS.predictedTrack}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </lineSegments>
      )}
      <ScreenMarks
        positions={renderBuffers.historyDots}
        stride={4}
        colors={SCOPE_HISTORY_SHADES}
        glyph={HISTORY_GLYPH}
        opacity={brightness.history / 100}
        renderOrder={HISTORY_RENDER_ORDER}
      />
      <ScreenMarks
        positions={renderBuffers.targetPositions}
        colors={TARGET_COLORS}
        glyph={TARGET_GLYPH}
        opacity={brightness.primary / 100}
        renderOrder={TARGET_RENDER_ORDER}
      />
      {leaderLength > 0 &&
        placedBlocks.leaders.map((positions, direction) => (
          <ScreenMarks
            key={LEADER_DIRECTIONS[direction].keypad}
            positions={positions}
            colors={LEADER_COLORS}
            glyph={leaderGlyphs[direction]}
            opacity={0.65}
            renderOrder={LEADER_RENDER_ORDER}
          />
        ))}
      <SceneLabels labels={symbols} sizing={POSITION_SYMBOL_SIZING} />
      <SceneLabels labels={placedBlocks.lineLabels} sizing={DATA_BLOCK_SIZING} />
    </group>
  );
}
