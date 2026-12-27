import { LatestTask } from './LatestTask.js';
/** Frame-paced interaction bus. Coordinates never wait for an HTTP sample. */
export class InteractionEngine {
  constructor({
    frame = fn => requestAnimationFrame(fn),
    cancel = id => cancelAnimationFrame(id),
    now = () => performance.now()
  } = {}) {
    this.frame = frame;
    this.cancel = cancel;
    this.now = now;
    this.listeners = new Map();
    this.pending = new Map();
    this.frames = new Map();
    this.latest = new Map();
    this.sequence = 0;
    this.sampleQueue = null;
  }
  subscribe(channel, listener) {
    const listeners = this.listeners.get(channel) || new Set();
    listeners.add(listener);
    this.listeners.set(channel, listeners);
    return () => listeners.delete(listener);
  }
  publish(channel, value) {
    this.pending.set(channel, value);
    if (this.frames.has(channel)) return;
    this.frames.set(channel, this.frame(() => {
      this.frames.delete(channel);
      const current = this.pending.get(channel);
      this.pending.delete(channel);
      this.latest.set(channel, current);
      for (const listener of this.listeners.get(channel) || []) listener(current);
    }));
  }
  cursor(position, sample, accept) {
    const sequence = ++this.sequence;
    this.publish('cursor', { ...position, sequence });
    const context = JSON.stringify([position.instanceId, position.imageId, position.product, position.epoch]);
    if (context !== this.sampleContext) {
      this.cancelSampling();
      this.sampleContext = context;
      this.sampleInstance = position.instanceId;
      this.sampleQueue = new LatestTask({
        now: this.now,
        // One request at a time; the server round trip is the real limit.
        interval: 12,
        run: (job, signal) => job.sample(signal),
        accept: (result, job) => job.accept(result),
        onError: error => { this.lastSampleError = error; },
      });
    }
    // Samples retain their own coordinates; only local positions drive crosses.
    this.sampleQueue.submit({sample, accept});
  }
  cancelSampling() {
    this.sampleQueue?.dispose();
    this.sampleQueue = null;
    this.sampleContext = null;
    this.sampleInstance = null;
  }
  invalidate(instanceId) {
    if (this.pending.get('cursor')?.instanceId === instanceId || this.latest.get('cursor')?.instanceId === instanceId) {
      ++this.sequence;
      if (this.sampleInstance === instanceId) this.cancelSampling();
      this.publish('cursor', null);
    }
  }
  dispose() {
    ++this.sequence;
    this.cancelSampling();
    for (const id of this.frames.values()) this.cancel(id);
    this.frames.clear();
    this.listeners.clear();
  }
}
export const interaction = new InteractionEngine();
