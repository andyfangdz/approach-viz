import type { Controls, Panel } from './flight';

// KAP annunciates the coupling key (APR, NAV, REV), Garmin the actual source.
export function annunciations(c: Controls, p: Panel) {
  const kap = p.unit === 'Kap140';
  const active = p.ap || p.fd;
  const armed = [
    p.altArmed ? (kap ? 'ALT' : 'ALTS') : c.vertical === 'ALTS' ? 'ALT' : '',
    p.vnavArmed && 'VNAV',
    p.glideArmed && p.glide
  ];
  return {
    lateral: active ? (p.coupled ? (kap ? p.coupled : p.source) : c.lateral) : '',
    lateralArmed: p.armed ? (kap ? p.armed : p.source) : '',
    vertical: active ? c.vertical : '',
    reference: active ? verticalReference(c, p) : '',
    verticalArmed: armed.filter(Boolean).join(' ')
  };
}

function verticalReference(c: Controls, p: Panel) {
  switch (c.vertical) {
    case 'IAS':
      return Math.round(p.ias) + ' KT';
    case 'VS':
      return Math.round(c.vsFpm) + ' FPM';
    case 'PIT':
      return p.pitch.toFixed(1) + '°';
    case 'ALT':
    case 'ALTS':
      return Math.round(p.holdFt + p.trimFt) + ' FT';
    default:
      return '';
  }
}
