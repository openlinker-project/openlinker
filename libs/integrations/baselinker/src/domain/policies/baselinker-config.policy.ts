/**
 * Base Config Policy
 *
 * The one rule for reading `connection.config`: used by the shape validator, the
 * connection tester and the adapter factory, so they cannot disagree about what a
 * usable config is.
 *
 * @module libs/integrations/baselinker/src/domain/policies
 */
import type { BaselinkerResolvedConfig } from '../types/baselinker-config.types';

export interface BaselinkerConfigIssue {
  readonly path: string;
  readonly message: string;
}

export type BaselinkerConfigResult =
  | { readonly ok: true; readonly config: BaselinkerResolvedConfig }
  | { readonly ok: false; readonly issues: readonly BaselinkerConfigIssue[] };

const LANGUAGE = /^[a-z]{2}$/i;

function positiveInteger(raw: unknown): number | null {
  if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\s*\d+\s*$/.test(raw))) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function parseBaselinkerConfig(
  config: Record<string, unknown> | null | undefined,
): BaselinkerConfigResult {
  const issues: BaselinkerConfigIssue[] = [];

  const inventoryId = positiveInteger(config?.inventoryId);
  if (inventoryId === null) {
    issues.push({ path: 'inventoryId', message: 'must be the id of a Base catalogue' });
  }
  const priceGroupId = positiveInteger(config?.priceGroupId);
  if (priceGroupId === null) {
    issues.push({ path: 'priceGroupId', message: 'must be the id of a Base price group' });
  }

  const rawLanguage = config?.language;
  let language: string | null = null;
  if (rawLanguage !== undefined && rawLanguage !== null && rawLanguage !== '') {
    if (typeof rawLanguage === 'string' && LANGUAGE.test(rawLanguage.trim())) {
      language = rawLanguage.trim().toLowerCase();
    } else {
      issues.push({ path: 'language', message: 'must be a two-letter language code' });
    }
  }

  return inventoryId === null || priceGroupId === null || issues.length > 0
    ? { ok: false, issues }
    : { ok: true, config: { inventoryId, priceGroupId, language } };
}
