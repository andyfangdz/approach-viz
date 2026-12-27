// The glass has separate slanted mode and numeric cells. The mode mask adds
// diagonals and a split center stem to the seven bars shared with the digits.
const bars = new Map(
  Object.entries({
    a: 'M1 0H13',
    b: 'M14 1V12',
    c: 'M14 14V25',
    d: 'M1 26H13',
    e: 'M0 14V25',
    f: 'M0 1V12',
    g: 'M1 13H13',
    h: 'M2 1L6 12',
    i: 'M7 1V12',
    j: 'M12 1L8 12',
    k: 'M8 14L12 25',
    l: 'M7 14V25',
    m: 'M6 14L2 25'
  })
);

function segments(mask: string) {
  return [...mask].map((bar) => bars.get(bar)).join('');
}

const numericMask = segments('abcdefg');
const modeMask = segments('abcdefghijklm');
const glyphs = new Map(
  Object.entries({
    0: 'abcdef',
    1: 'bc',
    2: 'abdeg',
    3: 'abcdg',
    4: 'bcfg',
    5: 'acdfg',
    6: 'acdefg',
    7: 'abc',
    8: 'abcdefg',
    9: 'abcdfg',
    '-': 'g',
    '+': 'gil',
    A: 'abcefg',
    E: 'adefg',
    H: 'bcefg',
    C: 'adef',
    I: 'il',
    L: 'def',
    N: 'bcefhk',
    O: 'abcdef',
    P: 'abefg',
    R: 'abefgk',
    S: 'acdfg',
    T: 'ail',
    ' ': ''
  }).map(([ch, mask]) => [ch, segments(mask)])
);
// The D and V have shaped sides, and G has a half-width crossbar.
glyphs.set('D', 'M0 1V12M0 14V25M2 0L13 11M13 15L2 26');
glyphs.set('V', 'M0 0L3 12M4 14L7 26L10 14M11 12L14 0');
glyphs.set('G', segments('acdef') + 'M8 13H13');

function glyph(ch: string) {
  const path = glyphs.get(ch);
  if (path === undefined) throw new Error(`Unknown KAP display character: ${ch}`);
  return path;
}

export function Cells({
  value,
  x,
  y,
  count = 3
}: {
  value: string;
  x: number;
  y: number;
  count?: number;
}) {
  const mask = count >= 5 ? numericMask : modeMask;
  return (
    <g
      transform={`translate(${x} ${y}) skewX(-8)`}
      stroke="currentColor"
      strokeWidth="2.35"
      fill="none"
    >
      {[...value.padStart(count)].map((ch, i) => (
        <g key={i} transform={`translate(${i * 25} 0)`}>
          <path className="kap-dark" d={mask} />
          <path d={glyph(ch)} />
        </g>
      ))}
    </g>
  );
}
