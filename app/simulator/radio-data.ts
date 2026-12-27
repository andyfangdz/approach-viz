import { getDb } from '@/lib/db';
import type { RadioData } from '@/lib/cifp/radios';

export function radioData(id: string, latitude: number, runway: string): RadioData {
  const db = getDb();
  // Generous latitude strip for nearby facilities and transition entries.
  // Rust chooses stations by channel, position, class and beam sector.
  const stations = db
    .prepare<[number, number], string>(
      'SELECT data_json FROM nav_stations WHERE lat BETWEEN ? AND ?'
    )
    .pluck()
    .all(latitude - 3, latitude + 3);
  const channels = db
    .prepare<[string], string>('SELECT data_json FROM com_channels WHERE airport_id=?')
    .pluck()
    .get(id);
  return {
    stations: stations.map((row) => JSON.parse(row)),
    channels: channels ? JSON.parse(channels) : [],
    runway
  };
}
