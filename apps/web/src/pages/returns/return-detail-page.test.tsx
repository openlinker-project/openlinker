import { cleanup, screen, waitFor, within, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { getMessages } from '../../shared/i18n';
import { ApiError } from '../../shared/api/api-error';
import {
  ReturnDetailUnreadableError,
  type ReturnDetail,
  type ReturnLine,
} from '../../features/returns';
import { ReturnDetailPage } from './return-detail-page';
import type { Connection } from '../../features/connections/api/connections.types';

const RETURNS_COPY = getMessages('returns');
const MATCH_RETURN_DIALOG_COPY = RETURNS_COPY.matchReturnDialog;
const RETURN_ACTIVITY_COPY = RETURNS_COPY.activity;
const RETURN_ORPHAN_BANNER_COPY = RETURNS_COPY.detail.orphanBanner;

const RETURN_ID = 'ol_return_aaaaaaaa1111';

function makeConnection(): Connection {
  return {
    id: 'conn_1',
    name: 'Allegro Main',
    platformType: 'allegro',
    status: 'active',
    config: {},
    credentialsBacked: true,
    enabledCapabilities: [],
    supportedCapabilities: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeLine(overrides: Partial<ReturnLine> = {}): ReturnLine {
  return {
    id: 'ol_line_1',
    lineIndex: 0,
    externalLineId: 'L-1',
    resolvedOrderLineId: null,
    offerId: null,
    sku: 'SKU-1',
    name: 'Blue shirt',
    reason: 'withdrawal',
    quantityAdvised: 2,
    quantityReceived: 0,
    quantityRestocked: 0,
    quantityScrapped: 0,
    custodyState: 'advised',
    moneyState: 'pending',
    disposition: null,
    receivedAt: null,
    disposedAt: null,
    note: null,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<ReturnDetail> = {}): ReturnDetail {
  return {
    id: RETURN_ID,
    counters: {
      lineCount: 1,
      notReturnedLineCount: 0,
      quantityAdvised: 5,
      notReturnedQuantityAdvised: 0,
      quantityReceived: 0,
      quantityRestocked: 0,
      quantityScrapped: 0,
    },
    sourceConnectionId: 'conn_1',
    externalReturnId: 'RET-1',
    internalOrderId: 'ol_order_bbbbbbbb2222',
    externalOrderId: 'ORD-1',
    origin: 'source_ingested',
    bucket: 'attributed',
    rawStatus: 'COMMISSION_REFUND_CLAIMED',
    openedAt: '2026-01-01T00:00:00.000Z',
    authorizedAt: null,
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lines: [makeLine()],
    droppedLineCount: 0,
    declineAvailability: { supported: true, reason: null },
    authorizeAvailability: { supported: false, reason: 'source-declares-no-authorize' },
    restockBlocked: null,
    restockBlocks: [],
    restockAttestations: [],
    refunds: [],
    orderCurrency: 'PLN',
    restockTargets: {
      ol_line_1: {
        status: 'resolved',
        connectionId: 'conn_master',
        connectionName: 'Warehouse PrestaShop',
        candidateCount: null,
      },
    },
    ...overrides,
  };
}

interface SetupOptions {
  detail?: ReturnDetail;
  getError?: unknown;
  declineFn?: Mock;
  getFn?: Mock;
  receiveLine?: Mock;
  disposeLine?: Mock;
  getCorrectionProposal?: Mock;
  listReturnEventsForReturn?: Mock;
  authorizeFn?: Mock;
  authenticated?: boolean;
  /** Open "Szczegóły i historia" (default), where the older panels live (#4624). */
  details?: boolean;
}

interface SetupResult extends RenderResult {
  getFn: Mock;
  declineFn: Mock;
  receiveLine: Mock;
  disposeLine: Mock;
}

function setup(options: SetupOptions = {}): SetupResult {
  const getFn =
    options.getFn ??
    (options.getError !== undefined
      ? vi.fn().mockRejectedValue(options.getError)
      : vi.fn().mockResolvedValue(options.detail ?? makeDetail()));
  const declineFn = options.declineFn ?? vi.fn();

  const receiveLine = options.receiveLine ?? vi.fn().mockResolvedValue({ line: {}, eventId: 'e1' });
  const disposeLine =
    options.disposeLine ??
    vi.fn().mockResolvedValue({ line: {}, eventId: 'e2', restockBlocked: null });

  const apiClient = createMockApiClient({
    returns: {
      get: getFn,
      decline: declineFn,
      authorize: options.authorizeFn ?? vi.fn().mockResolvedValue({ outcome: 'authorized' }),
      receiveLine,
      disposeLine,
      getCorrectionProposal:
        options.getCorrectionProposal ??
        vi.fn().mockResolvedValue({ outcome: 'no-invoice', proposal: null }),
      listReturnEventsForReturn:
        options.listReturnEventsForReturn ?? vi.fn().mockResolvedValue([]),
    },
    connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
  });

  const result = renderWithProviders(
    <Routes>
      <Route path="/returns/:returnId" element={<ReturnDetailPage />} />
    </Routes>,
    {
      apiClient,
      route: `/returns/${RETURN_ID}${options.details === false ? '' : '?details=1'}`,
      ...(options.authenticated === false
        ? {}
        : { sessionAdapter: createAuthenticatedSessionAdapter() }),
    },
  );

  return { ...result, getFn, declineFn, receiveLine, disposeLine };
}

describe('ReturnDetailPage', () => {
  afterEach(cleanup);

  describe('the source status', () => {
    it('should render the raw status verbatim, attributed to the channel', async () => {
      setup();

      // Verbatim: the exact string the channel sent, with the channel's own
      // name as the attribution — never re-labelled into OL vocabulary.
      expect(
        await screen.findByText(/Allegro Main: COMMISSION_REFUND_CLAIMED/),
      ).toBeInTheDocument();
    });

    it('should say the status was not reported when the channel sent none', async () => {
      setup({ detail: makeDetail({ rawStatus: null }) });

      expect(await screen.findByText('Not reported')).toBeInTheDocument();
    });
  });

  describe('lines', () => {
    it('should state that a line could not be matched rather than rendering a blank', async () => {
      setup();

      expect(await screen.findByText('Not matched to an order line')).toBeInTheDocument();
    });

    it('should keep a matched order line quiet, never printing its internal id', async () => {
      setup({ detail: makeDetail({ lines: [makeLine({ resolvedOrderLineId: 'line-7' })] }) });

      expect((await screen.findAllByText('Blue shirt')).length).toBeGreaterThan(0);
      expect(screen.queryByText('line-7')).not.toBeInTheDocument();
      expect(screen.queryByText('Not matched to an order line')).not.toBeInTheDocument();
    });

    it('should report lines this build could not read', async () => {
      setup({ detail: makeDetail({ droppedLineCount: 2 }) });

      expect(
        await screen.findByText('2 lines of this return could not be read and are not shown.'),
      ).toBeInTheDocument();
    });
  });

  describe('orphan returns', () => {
    it('should render the orphan banner and disable the decline action with its reason', async () => {
      setup({
        detail: makeDetail({ bucket: 'orphan', internalOrderId: null }),
      });

      expect(
        await screen.findByText(RETURN_ORPHAN_BANNER_COPY.title),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/not matched to an order, so nothing can be sent to the channel/),
      ).toBeInTheDocument();
      // Visible AND disabled — a missing button is indistinguishable from a bug.
      expect(screen.getByRole('button', { name: 'Decline return' })).toBeDisabled();
    });

    it('should open the match dialog from the orphan banner (#3078/#3085)', async () => {
      setup({
        detail: makeDetail({ bucket: 'orphan', internalOrderId: null }),
        details: false,
      });

      await userEvent.click(
        await screen.findByRole('button', { name: RETURN_ORPHAN_BANNER_COPY.matchAction }),
      );

      expect(await screen.findByText(MATCH_RETURN_DIALOG_COPY.title)).toBeInTheDocument();
    });

    it('should hide the match action entirely for a session with no write access (tech-lead review on #3285)', async () => {
      // The same `orders:write` permission `POST /returns/:returnId/match-order`
      // enforces server-side — pins the gate the way `return-decline-action.tsx`'s
      // own "hide the action entirely for a session with no write access" test
      // does, so a future refactor that drops `writeAccess.visible ?` stays red.
      setup({
        detail: makeDetail({ bucket: 'orphan', internalOrderId: null }),
        authenticated: false,
      });

      await screen.findByText(RETURN_ORPHAN_BANNER_COPY.title);
      expect(
        screen.queryByRole('button', { name: RETURN_ORPHAN_BANNER_COPY.matchAction }),
      ).not.toBeInTheDocument();
    });
  });

  describe('failure branches', () => {
    it('should render a not-found state for a 404, not an error state', async () => {
      setup({ getError: new ApiError('nope', 404, {}) });

      // The page title and the empty state carry the same words on purpose —
      // the heading orients, the state explains — so both are expected here.
      expect(await screen.findAllByText('Return not found')).toHaveLength(2);
      expect(
        screen.getByText('This return does not exist, or it has been removed.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('should distinguish an unreadable record from a failed request', async () => {
      setup({ getError: new ReturnDetailUnreadableError(RETURN_ID) });

      expect(await screen.findByText('Return could not be read')).toBeInTheDocument();
    });

    it('should render the shared loading primitive, not a blank div, while fetching', async () => {
      // `panel-skeleton` had no CSS rule anywhere, so the loading state was an
      // empty unstyled div: a blank page for a sighted operator, with only
      // `aria-busy` for assistive tech.
      setup({ getFn: vi.fn().mockReturnValue(new Promise(() => undefined)) });

      expect(await screen.findByText('Loading return…')).toBeInTheDocument();
      expect(screen.getByText('Fetching this return and its lines.')).toBeInTheDocument();
    });

    it('should render the error state with a retry for any other failure', async () => {
      setup({ getError: new ApiError('offline', 0, {}) });

      expect(await screen.findByText('Unable to load return')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });
  });

  describe('the decline action', () => {
    it('should require a confirm and send exactly one request on a double submit', async () => {
      const user = userEvent.setup();
      let resolveDecline: ((value: unknown) => void) | undefined;
      const declineFn = vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveDecline = resolve;
        }),
      );

      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      // Nothing is sent by opening the dialog — the confirm is the action.
      expect(declineFn).not.toHaveBeenCalled();

      await user.type(screen.getByLabelText('Justification'), 'Worn collar');
      const send = screen.getByRole('button', { name: 'Refuse refund' });
      await user.click(send);
      await user.click(send);

      expect(declineFn).toHaveBeenCalledTimes(1);
      resolveDecline?.({
        outcome: 'decline-sent',
        changeId: 'chg-1',
        declinedAt: null,
        refusalReason: null,
      });
    });

    it('should refuse to submit without a justification (#4624)', async () => {
      const user = userEvent.setup();
      const declineFn = vi.fn();
      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      await user.click(screen.getByRole('button', { name: 'Refuse refund' }));

      expect(declineFn).not.toHaveBeenCalled();
      expect(screen.getByText('Tell the buyer why you refuse.')).toBeInTheDocument();
    });

    it('should send the chosen reason, never a channel code (#4624)', async () => {
      const user = userEvent.setup();
      const declineFn = vi.fn().mockResolvedValue({ outcome: 'decline-sent', changeId: 'c', declinedAt: null, refusalReason: null });
      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      await user.click(screen.getByLabelText('Return period has ended'));
      await user.type(screen.getByLabelText('Justification'), 'Sent after 30 days');
      await user.click(screen.getByRole('button', { name: 'Refuse refund' }));

      await waitFor(() => {
        expect(declineFn).toHaveBeenCalledWith(RETURN_ID, { reason: 'late', comment: 'Sent after 30 days' });
      });
    });

    it('should never display a decline-sent outcome as declined', async () => {
      const user = userEvent.setup();
      const declineFn = vi.fn().mockResolvedValue({
        outcome: 'decline-sent',
        changeId: 'chg-1',
        declinedAt: null,
        refusalReason: null,
      });

      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      await user.type(screen.getByLabelText('Justification'), 'Worn collar');
      await user.click(screen.getByRole('button', { name: 'Refuse refund' }));

      expect(await screen.findByText('Decline sent')).toBeInTheDocument();
      expect(
        screen.getByText(/has the request and has not yet reported the outcome/),
      ).toBeInTheDocument();
      // The header keeps stating the record: no decline instant, no Declined badge.
      expect(screen.queryByText('Declined')).not.toBeInTheDocument();
    });

    it("should render the channel's own words when it refuses", async () => {
      const user = userEvent.setup();
      const declineFn = vi.fn().mockResolvedValue({
        outcome: 'refused',
        changeId: 'chg-1',
        declinedAt: null,
        refusalReason: 'Rejection window has closed',
      });

      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      await user.type(screen.getByLabelText('Justification'), 'Worn collar');
      await user.click(screen.getByRole('button', { name: 'Refuse refund' }));

      expect(await screen.findByText('The channel refused the request')).toBeInTheDocument();
      expect(screen.getByText('Rejection window has closed')).toBeInTheDocument();
    });

    it('should name the blocked trigger from the error body on a 409', async () => {
      const user = userEvent.setup();
      const declineFn = vi
        .fn()
        .mockRejectedValue(
          new ApiError('not attributed', 409, {
            code: 'RETURN_NOT_ATTRIBUTED',
            params: { trigger: 'decline' },
          })
        );

      setup({ declineFn });

      await user.click(await screen.findByRole('button', { name: 'Decline return' }));
      await user.type(screen.getByLabelText('Justification'), 'Worn collar');
      await user.click(screen.getByRole('button', { name: 'Refuse refund' }));

      await waitFor(() => {
        expect(screen.getByText(getMessages('errors').codes.RETURN_NOT_ATTRIBUTED)).toBeInTheDocument();
      });
      // The dialog stays open so the operator keeps what they typed.
      expect(screen.getByLabelText('Justification')).toHaveValue('Worn collar');
    });

    it('should offer Accept on a channel request the channel can approve, naming the channel (#4624)', async () => {
      const user = userEvent.setup();
      const authorizeFn = vi.fn().mockResolvedValue({ outcome: 'authorized' });
      setup({
        authorizeFn,
        detail: makeDetail({ authorizeAvailability: { supported: true, reason: null } }),
      });

      await user.click(await screen.findByRole('button', { name: 'Accept' }));
      expect(
        screen.getByText('Allegro Main gets the acceptance and e-mails the buyer the return instructions.')
      ).toBeInTheDocument();
      await user.click(within(screen.getAllByRole('dialog').at(-1) as HTMLElement).getByRole('button', { name: 'Accept' }));
      await waitFor(() => {
        expect(authorizeFn).toHaveBeenCalledWith(RETURN_ID);
      });
    });

    it('should show the channel answer when it refuses the acceptance (#4624)', async () => {
      const user = userEvent.setup();
      const authorizeFn = vi.fn().mockRejectedValue(
        new ApiError('refused', 409, {
          code: 'RETURN_AUTHORIZE_REFUSED',
          reason: 'source-refused',
          providerMessage: 'Return is not in a requested state',
        })
      );
      setup({
        authorizeFn,
        detail: makeDetail({ authorizeAvailability: { supported: true, reason: null } }),
      });

      await user.click(await screen.findByRole('button', { name: 'Accept' }));
      await user.click(within(screen.getAllByRole('dialog').at(-1) as HTMLElement).getByRole('button', { name: 'Accept' }));
      expect(await screen.findByText('Return is not in a requested state')).toBeInTheDocument();
    });

    it('should not offer Accept where the channel takes no approval', async () => {
      setup();

      await screen.findByRole('button', { name: 'Decline return' });
      expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    });

    it('should explain an unsupported source instead of offering the action', async () => {
      setup({
        detail: makeDetail({
          declineAvailability: { supported: false, reason: 'source-declares-no-decline' },
        }),
      });

      expect(
        await screen.findByText(/takes no refusal over its API/),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Decline return' })).toBeDisabled();
    });

    it('should explain a missing channel reference distinctly from an unsupported channel', async () => {
      setup({
        detail: makeDetail({
          declineAvailability: { supported: false, reason: 'no-source-return-id' },
        }),
      });

      expect(await screen.findByText(/does not know about it/)).toBeInTheDocument();
    });

    it('should hold the action back when the reason is one this build does not recognise', async () => {
      setup({
        detail: makeDetail({
          declineAvailability: { supported: false, reason: 'some-future-reason' },
        }),
      });

      expect(
        await screen.findByText(/unclear whether this channel accepts a refusal/),
      ).toBeInTheDocument();
    });

    it('should hide the action entirely for a session with no write access', async () => {
      setup({ authenticated: false });

      // The permission axis is the house policy (hidden for a plain
      // unauthorized session), distinct from the record's own state.
      expect(await screen.findByText(/Allegro Main: COMMISSION_REFUND_CLAIMED/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Decline return' })).not.toBeInTheDocument();
    });
  });

  describe('money and proposal panels (#2382)', () => {
    it('should render a recorded refund, attributed so it never implies OL moved money', async () => {
      setup({
        detail: makeDetail({
          refunds: [
            {
              id: 'ref-1',
              amount: '25.00',
              currency: 'PLN',
              reason: 'withdrawal',
              note: null,
              recordedAt: '2026-08-20T10:00:00.000Z',
              executedBy: 'operator_out_of_band',
            },
          ],
        }),
      });

      expect((await screen.findAllByText(/25[.,]00/)).length).toBeGreaterThan(0);
      // The honesty device: OpenLinker ships no refund write.
      expect(
        screen.getByText(/OpenLinker did not move the money/),
      ).toBeInTheDocument();
    });

    it('should offer no refund control on an orphan, and say why', async () => {
      setup({ detail: makeDetail({ bucket: 'orphan', internalOrderId: null }) });

      expect(
        await screen.findByText(/not matched to an order, so a refund cannot be recorded/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Confirm refund' }),
      ).not.toBeInTheDocument();
    });

    it('should MOUNT the proposal panel — a tested component nobody can reach is dead code', async () => {
      setup({
        getCorrectionProposal: vi
          .fn()
          .mockResolvedValue({ outcome: 'no-invoice', proposal: null }),
      });

      expect(await screen.findByText(/No invoice has been issued/)).toBeInTheDocument();
    });

    it('should NOT ask for a proposal on an orphan — the route answers 409', async () => {
      const getCorrectionProposal = vi.fn();
      setup({
        detail: makeDetail({ bucket: 'orphan', internalOrderId: null }),
        getCorrectionProposal,
      });

      expect(await screen.findByText('What came back')).toBeInTheDocument();
      expect(getCorrectionProposal).not.toHaveBeenCalled();
    });

    it('should keep the correction section in place for an orphan (#3094) — a fixed message, not a dead anchor', async () => {
      setup({ detail: makeDetail({ bucket: 'orphan', internalOrderId: null }) });

      expect(
        await screen.findByText(
          'No credit note is prepared for an unmatched return. Match it to an order first.',
        ),
      ).toBeInTheDocument();
    });

    it('should mount the correction section for a non-orphan return, reachable via #correction (#3094)', async () => {
      setup({
        getCorrectionProposal: vi.fn().mockResolvedValue({ outcome: 'no-invoice', proposal: null }),
      });

      const heading = await screen.findByText('Corrective invoice');
      expect(heading.closest('section')).toHaveAttribute('id', 'correction');
    });
  });

  describe('restock-blocked surfacing (#2381)', () => {
    it('should render the persistent notice from the SERVER READ, not a mutation response', async () => {
      setup({
        detail: makeDetail({
          lines: [makeLine({ quantityReceived: 2, custodyState: 'received' })],
          restockBlocks: [
            {
              eventId: 'evt-1',
              returnLineId: 'ol_line_1',
              quantity: 2,
              sku: 'SKU-1',
              reason: 'master-refused',
              detail: null,
              connectionId: 'conn-master',
              connectionName: 'Warehouse PrestaShop',
              state: 'blocked',
            },
          ],
        }),
      });

      // Nothing was clicked in this test. The notice is present purely because
      // the read reported it, which is what makes it survive a reload — the
      // property spec § 5.4 requires and #2380's session state could not give.
      expect(await screen.findByText('Stock was not added.')).toBeInTheDocument();
      // Named in the body, the remedy and the Open action — all three are
      // deliberate, so assert presence rather than uniqueness.
      expect(screen.getAllByText(/Warehouse PrestaShop/).length).toBeGreaterThan(0);
    });

    it('should render the attested row, and no alarm, once handled', async () => {
      setup({
        detail: makeDetail({
          lines: [makeLine({ quantityReceived: 2, custodyState: 'received' })],
          restockBlocks: [],
          restockAttestations: [
            {
              eventId: 'evt-a',
              returnLineId: 'ol_line_1',
              quantity: 2,
              actorUserId: 'someone',
              occurredAt: '2026-08-20T10:00:00.000Z',
              note: null,
            },
          ],
        }),
      });

      expect(
        await screen.findByText(/OpenLinker did not change your stock/),
      ).toBeInTheDocument();
      // A resolution that leaves the alarm ringing trains the operator to ignore
      // the alarm; one that leaves no trace trains them to distrust the click.
      expect(screen.queryByText('Stock was not added.')).not.toBeInTheDocument();
    });

    it('should never render blocked units as restocked — the acceptance criterion', async () => {
      setup({
        detail: makeDetail({
          lines: [
            makeLine({ quantityAdvised: 2, quantityReceived: 2, quantityRestocked: 0, custodyState: 'received' }),
          ],
          restockBlocks: [
            {
              eventId: 'evt-1',
              returnLineId: 'ol_line_1',
              quantity: 2,
              sku: 'SKU-1',
              reason: 'master-refused',
              detail: null,
              connectionId: 'conn-master',
              connectionName: 'Warehouse PrestaShop',
              state: 'blocked',
            },
          ],
        }),
      });

      expect(await screen.findByText('What came back')).toBeInTheDocument();
      // The units are counted as RECEIVED and nowhere reported as restocked —
      // the counter column and every rendered string agree on that.
      expect(document.body.textContent).not.toMatch(/2 restocked/i);
    });
  });

  describe('the receive flow (#2380)', () => {
    it('should NOT record anything until the bulk pre-fill is explicitly confirmed', async () => {
      const user = userEvent.setup();
      const { receiveLine } = setup();

      await user.click(await screen.findByRole('button', { name: 'Receive all as advised' }));

      // The dialog is open and nothing has been recorded yet. This is the whole
      // point of the confirm: it records real arrivals on every outstanding
      // line, and that is not undoable from this screen.
      expect(
        await screen.findByText('Record every line as fully arrived?'),
      ).toBeInTheDocument();
      expect(receiveLine).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Record all arrivals' }));

      await waitFor(() => expect(receiveLine).toHaveBeenCalledTimes(1));
      // The full outstanding quantity, which is what "as advised" means.
      expect(receiveLine).toHaveBeenCalledWith(
        RETURN_ID,
        'ol_line_1',
        expect.objectContaining({ quantity: 2 }),
      );
    });

    it('should record nothing when the confirm is dismissed', async () => {
      const user = userEvent.setup();
      const { receiveLine } = setup();

      await user.click(await screen.findByRole('button', { name: 'Receive all as advised' }));
      await user.click(await screen.findByRole('button', { name: 'Go back' }));

      expect(receiveLine).not.toHaveBeenCalled();
    });

    it('should offer no bulk action when every line has already arrived', async () => {
      setup({
        detail: makeDetail({
          lines: [makeLine({ quantityReceived: 2, custodyState: 'received' })],
        }),
      });

      expect(await screen.findByText("What came back")).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Receive all as advised' }),
      ).not.toBeInTheDocument();
    });

    it('should offer no inline custody flow to a session without write access', async () => {
      setup({ authenticated: false });

      expect(await screen.findByText("What came back")).toBeInTheDocument();
      // No expander onto controls the session cannot use.
      expect(
        screen.queryByRole('button', { name: 'Receive all as advised' }),
      ).not.toBeInTheDocument();
    });
  });

  /**
   * #2646 — the activity timeline. These assert MOUNTING (docs/lessons.md
   * § "is this MOUNTED?"): a component test renders the component itself and
   * can only prove a counterfactual. They are the reason the panel is reachable
   * at all.
   */
  describe('the activity timeline (#2646)', () => {
    it('should render the activity panel on the page, keyed on the RETURN', async () => {
      const listReturnEventsForReturn = vi.fn().mockResolvedValue([
        {
          id: 'ev-1',
          source: 'custody_act',
          kind: 'receive',
          occurredAt: '2026-01-02T10:00:00.000Z',
          returnId: RETURN_ID,
          externalReturnId: 'RET-1',
          returnOrigin: 'source_ingested',
          sourceConnectionName: 'Allegro Main',
          actorUserId: null,
          quantity: 2,
          restockState: null,
          disposition: null,
          refundExecutedBy: null,
          amount: null,
          currency: null,
        },
      ]);

      setup({ listReturnEventsForReturn });

      expect(await screen.findByText('Return received')).toBeInTheDocument();
      expect(listReturnEventsForReturn).toHaveBeenCalledWith(RETURN_ID);
    });

    it('should render the timeline for an ORPHAN return, which has no order', async () => {
      // The whole reason this read is keyed on the return: an orphan has no
      // `internalOrderId`, so the order-scoped read could never serve it.
      const listReturnEventsForReturn = vi.fn().mockResolvedValue([
        {
          id: `${RETURN_ID}:matched`,
          source: 'record_status',
          kind: 'matched',
          occurredAt: '2026-01-03T10:00:00.000Z',
          returnId: RETURN_ID,
          externalReturnId: 'RET-1',
          returnOrigin: 'source_ingested',
          sourceConnectionName: 'Allegro Main',
          actorUserId: 'user-other',
          quantity: null,
          restockState: null,
          disposition: null,
          refundExecutedBy: null,
          amount: null,
          currency: null,
        },
      ]);

      setup({
        detail: makeDetail({ internalOrderId: null, bucket: 'orphan' }),
        listReturnEventsForReturn,
      });

      // #2372's AC2: the orphan-match entry renders.
      expect(await screen.findByText('Matched to an order')).toBeInTheDocument();
      expect(listReturnEventsForReturn).toHaveBeenCalledWith(RETURN_ID);
    });

    it('should render a FAILED read as a failure, never as an empty history', async () => {
      setup({
        listReturnEventsForReturn: vi.fn().mockRejectedValue(new Error('unreadable')),
      });

      expect(await screen.findByText(RETURN_ACTIVITY_COPY.errorTitle)).toBeInTheDocument();
      expect(screen.queryByText(RETURN_ACTIVITY_COPY.emptyTitle)).not.toBeInTheDocument();
    });

    it('should state a 403 as a permission fact, not as a fault', async () => {
      // Reachable by design: the entries carry refund money, so the read is
      // narrowed to the roles that own it.
      setup({
        listReturnEventsForReturn: vi
          .fn()
          .mockRejectedValue(new ApiError('Forbidden', 403, {})),
      });

      expect(await screen.findByText(RETURN_ACTIVITY_COPY.forbiddenTitle)).toBeInTheDocument();
      expect(screen.queryByText(RETURN_ACTIVITY_COPY.errorTitle)).not.toBeInTheDocument();
    });

    it('should render a confirmed-empty history distinctly', async () => {
      setup({ listReturnEventsForReturn: vi.fn().mockResolvedValue([]) });

      expect(await screen.findByText(RETURN_ACTIVITY_COPY.emptyTitle)).toBeInTheDocument();
      expect(screen.queryByText(RETURN_ACTIVITY_COPY.errorTitle)).not.toBeInTheDocument();
    });
  });
});
