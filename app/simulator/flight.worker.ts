import * as Comlink from 'comlink';
import { ProcedureFlight } from '../../packages/approach-viz-core-wasm/approach_viz_core.js';
import { ensureWasm } from '@/app/scene/shared/wasm-loader';
import { Playback, type Command, type Instruments, type Start, type Update } from './flight';

export class FlightWorker {
  private flight?: ProcedureFlight;
  private timer?: ReturnType<typeof setInterval>;
  private inputError?: string;
  private readonly playback = new Playback(() => {
    if (!this.flight) throw new Error('Flight is unavailable');
    return this.flight.step();
  });

  async start(input: Start) {
    await ensureWasm();
    try {
      this.flight = new ProcedureFlight(input, input.altitudeFt, input.speedKt);
      if (input.controller) this.flight.install(input.controller.unit, input.controller.approach);
      if (input.dg) this.flight.control({ Dg: true });
    } catch (error) {
      throw new Error(String(error));
    }
    return this.command({ type: 'read' });
  }

  private stopTimer() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  command(command: Command): Update {
    const flight = this.flight;
    if (!flight) throw new Error('Flight is unavailable');
    this.playback.command(command, performance.now());
    if (!this.playback.running) this.stopTimer();
    else if (this.timer === undefined) {
      this.timer = setInterval(() => {
        this.playback.advance(performance.now());
        if (!this.playback.running) this.stopTimer();
      }, 50);
    }
    if ((command.type === 'control' || command.type === 'toga') && !this.playback.completed) {
      try {
        if (command.type === 'toga') flight.toga();
        else flight.control(command.action);
        this.inputError = undefined;
      } catch (error) {
        // Validation errors are thrown as strings by the binding. Traps are fatal.
        if (error instanceof Error) throw error;
        this.inputError = String(error);
      }
    }
    if (command.type === 'ack' && !this.playback.completed) flight.acknowledge(command.index);
    const snapshot: Instruments & { pose: number[] } = flight.snapshot();
    if (command.type === 'end' || this.playback.completed) snapshot.report = flight.report();
    const pose = new Float64Array(snapshot.pose);
    const update = {
      ...snapshot,
      pose,
      running: this.playback.running,
      rate: this.playback.rate,
      inputError: this.inputError
    };
    if (command.type === 'end') {
      flight.free();
      this.flight = undefined;
    }
    return Comlink.transfer(update, [pose.buffer]);
  }
}

// Node exercises the same command handler against the shipped WASM.
if ('WorkerGlobalScope' in globalThis) Comlink.expose(new FlightWorker());
