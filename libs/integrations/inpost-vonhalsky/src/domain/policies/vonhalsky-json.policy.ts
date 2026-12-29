/**
 * InPost Von Halsky JSON Policy
 *
 * Reads single values out of an untyped answer. Each function answers null for
 * a value that is absent or has the wrong type, so the caller decides whether
 * the record can do without it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyMoney } from '../types/vonhalsky-order.types';

export type VonHalskyJsonObject = Readonly<Record<string, unknown>>;

export function readJsonObject(value: unknown): VonHalskyJsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as VonHalskyJsonObject)
    : null;
}

/** A blank string counts as absent. */
export function readJsonText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** The same instant in one spelling, so that keys and comparisons do not depend on InPost's. */
export function readJsonInstant(value: unknown): string | null {
  const text = readJsonText(value);
  const time = text === null ? Number.NaN : Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export function readJsonMoney(value: unknown): VonHalskyMoney | null {
  const source = readJsonObject(value);
  const amount = source?.amount;
  const currency = readJsonText(source?.currency);
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && currency !== null
    ? { amount, currency }
    : null;
}

/** Whole minor units, so that sums and comparisons are exact. InPost uses two decimals. */
export function toVonHalskyMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}
