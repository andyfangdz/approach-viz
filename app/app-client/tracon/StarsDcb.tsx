import { useState, type WheelEvent } from 'react';
import { LEADER_DIRECTIONS } from '@/app/scene/tracon/label-declutter';
import type {
  ScopeBrightness,
  ScopeCharacterSize,
  ScopeMapVisibility,
  ShorelineStatus,
  TraconDimension,
  TraconScopeSettings
} from '../types';
import {
  clampRange,
  RING_SPACING_STEPS_NM,
  stepAltitudeFilter,
  stepBrightness,
  stepHistory,
  stepPtl,
  stepThrough
} from './scope-settings';

/** Fixed DCB height; floating controls below it are offset by this much. */
export const STARS_DCB_HEIGHT_PX = 66;

function DcbToggle({
  top,
  bottom,
  active,
  disabled = false,
  weather = false,
  title,
  onClick
}: {
  top: string;
  bottom?: string;
  active: boolean;
  disabled?: boolean;
  weather?: boolean;
  title: string;
  onClick: () => void;
}) {
  const classes = ['stars-dcb-button'];
  if (weather) classes.push('weather');
  if (active) classes.push('active');
  if (disabled) classes.push('disabled');
  return (
    <button
      type="button"
      className={classes.join(' ')}
      aria-pressed={active}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <span>{top}</span>
      {bottom !== undefined && <span>{bottom}</span>}
    </button>
  );
}

/**
 * STARS spinner: the mouse wheel over it steps the value; a click arms it,
 * showing increment and decrement buttons for touch and keyboard.
 */
function DcbSpinner({
  top,
  value,
  disabled = false,
  title,
  onStep
}: {
  top: string;
  value: string;
  disabled?: boolean;
  title: string;
  onStep: (delta: number, large: boolean) => void;
}) {
  const [armed, setArmed] = useState(false);
  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (disabled || event.deltaY === 0) return;
    onStep(event.deltaY < 0 ? 1 : -1, event.ctrlKey || event.shiftKey);
  };
  return (
    <div
      className={`stars-dcb-spinner ${armed ? 'armed' : ''} ${disabled ? 'disabled' : ''}`}
      onWheel={handleWheel}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setArmed(false);
        if (disabled || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        onStep(event.key === 'ArrowUp' ? 1 : -1, event.ctrlKey || event.shiftKey);
      }}
      title={title}
    >
      {armed && !disabled ? (
        <>
          <button
            type="button"
            className="stars-dcb-step done"
            aria-label={`Done adjusting ${top}`}
            onClick={() => setArmed(false)}
          >
            {top} {value}
          </button>
          <button
            type="button"
            className="stars-dcb-step"
            aria-label={`${top} down`}
            onClick={() => onStep(-1, false)}
          >
            −
          </button>
          <button
            type="button"
            className="stars-dcb-step"
            aria-label={`${top} up`}
            onClick={() => onStep(1, false)}
          >
            +
          </button>
        </>
      ) : (
        <button
          type="button"
          className="stars-dcb-button"
          disabled={disabled}
          onClick={() => setArmed(true)}
        >
          <span>{top}</span>
          <span>{value}</span>
        </button>
      )}
    </div>
  );
}

const MAP_BUTTONS: Array<{
  key: keyof ScopeMapVisibility;
  top: string;
  bottom: string;
  /** Also on the main DCB, beside MAPS. */
  quick: boolean;
}> = [
  { key: 'shoreline', top: '1', bottom: 'GEO', quick: true },
  { key: 'runways', top: '2', bottom: 'RWYS', quick: true },
  { key: 'finals', top: '3', bottom: 'FINALS', quick: true },
  { key: 'fixes', top: '4', bottom: 'FIXES', quick: true },
  { key: 'navaids', top: '5', bottom: 'NAVAIDS', quick: false },
  { key: 'arrivals', top: '6', bottom: 'STAR RTS', quick: false },
  { key: 'classB', top: '7', bottom: 'CLASS B', quick: true },
  { key: 'classCD', top: '8', bottom: 'CLS C/D', quick: false },
  { key: 'mva', top: '9', bottom: 'MVA', quick: true },
  { key: 'specialUse', top: '10', bottom: 'SUA', quick: false }
];

const BRIGHTNESS_BUTTONS: [keyof ScopeBrightness, string, string, number][] = [
  ['mapA', 'MPA', 'Primary video maps', 0],
  ['mapB', 'MPB', 'Secondary video maps', 0],
  ['full', 'FDB', 'Full data blocks', 25],
  ['limited', 'LDB', 'Partial and limited data blocks', 0],
  ['primary', 'PRI', 'Primary target symbols', 25],
  ['history', 'HST', 'History dots', 0],
  ['rings', 'RR', 'Range rings', 0],
  ['compass', 'CMP', 'Compass rose', 0],
  ['weather', 'WX', 'Weather', 0],
  ['lists', 'LST', 'System status area', 25],
  ['dcb', 'DCB', 'Display control bar', 50]
];

const SIZE_BUTTONS: [keyof ScopeCharacterSize, string, string][] = [
  ['blocks', 'DATA BLK', 'Data blocks'],
  ['lists', 'LISTS', 'System status area'],
  ['position', 'POS', 'Position symbols'],
  ['dcb', 'DCB', 'Display control bar']
];

type Menu = 'main' | 'maps' | 'brightness' | 'size';

export function StarsDcb({
  settings,
  onSettingsChange,
  dimension,
  onDimensionChange,
  shorelineStatus,
  wxAvailableLevels,
  airspaceLayerVisible
}: {
  settings: TraconScopeSettings;
  onSettingsChange: (patch: Partial<TraconScopeSettings>) => void;
  dimension: TraconDimension;
  onDimensionChange: (dimension: TraconDimension) => void;
  shorelineStatus: ShorelineStatus;
  wxAvailableLevels: number;
  airspaceLayerVisible: boolean;
}) {
  const is2d = dimension === '2d';
  const [menu, setMenu] = useState<Menu>('main');
  const { brightness, characterSize } = settings;
  const barStyle = {
    filter: `brightness(${brightness.dcb}%)`,
    fontSize: `${11 + characterSize.dcb}px`
  };
  const mapDisabledReason = (key: keyof ScopeMapVisibility): string | null => {
    if (key === 'shoreline' && shorelineStatus === 'unavailable') {
      return 'Shoreline unavailable: elevation tiles failed to load';
    }
    if ((key === 'classB' || key === 'classCD') && !airspaceLayerVisible) {
      return 'Turn on the airspace layer to show airspace maps';
    }
    if ((key === 'classB' || key === 'classCD') && !is2d) {
      return 'The 3D view shows airspace as volumes';
    }
    return null;
  };

  const mapToggle = ({ key, top, bottom }: (typeof MAP_BUTTONS)[number]) => {
    const reason = mapDisabledReason(key);
    return (
      <DcbToggle
        key={key}
        top={top}
        bottom={bottom}
        active={settings.maps[key] && reason === null}
        disabled={reason !== null}
        title={reason ?? `Video map ${top}: ${bottom}`}
        onClick={() => onSettingsChange({ maps: { ...settings.maps, [key]: !settings.maps[key] } })}
      />
    );
  };

  if (menu !== 'main') {
    return (
      <div
        key={menu}
        className="stars-dcb submenu"
        style={barStyle}
        role="toolbar"
        aria-label={menu === 'maps' ? 'STARS video maps' : `STARS ${menu}`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setMenu('main');
        }}
      >
        {menu === 'maps' && MAP_BUTTONS.map(mapToggle)}
        {menu === 'brightness' &&
          BRIGHTNESS_BUTTONS.map(([key, label, title, min]) => (
            <DcbSpinner
              key={key}
              top={label}
              title={title + ' brightness'}
              disabled={!is2d && (key === 'compass' || key === 'weather')}
              value={brightness[key] === 0 ? 'OFF' : String(brightness[key])}
              onStep={(delta) =>
                onSettingsChange({
                  brightness: { ...brightness, [key]: stepBrightness(brightness[key], delta, min) }
                })
              }
            />
          ))}
        {menu === 'size' &&
          SIZE_BUTTONS.map(([key, label, title]) => (
            <DcbSpinner
              key={key}
              top={label}
              title={title + ' character size'}
              value={String(characterSize[key])}
              onStep={(delta) =>
                onSettingsChange({
                  characterSize: {
                    ...characterSize,
                    [key]: Math.max(0, Math.min(key === 'dcb' ? 2 : 5, characterSize[key] + delta))
                  }
                })
              }
            />
          ))}
        <DcbToggle
          top="DONE"
          active
          title="Back to the main display controls"
          onClick={() => setMenu('main')}
        />
      </div>
    );
  }

  const quick = MAP_BUTTONS.filter((button) => button.quick);
  return (
    <div
      key="main"
      className="stars-dcb"
      style={barStyle}
      role="toolbar"
      aria-label="STARS display controls"
    >
      <DcbSpinner
        top="RANGE"
        value={String(settings.rangeNm)}
        disabled={!is2d}
        title="Display range in NM (wheel to adjust; Ctrl for 10 NM steps)"
        onStep={(delta, large) =>
          onSettingsChange({ rangeNm: clampRange(settings.rangeNm + delta * (large ? 10 : 1)) })
        }
      />
      <DcbSpinner
        top="RR"
        value={settings.ringSpacingNm === 0 ? 'OFF' : String(settings.ringSpacingNm)}
        title="Range ring spacing in NM"
        onStep={(delta) =>
          onSettingsChange({
            ringSpacingNm: stepThrough(RING_SPACING_STEPS_NM, settings.ringSpacingNm, delta)
          })
        }
      />
      <div className="stars-dcb-pair">
        <DcbToggle
          top="PLACE RR"
          active={settings.placingRings}
          disabled={!is2d}
          title="Place the range rings at the next point clicked on the scope"
          onClick={() => onSettingsChange({ placingRings: !settings.placingRings })}
        />
        <DcbToggle
          top="RR CNTR"
          active={settings.ringCenter !== null}
          disabled={!is2d}
          title="Return range rings to the display center"
          onClick={() => onSettingsChange({ ringCenter: null, placingRings: false })}
        />
      </div>
      <DcbToggle top="MAPS" active={false} title="All video maps" onClick={() => setMenu('maps')} />
      {quick.map(
        (button, index) =>
          index % 2 === 0 && (
            <div className="stars-dcb-pair" key={button.key}>
              {quick.slice(index, index + 2).map(mapToggle)}
            </div>
          )
      )}
      {settings.wxLevels.map((selected, index) => {
        const level = index + 1;
        return (
          <DcbToggle
            key={level}
            weather
            top={`WX${level}`}
            bottom={level <= wxAvailableLevels ? 'AVL' : ''}
            active={selected}
            disabled={!is2d}
            title={is2d ? `Weather level ${level}` : 'The 3D view uses the MRMS layer toggles'}
            onClick={() =>
              onSettingsChange({
                wxLevels: settings.wxLevels.map((value, i) => (i === index ? !value : value))
              })
            }
          />
        );
      })}
      <DcbToggle
        top="BRITE"
        active={false}
        title="Adjust display brightness"
        onClick={() => setMenu('brightness')}
      />
      <DcbToggle
        top="CHAR"
        bottom="SIZE"
        active={false}
        title="Adjust character sizes"
        onClick={() => setMenu('size')}
      />
      <DcbSpinner
        top="LDR DIR"
        value={LEADER_DIRECTIONS[settings.leaderDirection].name}
        title="Preferred leader direction"
        onStep={(delta) => {
          const next =
            (LEADER_DIRECTIONS[settings.leaderDirection].bearing + delta * 45 + 360) % 360;
          onSettingsChange({
            leaderDirection: LEADER_DIRECTIONS.findIndex((dir) => dir.bearing === next)
          });
        }}
      />
      <DcbSpinner
        top="LDR"
        value={String(settings.leaderLength)}
        title="Leader line length"
        onStep={(delta) =>
          onSettingsChange({
            leaderLength: Math.max(0, Math.min(7, settings.leaderLength + delta))
          })
        }
      />
      <DcbSpinner
        top="HISTORY"
        value={String(settings.historyDotCount)}
        title="History dots per target"
        onStep={(delta) =>
          onSettingsChange({ historyDotCount: stepHistory(settings.historyDotCount, delta) })
        }
      />
      <DcbSpinner
        top="PTL LNTH"
        value={settings.ptlMinutes.toFixed(1)}
        title="Predicted track line length in minutes"
        onStep={(delta) => onSettingsChange({ ptlMinutes: stepPtl(settings.ptlMinutes, delta) })}
      />
      <div className="stars-dcb-pair">
        <DcbToggle
          top="PTL"
          bottom="ALL"
          active={settings.ptlAll}
          title="Predicted track lines on all tracks"
          onClick={() => onSettingsChange({ ptlAll: !settings.ptlAll })}
        />
        <DcbToggle
          top="QL ALL"
          active={settings.quickLook}
          title="Quick Look — expand all flight IDs within the altitude filter"
          onClick={() => onSettingsChange({ quickLook: !settings.quickLook })}
        />
      </div>
      <DcbSpinner
        top="ALT FIL"
        value={String(Math.round(settings.altitudeFilterHighFeet / 100)).padStart(3, '0')}
        title="Altitude filter: tracks above this altitude (hundreds of feet) have no data block"
        onStep={(delta) =>
          onSettingsChange({
            altitudeFilterHighFeet: stepAltitudeFilter(settings.altitudeFilterHighFeet, delta)
          })
        }
      />
      <div className="stars-dcb-pair">
        {(['2d', '3d'] as const).map((value) => (
          <DcbToggle
            key={value}
            top="VIEW"
            bottom={value.toUpperCase()}
            active={dimension === value}
            title={value === '2d' ? 'Top-down scope' : 'Perspective 3D view'}
            onClick={() => onDimensionChange(value)}
          />
        ))}
      </div>
    </div>
  );
}
