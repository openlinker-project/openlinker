import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { getMessages } from '../../../shared/i18n';
import { ShippingNoticeList } from './shipping-notice-list';

const noticeCopy = getMessages('orders').shippingNotice;
import type { ShippingNoticeRow } from './shipping-notice-list.types';

const AT = '2026-11-30T10:05:00.000Z';
const source = (state: ShippingNoticeRow['state'], extra: Partial<ShippingNoticeRow> = {}): ShippingNoticeRow => ({
  connectionId: 'chan',
  role: 'source',
  state,
  at: AT,
  ...extra,
});
const mirror = (state: ShippingNoticeRow['state'], extra: Partial<ShippingNoticeRow> = {}): ShippingNoticeRow => ({
  connectionId: 'shop',
  role: 'mirror',
  state,
  at: AT,
  ...extra,
});

function show(rows: ShippingNoticeRow[], showErrorDetail = true): void {
  renderWithProviders(<ShippingNoticeList entries={rows} showErrorDetail={showErrorDetail} />);
}

describe('ShippingNoticeList', () => {
  afterEach(cleanup);

  it('should show the before-close lead and role lines, and no outcome, before anything is stored', () => {
    show([source(null), mirror(null)]);
    expect(screen.getByText('Shipping notice')).toBeInTheDocument();
    expect(screen.getByText(noticeCopy.leadBefore)).toBeInTheDocument();
    expect(screen.getByText(/with the tracking number if there is a label/)).toBeInTheDocument();
    expect(screen.getByText(/on the order copy in the shop/)).toBeInTheDocument();
    expect(screen.queryByText('sending…')).toBeNull();
  });

  it('should say the notice waits for the label when the closed box has none (#4659)', () => {
    renderWithProviders(
      <ShippingNoticeList entries={[source(null)]} showErrorDetail={false} awaitingLabel />
    );
    expect(screen.getByText(noticeCopy.leadAwaitingLabel)).toBeInTheDocument();
    expect(screen.queryByText(noticeCopy.leadBefore)).toBeNull();
  });

  it.each([
    ['pending', 'sending…'],
    ['rejected', 'rejected'],
    ['retry', 'could not reach it · retries automatically'],
    ['stale', 'no answer recorded · status unknown'],
    ['unsupported', 'does not accept shipping notices'],
  ] as const)('should render the %s outcome', (state, text) => {
    show([mirror(state)]);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('should render an accepted outcome with its time', () => {
    show([mirror('ok')]);
    expect(screen.getByText(/accepted ✓ \d/)).toBeInTheDocument();
  });

  it('should name what an accepted notice still lacks, once per kind of gap (#4448)', () => {
    show([source('ok'), mirror('ok', { warning: 'carrier-not-mapped' }), mirror('ok', { connectionId: 'shop2', warning: 'carrier-not-mapped' })]);
    expect(screen.getAllByTestId('shipping-notice-warning')).toHaveLength(1);
    expect(screen.getByText(noticeCopy.warnings['carrier-not-mapped'])).toBeInTheDocument();
  });

  it('should show no warning line for a plain accepted notice', () => {
    show([source('ok'), mirror('ok')]);
    expect(screen.queryByTestId('shipping-notice-warning')).toBeNull();
  });

  it('should never say nothing needs doing above a refusal (#4464)', () => {
    show([source('ok'), mirror('rejected')]);
    expect(screen.getByText(noticeCopy.leadMirrorRejected)).toBeInTheDocument();
    expect(screen.queryByText(noticeCopy.leadAfter)).toBeNull();
  });

  it('should switch the lead after close and for an unsupported source', () => {
    show([source('ok'), mirror('ok')]);
    expect(screen.getByText(noticeCopy.leadAfter)).toBeInTheDocument();
    cleanup();
    show([source('unsupported')]);
    expect(screen.getByText(noticeCopy.leadUnsupported)).toBeInTheDocument();
  });

  it('should explain a rejected source and a rejected shop copy, with the error text only when allowed', () => {
    show([source('rejected', { errorDetail: 'Allegro 422: lineItems' }), mirror('rejected')]);
    expect(screen.getByText(noticeCopy.leadSourceRejected)).toBeInTheDocument();
    expect(screen.getByText(noticeCopy.fineSourceRejected)).toBeInTheDocument();
    expect(screen.getByText(/The shop did not accept the shipping notice\. The parcel is packed/)).toBeInTheDocument();
    expect(screen.getByText('Allegro 422: lineItems')).toBeInTheDocument();
    cleanup();
    show([source('rejected', { errorDetail: 'Allegro 422: lineItems' })], false);
    expect(screen.queryByText('Allegro 422: lineItems')).toBeNull();
  });

  it('should say a channel waits for the parcel, next to one already told (#4465)', () => {
    show([source('ok'), mirror('awaiting-handover')]);
    expect(screen.getByText(noticeCopy.states['awaiting-handover'])).toBeInTheDocument();
    expect(screen.getByText(noticeCopy.leadAwaitingHandover)).toBeInTheDocument();
    expect(screen.getByText(noticeCopy.fineAwaitingHandover)).toBeInTheDocument();
  });

  it('should show a refused status apart from the tracking number, with a link to the channel (#4465)', () => {
    show([source('ok', { warning: 'status-not-changed' }), mirror('ok')]);
    expect(screen.getByText(noticeCopy.states.statusNotChanged)).toBeInTheDocument();
    expect(screen.getByTestId('shipping-notice-status-refused')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: noticeCopy.pickOtherStatus })).toHaveAttribute(
      'href',
      '/connections/chan/edit',
    );
    expect(screen.queryByTestId('shipping-notice-warning')).toBeNull();
  });
});

describe('ShippingNoticeList for a channel that finds the parcel by itself (#4692)', () => {
  afterEach(cleanup);

  const REASON =
    "InPost does not show this parcel. Labels link only when they are bought through InPost with the order's own email.";

  async function showInpost(row: ShippingNoticeRow): Promise<void> {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          { ...sampleConnection, id: 'chan', name: 'InPost store', platformType: 'inpost-vonhalsky' },
        ]),
      },
    });
    renderWithProviders(<ShippingNoticeList entries={[row]} showErrorDetail />, { apiClient });
    await screen.findByText(noticeCopy.roleParcelLink);
  }

  it('should say that the channel does not show the parcel, and why', async () => {
    await showInpost(source('not-linked'));
    expect(screen.getByText(noticeCopy.states['not-linked'])).toBeInTheDocument();
    expect(screen.getByTestId('shipping-notice-not-linked')).toHaveTextContent(REASON);
  });

  it('should show a linked parcel without the reason', async () => {
    await showInpost(source('linked'));
    expect(screen.getByText(noticeCopy.states.linked)).toBeInTheDocument();
    expect(screen.queryByTestId('shipping-notice-not-linked')).toBeNull();
  });

  it.each(['unsupported', 'awaiting-handover', null] as const)(
    'should not ask the seller to act on the channel for a relay outcome (%s)',
    async (state) => {
      await showInpost(source(state));
      expect(screen.getByText(noticeCopy.leadParcelLink)).toBeInTheDocument();
      expect(screen.queryByText(noticeCopy.leadUnsupported)).toBeNull();
      expect(screen.queryByText(noticeCopy.fineAwaitingHandover)).toBeNull();
      expect(screen.queryByText(noticeCopy.states.unsupported)).toBeNull();
    },
  );

  it('should give a general reason while the platform is unknown', () => {
    show([source('not-linked')]);
    expect(screen.getByText(noticeCopy.fineNotLinked)).toBeInTheDocument();
  });
});
