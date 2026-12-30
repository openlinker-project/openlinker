/**
 * Sales space Types
 *
 * Vocabulary of the `sales spaces` context, and the rule that reads a setup plan. A
 * plan comes from the browser and is stored as jsonb, so it is parsed strictly:
 * an unknown field is refused, which is what keeps login data out of it.
 *
 * @module libs/core/src/sales-spaces/domain/types
 */
import { InvalidSetupPlanError } from '../exceptions/sales-space.exceptions';

/** What the setup guide asks about, in this order. */
export const SetupStepValues = ['sales', 'products', 'shipping', 'invoices'] as const;
export type SetupStep = (typeof SetupStepValues)[number];

/** The OMS connection serves the whole install, so it belongs to no sales space (ADR-093). */
export const INSTALL_WIDE_PLATFORM_TYPE = 'openlinker';

/** One connection to make, and what it was ticked for. */
export interface SetupPlanItem {
  readonly id: string;
  readonly platformType: string;
  readonly roles: readonly SetupStep[];
  /** Set once the connection exists. */
  readonly connectionId?: string;
}

/** What the operator ticked. Survives a reload and a login on the platform's own page. */
export interface SetupPlan {
  /** The guide has not been finished yet. */
  readonly guide: boolean;
  /** The step of the guide that is open. */
  readonly step?: SetupStep;
  readonly items: readonly SetupPlanItem[];
  /** Labels come from the marketplace's own service ("Wysyłam z Allegro"). */
  readonly marketplaceLabels: boolean;
}

/** Given to sales spaces in this order, until every one is taken. Neighbours are easy to tell apart. */
export const SALES_SPACE_COLORS = [
  '#3a6fd0',
  '#c98a1b',
  '#7a5cc7',
  '#3f8f5b',
  '#c2416b',
  '#87644a',
  '#1f8a8c',
  '#b45fb0',
  '#7f8a2c',
  '#2f93c8',
  '#b8573b',
  '#5f6b7c',
] as const;

export const SALES_SPACE_COLOR = /^#[0-9a-f]{6}$/;

/** The first colour nobody has; the sales spaces after the last one start again. */
export const nextSalesSpaceColor = (taken: readonly string[]): string =>
  SALES_SPACE_COLORS.find((color) => !taken.includes(color)) ?? SALES_SPACE_COLORS[taken.length % SALES_SPACE_COLORS.length];

export interface SalesSpaceCreateInput {
  readonly name: string;
  readonly skippedSteps?: readonly SetupStep[];
  readonly setupPlan?: SetupPlan | null;
}

export interface SalesSpaceUpdateInput {
  readonly name?: string;
  /** `#rrggbb`, lower case. */
  readonly color?: string;
  readonly skippedSteps?: readonly SetupStep[];
  readonly setupPlan?: SetupPlan | null;
}

/** A carrier contract of one sales space (or of none) that `salesSpaceId` uses as well. */
export interface ConnectionSalesSpaceShare {
  readonly connectionId: string;
  readonly salesSpaceId: string;
}

export const SALES_SPACE_NAME_MAX_LENGTH = 120;
/** A warehouse ticks dozens of accounts, never thousands. */
export const SETUP_PLAN_MAX_ITEMS = 200;

export const isSetupStep = (value: unknown): value is SetupStep =>
  typeof value === 'string' && (SetupStepValues as readonly string[]).includes(value);

/** The form names are compared in: "Sklep  Ani" and "sklep ani" are one name. */
export const salesSpaceNameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');

const PLAN_KEYS = ['guide', 'step', 'items', 'marketplaceLabels'];
const ITEM_KEYS = ['id', 'platformType', 'roles', 'connectionId'];
const ID = /^[A-Za-z0-9-]{1,64}$/;
const PLATFORM = /^[a-z0-9-]{1,64}$/;

/** @throws InvalidSetupPlanError naming the first thing that is wrong, never its value */
export function parseSetupPlan(value: unknown): SetupPlan {
  const plan = record(value, 'setupPlan', PLAN_KEYS);
  if (typeof plan.guide !== 'boolean') throw new InvalidSetupPlanError('guide');
  if (typeof plan.marketplaceLabels !== 'boolean') throw new InvalidSetupPlanError('marketplaceLabels');
  if (plan.step !== undefined && !isSetupStep(plan.step)) throw new InvalidSetupPlanError('step');
  if (!Array.isArray(plan.items) || plan.items.length > SETUP_PLAN_MAX_ITEMS) {
    throw new InvalidSetupPlanError('items');
  }
  const items = plan.items.map((raw: unknown, index): SetupPlanItem => {
    const at = `items.${index}`;
    const item = record(raw, at, ITEM_KEYS);
    if (typeof item.id !== 'string' || !ID.test(item.id)) throw new InvalidSetupPlanError(`${at}.id`);
    if (typeof item.platformType !== 'string' || !PLATFORM.test(item.platformType)) {
      throw new InvalidSetupPlanError(`${at}.platformType`);
    }
    if (!Array.isArray(item.roles) || item.roles.length === 0 || !item.roles.every(isSetupStep)) {
      throw new InvalidSetupPlanError(`${at}.roles`);
    }
    if (item.connectionId !== undefined && (typeof item.connectionId !== 'string' || !ID.test(item.connectionId))) {
      throw new InvalidSetupPlanError(`${at}.connectionId`);
    }
    return {
      id: item.id,
      platformType: item.platformType,
      roles: [...new Set(item.roles)],
      ...(item.connectionId === undefined ? {} : { connectionId: item.connectionId }),
    };
  });
  if (new Set(items.map((item) => item.id)).size !== items.length) {
    throw new InvalidSetupPlanError('items.id');
  }
  return {
    guide: plan.guide,
    ...(plan.step === undefined ? {} : { step: plan.step }),
    items,
    marketplaceLabels: plan.marketplaceLabels,
  };
}

function record(value: unknown, at: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidSetupPlanError(at);
  }
  if (Object.keys(value).some((key) => !keys.includes(key))) {
    throw new InvalidSetupPlanError(`${at}: unknown field`);
  }
  return value as Record<string, unknown>;
}
