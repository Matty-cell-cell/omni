/** OMNI ids are 64-bit: 42 bits of milliseconds since 2025-01-01, 10 bits worker, 12 bits sequence. */
export const OMNI_EPOCH = 1735689600000;

export function idToTimestamp(id: string): number {
  try {
    return Number(BigInt(id) >> 22n) + OMNI_EPOCH;
  } catch {
    return 0;
  }
}

export function idToDate(id: string): Date {
  return new Date(idToTimestamp(id));
}

/** Smallest id that could have been created at or after `ms`. Useful for time-based cursors. */
export function timestampToId(ms: number): string {
  return (BigInt(Math.max(0, ms - OMNI_EPOCH)) << 22n).toString();
}

export function compareIds(a: string | null | undefined, b: string | null | undefined): number {
  if (a === b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : 1;
}
