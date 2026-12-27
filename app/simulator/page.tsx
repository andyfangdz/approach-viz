import { loadSceneData } from '../actions-lib/scene-data';
import { radioData } from './radio-data';
import { Simulator } from './Simulator';

export default async function SimulatorPage({
  searchParams
}: {
  searchParams: Promise<{ airport?: string; procedure?: string }>;
}) {
  const query = await searchParams;
  const airport = query.airport?.trim().toUpperCase() || 'KTEB';
  const requested = query.procedure?.trim().toUpperCase() || (!query.airport ? 'I06-Z' : '');
  const data = loadSceneData(airport, requested);
  const options = data.approaches.filter((a) => a.source === 'cifp');
  const current = data.currentApproach;
  const procedure = requested || current?.procedureId;
  return (
    <main className="trainer">
      <div className="sim-bar">
        <a href={`/${encodeURIComponent(airport)}/${encodeURIComponent(procedure || '')}`}>
          ← ApproachViz
        </a>
        <strong>Procedure simulator</strong>
        <form>
          <input name="airport" aria-label="Airport" defaultValue={airport} required size={5} />
          <button>Load airport</button>
        </form>
        <form>
          <input type="hidden" name="airport" value={airport} />
          <select aria-label="Procedure" name="procedure" defaultValue={procedure}>
            {options.map((o) => (
              <option key={o.procedureId} value={o.procedureId}>
                {o.type} · {o.procedureId}
              </option>
            ))}
          </select>
          <button>Load procedure</button>
        </form>
        <small>TRAINING ONLY</small>
      </div>
      {data.airport?.id === airport &&
      current &&
      current.procedureId === procedure &&
      options.some((o) => o.procedureId === procedure) ? (
        <Simulator
          key={airport + procedure}
          radioData={radioData(airport, data.airport.lat, current.runway)}
          airport={data.airport}
          approach={current}
          waypoints={data.waypoints}
          plate={data.approachPlate}
        />
      ) : (
        <p role="alert">
          No current CIFP procedure for {airport} {procedure}. Select a current procedure.
        </p>
      )}
    </main>
  );
}
