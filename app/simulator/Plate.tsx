import { useEffect, useRef, useState } from 'react';
import type { ApproachPlate } from '@/lib/types';
import type { Airport } from '@/lib/cifp/parser';
import { extractGeoReferenceMetadata, renderPlateCanvas } from '../scene/plate/plate-data';
import { plateProjection } from './projection';
import type { Update } from './flight';

export function Plate({
  plate,
  airport,
  flight
}: {
  plate: ApproachPlate | null;
  airport: Airport;
  flight?: Update;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<ReturnType<typeof plateProjection>>();
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      if (!plate) throw Error('No FAA plate matched to this procedure.');
      const response = await fetch(
        '/api/faa-plate?' + new URLSearchParams({ cycle: plate.cycle, file: plate.plateFile }),
        { signal: abort.signal }
      );
      if (!response.ok) throw Error('FAA plate unavailable (' + response.status + ')');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const meta = extractGeoReferenceMetadata(bytes);
      if (!meta) throw Error('Missing FAA plate georeference');
      const projection = plateProjection(meta, airport.lat, airport.lon);
      const canvas = await renderPlateCanvas(bytes, meta.mediaBox, meta.mediaBox);
      if (abort.signal.aborted) return;
      holder.current?.replaceChildren(canvas);
      setMap(projection);
    }
    load().catch((e) => {
      if (!abort.signal.aborted) setError(String(e));
    });
    return () => abort.abort();
  }, [plate, airport]);
  const report = flight?.report;
  const pos = map && flight && map.project(flight.pose[0], flight.pose[2]);
  const outside =
    pos &&
    map &&
    (pos[0] < map.clip.x ||
      pos[1] < map.clip.y ||
      pos[0] > map.clip.x + map.clip.width ||
      pos[1] > map.clip.y + map.clip.height);
  return (
    <>
      {error ? (
        <p role="alert">{error}</p>
      ) : !map ? (
        <p>Loading FAA plate…</p>
      ) : (
        <button className="zoom" onClick={() => setZoom(!zoom)}>
          {zoom ? 'Fit' : 'Zoom +'}
        </button>
      )}
      {outside && !report && <small>Ownship outside plan view</small>}
      <div className="paper-scroll">
        <div className="paper" data-zoom={zoom}>
          <div ref={holder} />
          {map && flight && (
            <svg viewBox={`0 0 ${map.width} ${map.height}`}>
              <clipPath id="plan">
                <rect {...map.clip} />
              </clipPath>
              <g clipPath="url(#plan)">
                {report ? (
                  <g fill="none" strokeLinejoin="round">
                    <polyline
                      stroke="#cf007e"
                      strokeWidth="2.8"
                      points={report.procedure
                        .map(([x, z]) => map.project(x, z).join(','))
                        .join(' ')}
                    />
                    <polyline
                      stroke="#0061eb"
                      strokeWidth="1.6"
                      points={report.track.map(([x, , z]) => map.project(x, z).join(',')).join(' ')}
                    />
                  </g>
                ) : (
                  pos && (
                    <g
                      aria-label="GPS ownship"
                      transform={`translate(${pos}) rotate(${flight.trackDeg})`}
                    >
                      <path stroke="#0059ff" strokeDasharray="3 1" d="M0 -6V-22" />
                      <path
                        stroke="white"
                        fill="#004af5"
                        strokeLinejoin="round"
                        d="M0 -10L2 -3L9 1V3L2 2L1 6L4 8L4 9L0 8L-4 9V8L-1 6L-2 2L-9 3V1L-2 -3Z"
                      />
                    </g>
                  )
                )}
              </g>
            </svg>
          )}
        </div>
      </div>
    </>
  );
}
