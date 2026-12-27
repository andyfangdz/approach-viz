// d-TPP directories are YY + the ordinal AIRAC effective date in that year.
// Some reference releases supply the effective date (YYMMDD) instead.
export function normalizeDtppCycle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (/^\d{2}(0[1-9]|1[0-4])$/.test(raw)) return raw;
  if (!/^\d{6}$/.test(raw)) return null;
  const year = 2000 + Number(raw.slice(0, 2));
  const month = Number(raw.slice(2, 4)) - 1;
  const date = Date.UTC(year, month, Number(raw.slice(4)));
  const period = 28 * 86400000;
  if (new Date(date).getUTCMonth() !== month || (date - Date.UTC(2026, 11, 24)) % period !== 0)
    return null;
  const ordinal = 1 + Math.floor((date - Date.UTC(year, 0)) / period);
  return raw.slice(0, 2) + String(ordinal).padStart(2, '0');
}
