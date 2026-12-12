import { formatMinimumValue } from '@/app/app-client-utils';
import type { InfoPanelProps } from './types';

export function InfoPanel({
  legendCollapsed,
  onToggleLegend,
  surfaceLegendClass,
  surfaceLegendLabel,
  layers,
  hasApproachPlate,
  plateOverlayEnabled,
  sceneData,
  selectedApproachSource,
  viewMode,
  traconScene
}: InfoPanelProps) {
  if (legendCollapsed) {
    return (
      <button type="button" className="info-panel-fab" onClick={onToggleLegend} title="Show legend">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="2" y="3" width="8" height="2" rx="1" fill="currentColor" />
          <rect x="2" y="8" width="8" height="2" rx="1" fill="currentColor" />
          <rect x="2" y="13" width="8" height="2" rx="1" fill="currentColor" />
          <circle cx="14" cy="4" r="2" fill="#00ff88" />
          <circle cx="14" cy="9" r="2" fill="#ffaa00" />
          <circle cx="14" cy="14" r="2" fill="#ff4444" />
        </svg>
      </button>
    );
  }

  const heading = (
    <div className="section-header">
      <h3>Legend</h3>
      <button
        type="button"
        className="info-panel-close"
        onClick={onToggleLegend}
        title="Hide legend"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path
            d="M2 2l10 10M12 2L2 12"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
  if (viewMode === 'tracon') {
    return (
      <div className="info-panel compact">
        {heading}
        <div className="legend-note">
          {traconScene && (
            <p>
              <strong>
                {traconScene.facilityId} · {traconScene.facilityName}
              </strong>
              <br />
              {traconScene.airports.map((a) => a.airport.id).join(' ')}
            </p>
          )}
          <p>
            Blue dots show airborne ADS-B targets and their recent positions. The asterisk means
            there is no ownership information. Flights reporting a squawk other than 1200 show their
            callsign by default. Tap a target to expand or collapse its data block. QL ALL shows all
            flight IDs within the altitude filter.
          </p>
          <p>
            <code>045 21</code> means 4,500 ft and 210 kt. Targets without flight IDs show altitude
            alone. ALT FIL hides blocks above the selected altitude in hundreds of feet.
          </p>
          <p>
            Swipe the control bar for more keys. Use the wheel over a value or tap it for − and +.
            BRITE adjusts brightness. CHAR SIZE changes text size. LDR sets leader length and LDR
            DIR sets the preferred direction.
          </p>
          <p>
            In 2D, select PLACE RR and tap the scope to anchor the rings. RR CNTR returns them to
            the center. Bearings are true. The map covers member airports, not official TRACON
            boundaries.
          </p>
        </div>
      </div>
    );
  }

  const selectedApproach = sceneData.approaches.find(
    (approach) => approach.procedureId === sceneData.selectedApproachId
  );

  return (
    <div className="info-panel compact">
      {heading}
      <div className="legend compact">
        <div className="legend-item">
          <div className="legend-color final" />
          <span>Final</span>
        </div>
        <div className="legend-item">
          <div className="legend-color transition" />
          <span>Transitions</span>
        </div>
        <div className="legend-item">
          <div className="legend-color missed" />
          <span>Missed</span>
        </div>
        <div className="legend-item">
          <div className="legend-color hold" />
          <span>Hold</span>
        </div>
        <div className="legend-item">
          <div className={`legend-color ${surfaceLegendClass}`} />
          <span>{surfaceLegendLabel}</span>
        </div>
        {layers.adsb && (
          <div className="legend-item">
            <div className="legend-color traffic" />
            <span>Live Traffic</span>
          </div>
        )}
        {layers.mrms && (
          <div className="legend-item">
            <div className="legend-color nexrad" />
            <span>MRMS 3D Precip</span>
          </div>
        )}
        {layers.mosaic && (
          <div className="legend-item">
            <div className="legend-color nexrad-mosaic" />
            <span>Surface Mosaic</span>
          </div>
        )}
        {layers.probsevere && (
          <div className="legend-item">
            <div className="legend-color probsevere" />
            <span>ProbSevere</span>
          </div>
        )}
        {layers.obstacles && (
          <div className="legend-item">
            <div className="legend-color obstacle" />
            <span>Obstacles</span>
          </div>
        )}
        {layers.mrms && layers.echotops && (
          <div className="legend-item">
            <div className="legend-color nexrad-echo-top" />
            <span>MRMS Echo Tops</span>
          </div>
        )}
        <div className="legend-item">
          <div className="legend-color airspace-b" />
          <span>B</span>
        </div>
        <div className="legend-item">
          <div className="legend-color airspace-c" />
          <span>C</span>
        </div>
        <div className="legend-item">
          <div className="legend-color airspace-d" />
          <span>D</span>
        </div>
      </div>
      {plateOverlayEnabled && !hasApproachPlate && (
        <div className="legend-note">No FAA plate matched this approach.</div>
      )}
      {selectedApproachSource === 'historical' && (
        <div className="historical-approach-note" role="status">
          <strong>Historical/decommissioned procedure.</strong> Preserved for education and training
          only; not current operational FAA data
          {selectedApproach?.sourceCycle ? ` (source cycle ${selectedApproach.sourceCycle})` : ''}.
        </div>
      )}

      <div className="minimums-section">
        <h3>Minimums</h3>
        {sceneData.requestedProcedureNotInCifp && (
          <div className="minimums-empty">
            Requested <strong>{sceneData.requestedProcedureNotInCifp}</strong> not found; showing{' '}
            <strong>{sceneData.selectedApproachId || 'none'}</strong>.
          </div>
        )}
        {selectedApproachSource === 'external' && (
          <div className="minimums-row">
            <span>Geometry</span>
            <span className="minimums-value">Unavailable (CIFP)</span>
          </div>
        )}
        {selectedApproachSource === 'historical' && (
          <div className="minimums-row">
            <span>Current FAA metadata</span>
            <span className="minimums-value">Not applied</span>
          </div>
        )}
        {sceneData.minimumsSummary ? (
          <>
            <div className="minimums-source">{sceneData.minimumsSummary.sourceApproachName}</div>
            <div className="minimums-row">
              <span>DA</span>
              <span className="minimums-value">
                {formatMinimumValue(sceneData.minimumsSummary.da)}
              </span>
            </div>
            <div className="minimums-row">
              <span>MDA</span>
              <span className="minimums-value">
                {formatMinimumValue(sceneData.minimumsSummary.mda)}
              </span>
            </div>
            <div className="minimums-cycle">DTPP cycle {sceneData.minimumsSummary.cycle}</div>
          </>
        ) : (
          <div className="minimums-empty">No matching minimums found</div>
        )}
      </div>
    </div>
  );
}
