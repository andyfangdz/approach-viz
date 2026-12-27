import { Cells } from './Cells';
import { useEffect, useRef } from 'react';
import type { Band, NavCom, RadioInput, Update } from './flight';
import type { Session } from './session';
import { Encoder } from './Encoder';
import { heading } from './instruments/scales';
import './radios.css';

type Send = (input: RadioInput) => void;
export const mhz = (khz: number) =>
  (khz / 1000)
    .toFixed(3)
    .replace(/0{1,2}$/, '')
    .replace(/\.$/, '.0');

function Frequency({
  value,
  label,
  send,
  band,
  narrow
}: {
  value?: number;
  label: string;
  send?: Send;
  band: Band;
  narrow: boolean;
}) {
  const full = value === undefined ? '' : (value / 1000).toFixed(3);
  const digits = narrow ? full : full.slice(0, -1);
  const valueText = digits || '---.--';
  return (
    <label className="kx-frequency" title={full}>
      <svg viewBox={narrow ? '0 0 165 38' : '0 0 140 38'} aria-label={label + ' ' + valueText}>
        <Cells value={valueText.replace('.', '')} count={narrow ? 6 : 5} x={11} y={6} />
        <circle cx={78} cy={32} r={2.3} fill="currentColor" />
      </svg>
      {send && (
        <input
          aria-label={label}
          inputMode="decimal"
          title="Standby MHz · type a channel and press Enter"
          key={full}
          defaultValue={digits}
          placeholder="---.--"
          onFocus={(e) => {
            e.currentTarget.value = full;
            e.currentTarget.select();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.value = full;
            if (['Escape', 'Enter'].includes(e.key)) e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const raw = e.currentTarget.value.trim();
            e.currentTarget.value = digits;
            if (raw !== full) {
              // Keep channel designators exact through the WASM u32 boundary.
              const [whole, fraction = ''] = raw.split('.');
              const khz = /^\d{3}(?:\.\d{1,3})?$/.test(raw)
                ? Number(whole + fraction.padEnd(3, '0'))
                : 0;
              send({ Tune: [band, khz] });
            }
          }}
        />
      )}{' '}
    </label>
  );
}

// The WebAudio envelope is just a player for the selected receiver's Rust code.
function useIdent(code: string | undefined, volume: number) {
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    []
  );
  useEffect(() => {
    const context = audio.current;
    if (!context || !code || !volume) return;
    const oscillator = context.createOscillator();
    oscillator.frequency.value = 1020;
    const gain = context.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    function play() {
      if (!context || !code) return;
      let time = context.currentTime + 0.025;
      for (const chip of code) {
        if (chip === ' ') {
          time += 0.16;
          continue;
        }
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(volume * 0.009, time + 0.004);
        time += chip === '-' ? 0.24 : 0.08;
        gain.gain.setValueAtTime(volume * 0.009, time - 0.004);
        gain.gain.linearRampToValueAtTime(0, time);
        time += 0.08;
      }
    }
    play();
    const timer = window.setInterval(play, 10000);
    return () => {
      window.clearInterval(timer);
      oscillator.stop();
      gain.disconnect();
    };
  }, [code, volume]);
  return () => {
    audio.current ??= new AudioContext();
    void audio.current.resume();
  };
}

function Receiver({
  radio,
  index,
  band,
  send,
  narrow,
  ident
}: {
  radio: NavCom;
  index: number;
  band: Band;
  send: Send;
  narrow: boolean;
  ident?: string;
}) {
  const com = band === 'Com',
    memory = com ? radio.com : radio.nav;
  const name = band.toUpperCase() + ' ' + (index + 1);
  const enableAudio = useIdent(!com && radio.ident ? ident : undefined, memory.volume);
  return (
    <div className="kx-half">
      <div className="kx-window">
        <Frequency
          value={memory.active}
          label={name + ' active'}
          band={band}
          narrow={com && narrow}
        />
        <Frequency
          value={memory.standby}
          label={name + ' standby'}
          band={band}
          narrow={com && narrow}
          send={send}
        />
      </div>
      <span className="kx-active">{com ? 'COMM' : 'NAV'}</span>
      <span className="kx-stby">STBY</span>
      <button className="kx-flip" aria-label={'Swap ' + name} onClick={() => send({ Swap: band })}>
        ↔
      </button>
      <Encoder
        className="kx-vol"
        label={name + ' volume ' + memory.volume}
        turn={(n) => send({ Volume: [band, n] })}
      >
        <i style={{ transform: 'rotate(' + (memory.volume * 27 - 135) + 'deg)' }} />
      </Encoder>
      {com ? (
        <span className="kx-pull">
          VOL
          <br />
          {memory.volume || 'OFF'}
        </span>
      ) : (
        <button
          className="kx-pull"
          aria-label={'Pull ' + name + ' ident'}
          aria-pressed={radio.ident}
          onClick={() => {
            enableAudio();
            send('Ident');
          }}
        >
          PULL
          <br />
          IDENT
        </button>
      )}
      <div className="kx-tuning">
        <Encoder
          className="kx-outer"
          label={name + ' MHz'}
          turn={(n) => send({ Outer: [band, n] })}
        />
        <Encoder
          className="kx-inner"
          label={name + ' kHz'}
          turn={(n) => send({ Inner: [band, n] })}
        />
      </div>
      {com ? (
        <button
          className="kx-fine"
          aria-label={'Pull ' + name + ' fine tuning'}
          aria-pressed={radio.fine}
          onClick={() => send('Fine')}
        >
          PULL {narrow ? '8.33' : '25'}K
        </button>
      ) : (
        <span className="kx-fine">50K</span>
      )}
      <span className="kx-legend">●　{com ? 'CHAN' : 'MODE'}</span>
    </div>
  );
}

export function Radios({ f, session }: { f: Update; session: Session }) {
  return (
    <section className="radio-stack" aria-label="Radio stack">
      {f.radios.units.map((radio, index) => {
        const send: Send = (input) =>
          session.send({ type: 'control', action: { Radio: [index, input] } });
        const ident = f.idents[index];
        return (
          <div key={index}>
            <div className="kx-strip">
              <button
                aria-pressed={f.radios.mic === index}
                aria-label={'Select COM ' + (index + 1)}
                onClick={() => send('Mic')}
              >
                COM {index + 1} {f.radios.mic === index ? '◆' : '◇'}
              </button>
              <span>
                NAV {index + 1}　
                {ident ? (
                  <>
                    <strong>{ident.name}</strong> <code>{ident.morse}</code>{' '}
                    {ident.radial !== undefined && 'R-' + heading(ident.radial)}
                  </>
                ) : (
                  'FLAG'
                )}
              </span>
            </div>
            <div className="kx" role="group" aria-label={'NAV/COM ' + (index + 1)}>
              <Receiver
                index={index}
                band="Com"
                radio={radio}
                send={send}
                narrow={f.radios.narrow}
              />
              <Receiver
                index={index}
                band="Nav"
                radio={radio}
                send={send}
                narrow={false}
                ident={ident?.morse}
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}
