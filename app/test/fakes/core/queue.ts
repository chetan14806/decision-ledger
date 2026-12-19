// Fake QueuePort: records pushes. Nothing runs by itself; tests drain jobs into handlers.
import type { IndexJob, QueuePort } from '../../../src/contracts/ports';

export class FakeQueue implements QueuePort {
  readonly pushes: { jobs: IndexJob[]; delaySec?: number }[] = [];
  failNext: Error | null = null;

  async push(jobs: IndexJob[], delaySec?: number): Promise<void> {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    this.pushes.push(delaySec === undefined ? { jobs: [...jobs] } : { jobs: [...jobs], delaySec });
  }

  /** All queued jobs in push order. */
  get jobs(): IndexJob[] {
    return this.pushes.flatMap((p) => p.jobs);
  }

  /** Takes and clears everything queued so far. */
  drain(): IndexJob[] {
    const all = this.jobs;
    this.pushes.length = 0;
    return all;
  }
}
