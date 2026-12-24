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
  tapDataBlock,
  type DataBlockOverride
} from './data-block';
import {
  type DataBlockToPlace,
  type PlacedDataBlock,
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
  /** The shorter block drawn when this one fits nowhere clear. */
  fallbackLines: readonly string[] | null;
  /** Full blocks keep their brightness when they fall back to one line. */
  full: boolean;
  /** Selected by the user: always drawn. */
  keep: boolean;
}

/**
 * Leader direction and form per data block at the current view, recomputed
 * when the view or the blocks change. Each block keeps its last direction
 * while that stays clear (see `placeDataBlocks`); one with no clear spot
 * falls back to its shorter form or is left off. Every target symbol is
 * kept clear, including targets with no data block (above the altitude filter).
 */
function useLeaderDirections(
  blocks: readonly DataBlock[],
  targetPositions: Float32Array,
  groupRef: RefObject<THREE.Group | null>,
  layout: ReturnType<typeof dataBlockLayout>,
  reserved: readonly ScreenBox[]
): readonly PlacedDataBlock[] {
  const [placements, setPlacements] = useState<readonly PlacedDataBlock[]>([]);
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
    const measure = (lines: readonly string[]) => ({
      chars: Math.max(...lines.map((line) => line.length)),
      lines: lines.length === 2 ? (2 as const) : (1 as const)
    });
    const candidates: DataBlockToPlace[] = blocks.map(
      ({ hex, position, lines, fallbackLines, keep }) => ({
        screen: toScreen(position[0], position[1], position[2]),
        ...measure(lines),
        previous: previousByHex.current.get(hex) ?? null,
        fallback: fallbackLines ? measure(fallbackLines) : undefined,
        keep
      })
    );
    const placed = placeDataBlocks(
      candidates,
      otherTargets,
      layout,
      [4, 4, size.width - 4, size.height - 4],
      reserved
    );
    // Off-screen and left-off blocks keep their direction for when they return.
    const remembered = new Map<string, number>();
    blocks.forEach(({ hex }, index) => remembered.set(hex, placed[index].direction));
    previousByHex.current = remembered;
    setPlacements((current) =>
      current.length === placed.length &&
      current.every(
        (value, i) => value.direction === placed[i].direction && value.form === placed[i].form
      )
        ? current
        : placed
    );
  });

  return placements;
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
      const block = { target: i, hex: targetHexes[i], position };
      if (kind === 'full') {
        const keep = override === 'full';
        (keep ? selectedBlocks : fullBlocks).push({
          ...block,
          lines: [renderBuffers.dataBlockIdents[i], fields],
          fallbackLines: [shortDataBlockLine(fields, 'partial')],
          full: true,
          keep
        });
      } else {
        shortBlocks.push({
          ...block,
          lines: [shortDataBlockLine(fields, kind)],
          fallbackLines: kind === 'partial' ? [shortDataBlockLine(fields, 'limited')] : null,
          full: false,
          keep: false
        });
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
  const placements = useLeaderDirections(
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
    const drawnInFull = new Set<string>();
    const leaders = LEADER_DIRECTIONS.map((): number[] => []);
    const current = placements.length === blocks.length;
    blocks.forEach((block, index) => {
      // Until the first placement, draw each block as given in the preferred direction.
      const { direction, form } = current
        ? placements[index]
        : { direction: layout.preferred, form: 0 };
      if (form === null) return;
      const lines = form === 1 && block.fallbackLines ? block.fallbackLines : block.lines;
      if (block.full && lines === block.lines) drawnInFull.add(block.hex);
      leaders[direction].push(...block.position);
      const anchor = layout.leaders[direction];
      const style = block.full ? fullStyle : shortStyle;
      const { position } = block;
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
    return {
      lineLabels,
      leaders: leaders.map((list) => new Float32Array(list)),
      drawnInFull
    };
  }, [blocks, placements, layout, brightness.full, brightness.limited]);

  // After placement, so a tap can tell whether a full block was shortened or left off.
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
      // Drop choices for aircraft no longer on the scope so the map stays small.
      const present = new Set(renderBuffers.targetHexes);
      const next = new Map([...current].filter(([key]) => present.has(key)));
      const override = tapDataBlock(automatic, current.get(hex), placedBlocks.drawnInFull.has(hex));
      if (override) next.set(hex, override);
      else next.delete(hex);
      return next;
    });
  });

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
