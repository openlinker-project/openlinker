/**
 * Shoper Option Write Guard (#4731)
 *
 * Lets only one publish at a time CREATE option groups, options or option
 * values in one Shoper shop. Publishes of different products run at once (the
 * catalogue stream sends many), and many products share the same choices
 * (colour, size). Without the guard, two of them can each find "Rozmiar: XL"
 * missing and each create it, and the shop ends with two groups or two equal
 * values. Shoper's OpenAPI does not say it refuses a duplicate value name.
 *
 * The guard is a marker in the host cache: there is no atomic set-if-absent on
 * `CachePort`, so the claim writes a token and reads it back. Two claims inside
 * the same few milliseconds can still both pass; the caller therefore also
 * re-reads after every create and takes the lowest id. A publish that finds the
 * marker held throws `ContendedWriteError`, which the job runner defers without
 * spending a retry. Without a host cache there is no guard, only the re-read.
 *
 * The caller looks up first and claims only when something is missing, then
 * looks up AGAIN under the guard, so a value another publish created meanwhile
 * is found rather than created twice.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 */
import { randomUUID } from 'node:crypto';

import { ContendedWriteError } from '@openlinker/core/sync';
import type { CachePort } from '@openlinker/shared';

/** Long enough for one publish to create a group, its options and its values at Shoper's pace. */
export const SHOPER_OPTION_WRITE_GUARD_TTL_SEC = 120;

export class ShoperOptionWriteGuard {
  constructor(
    private readonly cache: CachePort | undefined,
    private readonly key: string,
    private readonly ttlSec: number = SHOPER_OPTION_WRITE_GUARD_TTL_SEC,
  ) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.cache === undefined) {
      return work();
    }
    const token = randomUUID();
    const holder = await this.cache.get<string>(this.key);
    if (holder !== null) {
      throw this.contended();
    }
    await this.cache.set(this.key, token, this.ttlSec);
    if ((await this.cache.get<string>(this.key)) !== token) {
      throw this.contended();
    }
    try {
      return await work();
    } finally {
      // Only our own marker is removed; one that expired and was claimed again stays.
      if ((await this.cache.get<string>(this.key)) === token) {
        await this.cache.delete(this.key);
      }
    }
  }

  private contended(): ContendedWriteError {
    return new ContendedWriteError(
      'Another publish is creating option values in this Shoper shop; this one waits for it.',
      this.key,
    );
  }
}
