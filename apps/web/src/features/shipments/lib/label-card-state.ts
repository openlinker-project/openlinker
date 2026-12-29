/**
 * Label card state resolver
 *
 * The one place that decides which state a shipment label is in, what its badge,
 * rail, facts and callout say and which actions a role may take. The bench card
 * and the order-detail card both read it, so they cannot disagree about the same
 * order. Pure: no hooks, no i18n, only copy keys out.
 *
 * @module apps/web/src/features/shipments/lib
 */
import { isOfficeRole } from '../../../shared/types/card-role.types';
import {
  LabelRailStepValues,
  type CardTone,
  type LabelCardAction,
  type LabelCardCallout,
  type LabelCardFacts,
  type LabelCardInput,
  type LabelCardRail,
  type LabelCardStage,
  type LabelCardState,
  type LabelCardTrackingFact,
} from './label-card-state.types';

const BADGE: Record<LabelCardStage, { tone: CardTone; pulse: boolean }> = {
  none: { tone: 'off', pulse: false },
  pending: { tone: 'wait', pulse: true },
  buying: { tone: 'wait', pulse: true },
  generated: { tone: 'ok', pulse: false },
  dispatched: { tone: 'ok', pulse: true },
  inTransit: { tone: 'ok', pulse: true },
  delivered: { tone: 'ok', pulse: false },
  failed: { tone: 'err', pulse: false },
  cancelled: { tone: 'off', pulse: false },
  doubt: { tone: 'warn', pulse: false },
  shop: { tone: 'off', pulse: false },
  outside: { tone: 'off', pulse: false },
  off: { tone: 'warn', pulse: false },
  unmapped: { tone: 'warn', pulse: false },
  unknown: { tone: 'off', pulse: false },
};

/** Stages that have no shipment lifecycle to draw a rail for. */
const RAILLESS: ReadonlySet<LabelCardStage> = new Set([
  'shop',
  'outside',
  'off',
  'unmapped',
  'unknown',
]);

const HAS_LABEL: ReadonlySet<LabelCardStage> = new Set([
  'generated',
  'dispatched',
  'inTransit',
  'delivered',
]);

const RAIL_AT: Record<LabelCardStage, number> = {
  none: -1,
  pending: 0,
  buying: 0,
  generated: 1,
  failed: 1,
  cancelled: 1,
  doubt: 1,
  dispatched: 2,
  inTransit: 3,
  delivered: 5,
  shop: -1,
  outside: -1,
  off: -1,
  unmapped: -1,
  unknown: -1,
};

function routeStage(input: LabelCardInput): LabelCardStage | null {
  switch (input.routeCase) {
    case 'shop-ships':
      return 'shop';
    case 'carrier-off':
      return 'off';
    case 'no-carrier':
      return 'unmapped';
    case 'buys-label':
    case 'unknown':
      return null;
  }
}

function resolveStage(input: LabelCardInput): LabelCardStage {
  // A void outcome outranks the stored status: an in-doubt void leaves the row
  // `generated`, and reading that as a live label is the one dangerous error.
  if (input.voidOutcome === 'in-doubt') return 'doubt';
  if (input.voidOutcome === 'confirmed') return 'cancelled';

  switch (input.status) {
    case 'unrecognised':
      return 'unknown';
    case 'void-in-doubt':
      return 'doubt';
    case 'cancelled':
      return 'cancelled';
    case 'generated':
      return 'generated';
    case 'dispatched':
      return 'dispatched';
    case 'in-transit':
      return 'inTransit';
    case 'delivered':
      return 'delivered';
    case 'failed':
    case 'pending':
    case 'draft': {
      // On the bench a box the shop ships was never sent to a carrier, so a
      // missing label there is explained by the route, not blamed on a carrier.
      const byRoute = input.surface === 'bench' ? routeStage(input) : null;
      if (byRoute !== null) return byRoute;
      if (input.status === 'failed') return 'failed';
      return input.status === 'pending' ? 'pending' : 'buying';
    }
    case 'absent': {
      if (input.dispatchedOutsideOl) return 'outside';
      return routeStage(input) ?? 'none';
    }
  }
}

function resolveTracking(stage: LabelCardStage): LabelCardTrackingFact {
  if (stage === 'shop') return 'shop-provides';
  if (HAS_LABEL.has(stage) || stage === 'outside') return 'value';
  if (stage === 'buying' || stage === 'pending') return 'after-label';
  return 'none';
}

function resolveFacts(input: LabelCardInput, stage: LabelCardStage): LabelCardFacts {
  const parcelApplies =
    input.parcel !== null &&
    stage !== 'shop' &&
    stage !== 'outside' &&
    stage !== 'unmapped' &&
    stage !== 'unknown';
  const chosenApplies = stage === 'none' || stage === 'buying' || stage === 'pending' || HAS_LABEL.has(stage);
  return {
    carrier: stage === 'shop' ? 'shop' : stage === 'unmapped' ? 'unassigned' : 'connection',
    destination: input.pickupPoint !== null ? 'pickup' : 'address',
    parcel: parcelApplies,
    tracking: resolveTracking(stage),
    handedOver:
      stage === 'delivered' ? 'delivered' : stage === 'dispatched' || stage === 'inTransit' ? 'handed' : null,
    chosenBy: chosenApplies ? (input.fromRule ? 'rule' : 'default') : null,
  };
}

function resolveRail(stage: LabelCardStage): LabelCardRail | null {
  if (RAILLESS.has(stage)) return null;
  const stop: LabelCardRail['stop'] =
    stage === 'failed'
      ? { tone: 'err', key: 'failed' }
      : stage === 'cancelled'
        ? { tone: 'off', key: 'cancelled' }
        : stage === 'doubt'
          ? { tone: 'err', key: 'doubt' }
          : null;
  return { steps: LabelRailStepValues, at: RAIL_AT[stage], stop };
}

const CALLOUT: Partial<Record<LabelCardStage, { tone: CardTone; spinner: boolean }>> = {
  none: { tone: 'off', spinner: false },
  pending: { tone: 'wait', spinner: true },
  buying: { tone: 'wait', spinner: true },
  failed: { tone: 'err', spinner: false },
  cancelled: { tone: 'off', spinner: false },
  doubt: { tone: 'warn', spinner: false },
  shop: { tone: 'off', spinner: false },
  outside: { tone: 'off', spinner: false },
  off: { tone: 'warn', spinner: false },
  unmapped: { tone: 'warn', spinner: false },
  unknown: { tone: 'off', spinner: false },
};

function resolveCallout(input: LabelCardInput, stage: LabelCardStage): LabelCardCallout | null {
  const entry = CALLOUT[stage];
  if (entry === undefined) return null;
  return {
    tone: entry.tone,
    key: stage,
    spinner: entry.spinner,
    // The raw carrier text may embed address fragments: only the office sees it.
    detailVisible: isOfficeRole(input.role),
  };
}

function act(
  id: LabelCardAction['id'],
  emphasis: LabelCardAction['emphasis'] = 'default',
  overflow = false,
): LabelCardAction {
  return { id, emphasis, overflow };
}

function benchActions(input: LabelCardInput, stage: LabelCardStage): LabelCardAction[] {
  if (stage !== 'generated' && stage !== 'dispatched' && stage !== 'inTransit') return [];
  const out: LabelCardAction[] = [act('print', 'primary')];
  // Change size voids and re-buys. The mock keeps it on a closed box too: the box is not done until
  // "Mark as done", and a finished parcel leaves the bench, so there is no closed-and-final state here.
  if (input.role !== 'viewer') out.push(act('changeSize'));
  return out;
}

function panelActions(input: LabelCardInput, stage: LabelCardStage): LabelCardAction[] {
  if (!isOfficeRole(input.role)) return [];
  const admin = input.role === 'admin';
  switch (stage) {
    case 'none':
    case 'cancelled':
      return [act('generate', 'primary')];
    case 'generated':
      return [
        act('print', 'primary'),
        act('markHandedOver'),
        act('download', 'default', true),
        act('changeSize', 'default', true),
        act('void', 'default', true),
      ];
    case 'dispatched':
      return [act('download'), act('voidSent', 'default', true)];
    case 'inTransit':
    case 'delivered':
      return [act('download')];
    case 'failed':
      return [
        act('regenerate', 'primary'),
        ...(input.pickupPoint !== null ? [act('changePickup')] : []),
      ];
    case 'doubt':
      return [act('generateNew')];
    case 'off':
      return admin ? [act('switchOn', 'primary')] : [];
    case 'unmapped':
      return admin ? [act('assignCarrier', 'primary')] : [];
    case 'pending':
    case 'buying':
    case 'shop':
    case 'outside':
    case 'unknown':
      return [];
  }
}

export function resolveLabelCardState(input: LabelCardInput): LabelCardState {
  const stage = resolveStage(input);
  const badge = BADGE[stage];
  return {
    stage,
    badge: { tone: badge.tone, key: stage, pulse: badge.pulse },
    rail: resolveRail(stage),
    facts: resolveFacts(input, stage),
    callout: resolveCallout(input, stage),
    actions: input.surface === 'bench' ? benchActions(input, stage) : panelActions(input, stage),
    hasLabel: HAS_LABEL.has(stage),
    failedWhileOpen: input.surface === 'bench' && stage === 'failed' && !input.closed,
  };
}
