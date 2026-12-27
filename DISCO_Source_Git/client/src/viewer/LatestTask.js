/** One in-flight request plus one latest pending input, with a bounded start rate.
 * Dispose on context changes. Completion from a disposed context is never applied.
 */
export class LatestTask {
  constructor({run, accept, onError = () => {}, interval = 50, now = () => performance.now()}) {
    Object.assign(this, {run, accept, onError, interval, now});
    this.pending = null;
    this.controller = null;
    this.timer = null;
    this.disposed = false;
  }
  submit(input) {
    if (this.disposed) return;
    this.pending = {input};
    this.schedule();
  }
  schedule() {
    if (this.disposed || !this.pending || this.controller || this.timer != null) return;
    const delay = Math.max(0, this.interval - (this.now() - (this.lastStart ?? -Infinity)));
    this.timer = setTimeout(async () => {
      this.timer = null;
      const job = this.pending;
      this.pending = null;
      if (this.disposed || !job) return;
      const controller = new AbortController();
      this.controller = controller;
      this.lastStart = this.now();
      try {
        const result = await this.run(job.input, controller.signal);
        if (!this.disposed && !controller.signal.aborted) this.accept(result, job.input);
      } catch (error) {
        if (!this.disposed && !controller.signal.aborted && error.name !== 'AbortError') this.onError(error);
      } finally {
        this.controller = null;
        this.schedule();
      }
    }, delay);
  }
  dispose() {
    this.disposed = true;
    this.controller?.abort();
    clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }
}
