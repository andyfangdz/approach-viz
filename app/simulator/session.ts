import { ComlinkedWorkerClient } from '@/app/scene/shared/comlinked-worker-client';
import type { FlightWorker } from './flight.worker';
import type { Command, Start, Update } from './flight';

interface Client {
  start(input: Start): Promise<Update>;
  command(command: Command): Promise<Update>;
  dispose(): void;
}

class FlightClient extends ComlinkedWorkerClient<FlightWorker> implements Client {
  constructor(onFailure: () => void) {
    const worker = new Worker(new URL('./flight.worker.ts', import.meta.url), { type: 'module' });
    super(worker, { name: 'Simulator', defaultTimeoutMs: 10000 });
    // A paused session can fail even when there are no pending RPCs.
    worker.addEventListener('error', onFailure);
    worker.addEventListener('messageerror', onFailure);
  }

  start(input: Start) {
    return this.withTimeout(() => this.proxy.start(input));
  }

  command(command: Command) {
    return this.withTimeout(() => this.proxy.command(command));
  }
}

interface State {
  loading?: boolean;
  update?: Update;
  ended?: boolean;
  error?: string;
}

// The panel and the R3F marker subscribe directly. Scene selection and the rest
// of the canvas don't need to render for each instrument sample.
export class Session {
  private client?: Client;
  private request = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private state: State = {};

  constructor(private readonly create = (fail: () => void): Client => new FlightClient(fail)) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  read = () => this.state;

  private publish(state: State) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private dispose() {
    ++this.request;
    clearTimeout(this.timer);
    this.client?.dispose();
    this.client = undefined;
  }

  clear = () => {
    this.dispose();
    this.publish({});
  };

  private fail(error: string) {
    this.dispose();
    this.publish({ error });
  }

  start(input: Start) {
    this.clear();
    this.publish({ loading: true });
    try {
      const client = this.create(() => {
        if (this.client === client) this.fail('Simulator worker failed. Start a new flight.');
      });
      this.client = client;
      this.accept(client.start(input), false);
    } catch (error) {
      this.fail(String(error));
    }
  }

  send(command: Command) {
    if (!this.client || !this.state.update || this.state.ended) return;
    if (!this.state.update.guidance && command.type !== 'end') return;
    if (command.type === 'end') this.publish({ ...this.state, ended: true });
    this.accept(this.client.command(command), command.type === 'end');
  }

  private async accept(reply: Promise<Update>, ended: boolean) {
    clearTimeout(this.timer);
    const request = ++this.request;
    try {
      const update = await reply;
      if (request !== this.request) return;
      if (ended) this.dispose();
      this.publish({ update, ended });
      if (update.running && !ended) {
        this.timer = setTimeout(() => this.send({ type: 'read' }), 150);
      }
    } catch (error) {
      if (request === this.request)
        this.fail(error instanceof Error ? error.message : String(error));
    }
  }
}
