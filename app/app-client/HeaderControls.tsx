import { useEffect, useRef, useState } from 'react';
import Select from 'react-select';
import { createSelectStyles, selectStyles } from '@/app/app-client-utils';
import { filterOptionsWithWorker } from '@/app/app-client/filter-worker-client';
import { TRACON_FACILITIES } from '@/lib/tracon-facilities';
import type { HeaderControlsProps } from './types';

interface TraconOption {
  value: string;
  label: string;
}

const TRACON_OPTIONS: TraconOption[] = TRACON_FACILITIES.map((facility) => ({
  value: facility.id,
  label: `${facility.id} - ${facility.name}`
}));
const traconSelectStyles = createSelectStyles<TraconOption>();
traconSelectStyles.menuPortal = (base) => ({ ...base, minWidth: 210, zIndex: 280 });

export function HeaderControls({
  selectorsCollapsed,
  onToggleSelectors,
  effectiveAirportOptions,
  selectedAirportOption,
  airportOptionsLoading,
  effectiveAirportOptionsLength,
  onAirportSelected,
  approachOptions,
  selectedApproachOption,
  approachOptionsLength,
  onApproachSelected,
  surfaceMode,
  onSurfaceModeSelected,
  plateOverlayEnabled,
  onPlateOverlayToggle,
  hasApproachPlate,
  chartType,
  onChartTypeSelected,
  viewMode,
  onViewModeSelected,
  traconFacilityId,
  onTraconFacilitySelected,
  menuPortalTarget,
  onControlsHeightChange
}: HeaderControlsProps) {
  const controlsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = controlsRef.current;
    if (!el) {
      onControlsHeightChange?.(0);
      return;
    }
    const report = () => onControlsHeightChange?.(el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [selectorsCollapsed, onControlsHeightChange, viewMode]);
  const [airportQuery, setAirportQuery] = useState('');
  const [approachQuery, setApproachQuery] = useState('');
  const [filteredAirportOptions, setFilteredAirportOptions] = useState(effectiveAirportOptions);
  const [filteredApproachOptions, setFilteredApproachOptions] = useState(approachOptions);

  useEffect(() => {
    let cancelled = false;
    void filterOptionsWithWorker(effectiveAirportOptions, airportQuery)
      .then((filtered) => {
        if (cancelled) return;
        setFilteredAirportOptions(filtered);
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn(
          'Airport filter worker failed; showing unfiltered options.',
          error instanceof Error ? error : String(error)
        );
        setFilteredAirportOptions(effectiveAirportOptions);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveAirportOptions, airportQuery]);

  useEffect(() => {
    let cancelled = false;
    void filterOptionsWithWorker(approachOptions, approachQuery)
      .then((filtered) => {
        if (cancelled) return;
        setFilteredApproachOptions(filtered);
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn(
          'Approach filter worker failed; showing unfiltered options.',
          error instanceof Error ? error : String(error)
        );
        setFilteredApproachOptions(approachOptions);
      });
    return () => {
      cancelled = true;
    };
  }, [approachOptions, approachQuery]);
  const selectorsToggleLabel = selectorsCollapsed ? 'Show selectors' : 'Hide selectors';

  if (viewMode === 'tracon') {
    return (
      <header
        className={process.env.NODE_ENV === 'development' ? 'scope-console dev' : 'scope-console'}
      >
        <div className="logo-text">
          Approach<span>Viz</span>
        </div>
        <button type="button" className="scope-exit" onClick={() => onViewModeSelected('scene')}>
          <span aria-hidden="true">← </span>Approach
        </button>
        <div className="scope-facility">
          <Select
            aria-label="TRACON facility"
            menuPlacement="top"
            classNamePrefix="facility"
            formatOptionLabel={(option, { context }) =>
              context === 'menu' ? (
                option.label
              ) : (
                <>
                  {option.value}
                  <span className="facility-name">{option.label.slice(option.value.length)}</span>
                </>
              )
            }
            instanceId="tracon-select"
            inputId="tracon-select-input"
            isClearable={false}
            isSearchable
            options={TRACON_OPTIONS}
            value={TRACON_OPTIONS.find((option) => option.value === traconFacilityId) ?? null}
            styles={traconSelectStyles}
            placeholder="Select facility..."
            maxMenuHeight={260}
            menuPortalTarget={menuPortalTarget}
            menuPosition="fixed"
            onChange={(nextOption) => {
              if (nextOption && nextOption.value !== traconFacilityId) {
                onTraconFacilitySelected(nextOption.value);
              }
            }}
          />
        </div>
        <span className="scope-warning" role="note">
          Not official FAA data — Do not use for navigation
        </span>
      </header>
    );
  }

  return (
    <header>
      <div className="header-row">
        <div className="logo">
          <div className="logo-icon">A</div>
          <div className="logo-text">
            Approach<span>Viz</span>
          </div>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="panel-toggle icon-only"
            onClick={onToggleSelectors}
            aria-label={selectorsToggleLabel}
            title={selectorsToggleLabel}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              {selectorsCollapsed ? (
                <path
                  d="M3 5.25 7 9.25 11 5.25"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : (
                <path
                  d="M3 8.75 7 4.75 11 8.75"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          </button>
        </div>
      </div>

      {!selectorsCollapsed && (
        <div className="controls" ref={controlsRef}>
          {viewMode === 'scene' && (
            <>
              <div className="control-group">
                <label>Airport (Type to search)</label>
                <div className="library-select">
                  <Select
                    instanceId="airport-select"
                    inputId="airport-select-input"
                    isClearable={false}
                    isSearchable
                    options={filteredAirportOptions}
                    value={selectedAirportOption}
                    styles={selectStyles}
                    filterOption={null}
                    placeholder={
                      airportOptionsLoading ? 'Loading airports...' : 'Search airport...'
                    }
                    noOptionsMessage={() => 'No airports found'}
                    isDisabled={airportOptionsLoading || effectiveAirportOptionsLength === 0}
                    maxMenuHeight={260}
                    menuPortalTarget={menuPortalTarget}
                    menuPosition="fixed"
                    inputValue={airportQuery}
                    onInputChange={(value, meta) => {
                      if (meta.action === 'input-change') setAirportQuery(value);
                      if (meta.action === 'menu-close') setAirportQuery('');
                    }}
                    onChange={(nextOption) => {
                      const nextAirportId = nextOption?.value;
                      if (!nextAirportId || nextAirportId === selectedAirportOption?.value) return;
                      setAirportQuery('');
                      onAirportSelected(nextAirportId);
                    }}
                  />
                </div>
              </div>

              <div className="control-group">
                <label>Approach</label>
                <div className="library-select">
                  <Select
                    instanceId="approach-select"
                    inputId="approach-select-input"
                    isClearable={false}
                    isSearchable
                    options={filteredApproachOptions}
                    value={selectedApproachOption}
                    styles={selectStyles}
                    filterOption={null}
                    placeholder={
                      approachOptionsLength > 0 ? 'Search approach...' : 'No approaches available'
                    }
                    noOptionsMessage={() => 'No approaches found'}
                    isDisabled={approachOptionsLength === 0}
                    maxMenuHeight={260}
                    menuPortalTarget={menuPortalTarget}
                    menuPosition="fixed"
                    inputValue={approachQuery}
                    onInputChange={(value, meta) => {
                      if (meta.action === 'input-change') setApproachQuery(value);
                      if (meta.action === 'menu-close') setApproachQuery('');
                    }}
                    onChange={(nextOption) => {
                      const nextApproachId = nextOption?.value;
                      if (!nextApproachId || nextApproachId === selectedApproachOption?.value)
                        return;
                      setApproachQuery('');
                      onApproachSelected(nextApproachId);
                    }}
                  />
                </div>
              </div>
            </>
          )}

          <div className="control-group">
            <label>View</label>
            <div className="surface-toggle" role="group" aria-label="View mode">
              <button
                type="button"
                className={`surface-toggle-button ${viewMode === 'scene' ? 'active' : ''}`}
                aria-pressed={viewMode === 'scene'}
                onClick={() => onViewModeSelected('scene')}
              >
                Approach
              </button>
              <button
                type="button"
                className="surface-toggle-button"
                aria-pressed={false}
                onClick={() => onViewModeSelected('tracon')}
              >
                TRACON
              </button>
            </div>
          </div>

          {viewMode === 'scene' && (
            <div className="control-group">
              <label>Surface</label>
              <div className="surface-toggle" role="group" aria-label="Surface mode">
                <button
                  type="button"
                  className={`surface-toggle-button ${surfaceMode === 'terrain' ? 'active' : ''}`}
                  onClick={() => onSurfaceModeSelected('terrain')}
                >
                  Terrain
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${surfaceMode === 'satellite' ? 'active' : ''}`}
                  onClick={() => onSurfaceModeSelected('satellite')}
                >
                  Satellite
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${surfaceMode === 'map' ? 'active' : ''}`}
                  onClick={() => onSurfaceModeSelected('map')}
                >
                  Map
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${surfaceMode === '3dmap' ? 'active' : ''}`}
                  onClick={() => onSurfaceModeSelected('3dmap')}
                >
                  3D Map
                </button>
              </div>
            </div>
          )}

          {viewMode === 'scene' && (surfaceMode === 'map' || surfaceMode === '3dmap') && (
            <div className="control-group">
              <label>Chart</label>
              <div className="surface-toggle" role="group" aria-label="Chart type">
                <button
                  type="button"
                  className={`surface-toggle-button ${chartType === 'vfr' ? 'active' : ''}`}
                  onClick={() => onChartTypeSelected('vfr')}
                >
                  VFR
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${chartType === 'tac' ? 'active' : ''}`}
                  onClick={() => onChartTypeSelected('tac')}
                >
                  TAC
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${chartType === 'low' ? 'active' : ''}`}
                  onClick={() => onChartTypeSelected('low')}
                >
                  IFR Low
                </button>
                <button
                  type="button"
                  className={`surface-toggle-button ${chartType === 'high' ? 'active' : ''}`}
                  onClick={() => onChartTypeSelected('high')}
                >
                  IFR High
                </button>
              </div>
            </div>
          )}

          {viewMode === 'scene' && hasApproachPlate && (
            <div className="control-group">
              <label className="plate-overlay-label">
                <input
                  type="checkbox"
                  checked={plateOverlayEnabled}
                  onChange={(e) => onPlateOverlayToggle(e.target.checked)}
                />
                FAA Plate Overlay
              </label>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
