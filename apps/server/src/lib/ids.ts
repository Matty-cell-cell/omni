import { OMNI_EPOCH } from '@omni/shared';

/**
 * 64-bit time-ordered ids: 42 bits of milliseconds since the OMNI epoch,
 * 10 bits of worker id, 12 bits of per-millisecond sequence.
 */
export class IdGenerator {
  private lastMs = -1;
  private seq = 0;
  constructor(private readonly worker: number) {
    if (worker < 0 || worker > 1023) throw new Error('worker id must be 0..1023');
  }

  next(): string {
    let now = Date.now() - OMNI_EPOCH;
    if (now < this.lastMs) now = this.lastMs; // clock went backwards: never reuse a slot
    if (now === this.lastMs) {
      this.seq = (this.seq + 1) & 0xfff;
      if (this.seq === 0) {
        // Sequence exhausted for this millisecond: borrow the next one.
        now = this.lastMs + 1;
      }
    } else {
      this.seq = 0;
    }
    this.lastMs = now;
    return ((BigInt(now) << 22n) | (BigInt(this.worker) << 12n) | BigInt(this.seq)).toString();
  }
}
