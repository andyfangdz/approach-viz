import { parse } from 'csv-parse/sync';
import type { NavStation } from './parser';

export interface Channel {
  use: string;
  khz: number;
  sector: string;
  name: string;
}
export interface RadioData {
  stations: (Omit<NavStation, 'course'> & { course?: number })[];
  channels: Channel[];
  runway: string;
}

// NASR supplies FAA site IDs in FRQ. Use the APT crosswalk, including Alaska,
// Hawaii and airports whose CIFP identifiers have no ICAO prefix.
export function airportChannels(apt: string, frq: string, cycle: string) {
  function records(csv: string, fields: string[]) {
    const rows: Record<string, string>[] = parse(csv, { columns: true, bom: true });
    if (!rows.length || fields.some((k) => !(k in rows[0])))
      throw new Error('Invalid NASR CSV columns');
    for (const row of rows) {
      if (row.EFF_DATE?.replaceAll('/', '').slice(2) !== cycle)
        throw new Error('NASR and CIFP cycles disagree');
    }
    return rows;
  }
  const airports = new Map(
    records(apt, ['ARPT_ID', 'ICAO_ID']).map((r) => [r.ARPT_ID, r.ICAO_ID || r.ARPT_ID])
  );
  const channels = new Map<string, Channel[]>();
  for (const r of records(frq, [
    'SERVICED_FACILITY',
    'FREQ',
    'FREQ_USE',
    'SECTORIZATION',
    'TOWER_OR_COMM_CALL',
    'PRIMARY_APPROACH_RADIO_CALL'
  ])) {
    const id = airports.get(r.SERVICED_FACILITY);
    const use = r.FREQ_USE.split(' ').find((s) =>
      ['APCH/P', 'LCL/P', 'ATIS', 'D-ATIS'].includes(s)
    );
    if (!id || !use || !r.FREQ) continue;
    if (!/^\d+(\.\d{1,3})?$/.test(r.FREQ))
      throw new Error('Invalid NASR frequency at ' + id + ' ' + r.FREQ);
    const khz = Math.round(Number(r.FREQ) * 1000);
    if (khz < 118000 || khz > 136975) continue;
    const name = use === 'APCH/P' ? r.PRIMARY_APPROACH_RADIO_CALL : r.TOWER_OR_COMM_CALL;
    const list = channels.get(id) ?? [];
    list.push({ use, khz, sector: r.SECTORIZATION, name });
    channels.set(id, list);
  }
  if (!channels.size) throw new Error('No VHF channels in NASR');
  return channels;
}
