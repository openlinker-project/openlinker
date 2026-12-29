import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import type { SourceOrderPreview } from '../api/sync.api';
import {
  deriveSingleOrderState,
  singleOrderAction,
  singleOrderOutcome,
  sourceOrderStatusKind,
} from './single-order-fetch';

const preview: SourceOrderPreview = {
  connectionId: 'c1',
  reference: 'r',
  externalOrderId: 'r',
  resolvedFrom: 'order-id',
  orderNumber: null,
  status: 'processing',
  paymentStatus: 'paid',
  placedAt: null,
  buyerName: null,
  deliveryMethod: null,
  lines: [],
  total: 0,
  currency: 'PLN',
  internalOrderId: null,
  activeJobId: null,
};

const idle = { data: undefined, error: null, isFetching: false };

describe('deriveSingleOrderState', () => {
  it('is empty until something is pasted', () => {
    expect(deriveSingleOrderState('  ', idle)).toEqual({ kind: 'empty' });
  });

  it('is checking while the preview loads', () => {
    expect(deriveSingleOrderState('r', { ...idle, isFetching: true })).toEqual({ kind: 'checking' });
  });

  it('reads only SOURCE_ORDER_NOT_FOUND as not found', () => {
    const notFound = new ApiError('x', 404, { code: 'SOURCE_ORDER_NOT_FOUND' });
    expect(deriveSingleOrderState('r', { ...idle, error: notFound }).kind).toBe('notFound');
  });

  it('reads a source error as could-not-check, never as not found', () => {
    const failed = new ApiError('x', 502, { code: 'SOURCE_ORDER_LOOKUP_FAILED' });
    expect(deriveSingleOrderState('r', { ...idle, error: failed }).kind).toBe('lookupFailed');
    expect(deriveSingleOrderState('r', { ...idle, error: new Error('network') }).kind).toBe('lookupFailed');
  });

  it('is in progress when the source order already has a queued fetch', () => {
    const state = deriveSingleOrderState('r', { ...idle, data: { ...preview, activeJobId: 'j1' } });
    expect(state.kind).toBe('inProgress');
  });

  it('is ready with a preview', () => {
    expect(deriveSingleOrderState('r', { ...idle, data: preview }).kind).toBe('ready');
  });
});

describe('sourceOrderStatusKind', () => {
  it('maps cancelled, awaiting payment and paid', () => {
    expect(sourceOrderStatusKind({ ...preview, status: 'cancelled' })).toBe('cancelled');
    expect(sourceOrderStatusKind({ ...preview, status: 'pending', paymentStatus: null })).toBe('awaitingPayment');
    expect(sourceOrderStatusKind(preview)).toBe('paid');
  });

  it('shows no badge for a status it does not know', () => {
    expect(sourceOrderStatusKind({ ...preview, status: 'shipped', paymentStatus: null })).toBeNull();
  });
});

describe('singleOrderOutcome', () => {
  it('adds a new order and updates an existing one', () => {
    expect(singleOrderOutcome(preview)).toBe('add');
    expect(singleOrderOutcome({ ...preview, internalOrderId: 'ol_1' })).toBe('update');
  });

  it('says a cancelled order is fetched as cancelled', () => {
    expect(singleOrderOutcome({ ...preview, status: 'cancelled' })).toBe('cancelledAdd');
    expect(singleOrderOutcome({ ...preview, status: 'cancelled', internalOrderId: 'ol_1' })).toBe('cancelledUpdate');
  });
});

describe('singleOrderAction', () => {
  it('allows fetching a ready order and names a re-fetch', () => {
    expect(singleOrderAction({ kind: 'ready', preview })).toEqual({ action: 'fetch', enabled: true });
    expect(singleOrderAction({ kind: 'ready', preview: { ...preview, internalOrderId: 'ol_1' } })).toEqual({
      action: 'fetchAgain',
      enabled: true,
    });
  });

  it('offers fetch-anyway when the source could not be asked', () => {
    expect(singleOrderAction({ kind: 'lookupFailed' })).toEqual({ action: 'fetchAnyway', enabled: true });
  });

  it('blocks not found, in progress, empty and checking', () => {
    expect(singleOrderAction({ kind: 'notFound' }).enabled).toBe(false);
    expect(singleOrderAction({ kind: 'inProgress', preview }).enabled).toBe(false);
    expect(singleOrderAction({ kind: 'empty' }).enabled).toBe(false);
    expect(singleOrderAction({ kind: 'checking' }).enabled).toBe(false);
  });
});
