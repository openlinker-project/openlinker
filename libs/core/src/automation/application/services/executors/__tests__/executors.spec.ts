/**
 * Automation action executor specs (#2361)
 */
import { AutomationRule } from '../../../../domain/entities/automation-rule.entity';
import type { AutomationAction } from '../../../../domain/types/automation-action.types';
import { availabilityForAction } from '../../../../domain/types/automation-action-availability.types';
import { AutomationActionValues } from '../../../../domain/types/automation-action.types';
import type { AutomationSubjectFacts } from '../../../../domain/types/automation-facts.types';
import { AutomationActionExecutorRegistry } from '../../automation-action-executor.registry';
import type { AutomationDelegateResolverService } from '../../automation-delegate-resolver.service';
import { RelayStatusToSourceExecutorService } from '../relay-status-to-source-executor.service';
import { SendEmailExecutorService } from '../send-email-executor.service';
import { DispatchShipmentExecutorService } from '../dispatch-shipment-executor.service';
import { HoldExecutorService } from '../hold-executor.service';
import { IssueSalesDocumentExecutorService } from '../issue-sales-document-executor.service';
import {
  AUTOMATION_UNAVAILABLE_ACTION_REASONS,
  UnavailableActionExecutorService,
} from '../unavailable-action-executor.service';

const NOW = new Date('2026-09-10T12:00:00.000Z');
const CREATED = new Date('2026-09-01T00:00:00.000Z');
const FACTS: AutomationSubjectFacts = { subjectKind: 'order', subjectId: 'ol_order_1' };

const RULE = new AutomationRule(
  'r1', 'Notify ops', 'order.packed', {} as never, [], [{ action: 'relay-status-to-source' }],
  'hash', true, CREATED, null, null, null, CREATED, CREATED,
);

/** A resolver whose answers per barrel/token the test dictates. */
function stubResolver(answers: Record<string, unknown>): AutomationDelegateResolverService {
  return {
    resolve: (ref: { tokenName: string }) => answers[ref.tokenName] ?? null,
  } as unknown as AutomationDelegateResolverService;
}

/** A connection port answering one connection whose default mailbox is `mailboxId` (#4472). */
const shopConnection = (mailboxId: string | null): { get: jest.Mock } => ({
  get: jest.fn().mockResolvedValue({
    config: mailboxId ? { buyerEmails: { enabled: true, templates: {}, mailboxId } } : {},
  }),
});

function input(action: AutomationAction, facts: AutomationSubjectFacts = FACTS) {
  return { action, facts, rule: RULE, stepIndex: 0, now: NOW };
}

describe('UnavailableActionExecutorService', () => {
  it('should fail an action this build has no executor for, saying so', async () => {
    const result = await new UnavailableActionExecutorService().execute(
      input({ action: 'teleport-parcel' } as unknown as AutomationAction),
    );
    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('action-unavailable');
    expect(result.detail).toContain('no executor');
  });

  it('should have no declared-unavailable action left (#4472)', () => {
    expect(AUTOMATION_UNAVAILABLE_ACTION_REASONS).toEqual({});
  });
});

describe('HoldExecutorService (#4472)', () => {
  const holdOn = (overrides: Record<string, unknown> = {}) => ({
    place: jest.fn().mockResolvedValue({}),
    release: jest.fn().mockResolvedValue({}),
    getOpenHold: jest.fn().mockResolvedValue({ id: 'h1', reason: 'payment-review' }),
    ...overrides,
  });

  it('should place a hold as the automation service', async () => {
    const holds = holdOn();
    const result = await new HoldExecutorService(stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds })).execute(
      input({ action: 'place-hold', reason: 'payment-review', note: 'n' } as AutomationAction),
    );
    expect(result.status).toBe('done');
    expect(holds.place).toHaveBeenCalledWith({
      internalOrderId: 'ol_order_1',
      reason: 'payment-review',
      note: 'n',
      placedBy: { kind: 'service', service: 'automation' },
    });
  });

  it('should report an order already on hold as nothing to do', async () => {
    const error = Object.assign(new Error('on hold'), { name: 'OrderAlreadyOnHoldError' });
    const holds = holdOn({ place: jest.fn().mockRejectedValue(error) });
    const result = await new HoldExecutorService(stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds })).execute(
      input({ action: 'place-hold', reason: 'payment-review', note: '' } as AutomationAction),
    );
    expect(result).toMatchObject({ status: 'nothing-to-do', reasonCode: 'hold-already-open' });
  });

  it('should release a matching hold and resume provisioning', async () => {
    const holds = holdOn();
    const resume = { resume: jest.fn().mockResolvedValue({ status: 'enqueued', jobId: 'j', jobType: 'x' }) };
    const result = await new HoldExecutorService(
      stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds, ORDER_PROVISIONING_RESUME_SERVICE_TOKEN: resume }),
    ).execute(input({ action: 'release-hold', holdReason: 'payment-review', note: '' } as AutomationAction));
    expect(result.status).toBe('done');
    expect(holds.release).toHaveBeenCalledWith({ holdId: 'h1', note: '', releasedBy: { kind: 'service', service: 'automation' } });
    expect(resume.resume).toHaveBeenCalledWith('ol_order_1');
  });

  it('should leave a hold for another reason alone', async () => {
    const holds = holdOn();
    const result = await new HoldExecutorService(stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds })).execute(
      input({ action: 'release-hold', holdReason: 'address-invalid', note: '' } as AutomationAction),
    );
    expect(result).toMatchObject({ status: 'nothing-to-do', reasonCode: 'hold-other-reason' });
    expect(holds.release).not.toHaveBeenCalled();
  });

  it.each([
    ['the resume reports a failure', { resume: jest.fn().mockResolvedValue({ status: 'failed' }) }],
    ['no resume service exists', null],
  ])('should fail with hold-resume-failed when %s', async (_label, resume) => {
    const holds = holdOn();
    const result = await new HoldExecutorService(
      stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds, ...(resume ? { ORDER_PROVISIONING_RESUME_SERVICE_TOKEN: resume } : {}) }),
    ).execute(input({ action: 'release-hold', holdReason: null, note: '' } as AutomationAction));
    expect(result).toMatchObject({ status: 'failed', reasonCode: 'hold-resume-failed' });
    expect(holds.release).toHaveBeenCalled();
  });

  it("should leave a person's hold alone", async () => {
    const error = Object.assign(new Error('not permitted'), { name: 'HoldReleaseNotPermittedError' });
    const holds = holdOn({ release: jest.fn().mockRejectedValue(error) });
    const result = await new HoldExecutorService(stubResolver({ ORDER_HOLD_SERVICE_TOKEN: holds })).execute(
      input({ action: 'release-hold', holdReason: null, note: '' } as AutomationAction),
    );
    expect(result).toMatchObject({ status: 'nothing-to-do', reasonCode: 'hold-placed-by-person' });
  });
});

describe('IssueSalesDocumentExecutorService (#4472)', () => {
  const record = { sourceConnectionId: 'c1', taxRateEra: null, buyerTaxId: null };
  const build = (outcome: unknown) => {
    const records = { getOrderRecord: jest.fn().mockResolvedValue(record), markSalesDocumentBlock: jest.fn() };
    const gate = { onOrderTransition: jest.fn().mockResolvedValue(outcome) };
    const resolver = {
      resolve: (ref: { tokenName: string }) =>
        ({ ORDER_RECORD_SERVICE_TOKEN: records, AUTO_ISSUE_TRIGGER_SERVICE_TOKEN: gate })[ref.tokenName] ?? null,
      resolveExport: () => () => ({ id: 'ol_order_1' }),
    } as unknown as AutomationDelegateResolverService;
    return { executor: new IssueSalesDocumentExecutorService(resolver), records, gate };
  };

  it('should run the gate as an explicit instruction and report the enqueue', async () => {
    const { executor, gate, records } = build({ kind: 'none', enqueued: { jobId: 'j' } });
    const result = await executor.execute(input({ action: 'issue-sales-document' }));
    expect(result.status).toBe('done');
    expect(gate.onOrderTransition).toHaveBeenCalledWith(
      expect.anything(), 'c1', undefined, null, null, undefined, { explicit: true },
    );
    expect(records.markSalesDocumentBlock).toHaveBeenCalledWith('ol_order_1', null, { action: 'set', matchedRuleId: null });
  });

  it('should fail with the block reason when the gate blocks', async () => {
    const { executor } = build({ kind: 'blocked', block: { reason: 'unresolved-routing' } });
    const result = await executor.execute(input({ action: 'issue-sales-document' }));
    expect(result).toMatchObject({ status: 'failed', reasonCode: 'document-blocked' });
  });
});

describe('DispatchShipmentExecutorService (#4472)', () => {
  const ACTION = { action: 'dispatch-shipment', carrierId: 'carrier-1', serviceId: null, packagePresetId: null, cashOnDelivery: false } as AutomationAction;
  const build = (
    resolution: Record<string, unknown>,
    parcel: unknown = { weightGrams: 500 },
    extra: { services?: Record<string, unknown>; exports?: Record<string, unknown> } = {},
  ) => {
    const shipping = { dispatch: jest.fn().mockResolvedValue({ kind: 'dispatched', shipment: {} }) };
    const services: Record<string, unknown> = {
      ORDER_RECORD_SERVICE_TOKEN: { getOrderRecord: jest.fn().mockResolvedValue({ sourceConnectionId: 'c1', sourceDeliveryMethodId: 'd1', physicalItems: [{ variantId: 'v1', quantity: 1 }] }) },
      FULFILLMENT_ROUTING_SERVICE_TOKEN: { resolve: jest.fn().mockResolvedValue({ processorKind: 'ol_managed_carrier', processorConnectionId: 'carrier-1', parcelProfile: null, ...resolution }) },
      PRODUCTS_SERVICE_TOKEN: { getVariantsByIds: jest.fn().mockResolvedValue([{ id: 'v1', weightGrams: 500 }]) },
      SHIPMENT_DISPATCH_SERVICE_TOKEN: shipping,
      ...extra.services,
    };
    const exports: Record<string, unknown> = {
      orderFromReadySnapshot: () => ({ totals: { total: 10, currency: 'PLN' } }),
      resolveOrderDispatchTarget: () => ({ deliveryIntent: 'courier', recipient: { name: 'A' }, paczkomatId: undefined }),
      resolveAutoDispatchParcel: () => parcel,
      mergeAutoDispatchParcelOptions: () => ({}),
      ...extra.exports,
    };
    const resolver = {
      resolve: (ref: { tokenName: string }) => services[ref.tokenName] ?? null,
      resolveExport: (_barrel: string, name: string) => exports[name] ?? null,
    } as unknown as AutomationDelegateResolverService;
    return { executor: new DispatchShipmentExecutorService(resolver), shipping };
  };

  it('should buy the label through the dispatch seam', async () => {
    const { executor, shipping } = build({});
    const result = await executor.execute(input(ACTION));
    expect(result.status).toBe('done');
    expect(shipping.dispatch).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'ol_order_1', parcel: { weightGrams: 500 } }));
  });

  it('should buy nothing when routing picks another carrier', async () => {
    const { executor, shipping } = build({ processorConnectionId: 'carrier-2' });
    expect(await executor.execute(input(ACTION))).toMatchObject({ status: 'failed', reasonCode: 'shipment-other-carrier' });
    expect(shipping.dispatch).not.toHaveBeenCalled();
  });

  it('should refuse rather than guess when an item has no weight', async () => {
    const { executor, shipping } = build({}, null);
    expect(await executor.execute(input(ACTION))).toMatchObject({ status: 'failed', reasonCode: 'shipment-no-weight' });
    expect(shipping.dispatch).not.toHaveBeenCalled();
  });

  it('should refuse before the carrier when it needs a box the rule does not give (#3651)', async () => {
    const carrier = { getSupportedMethods: () => ['courier'], getParcelRequirements: () => ({ dimensions: true }) };
    const { executor, shipping } = build({}, { weightGrams: 500 }, {
      services: { INTEGRATIONS_SERVICE_TOKEN: { getCapabilityAdapter: jest.fn().mockResolvedValue(carrier) } },
      exports: {
        isParcelRequirementsReader: () => true,
        resolveCarrierMethod: () => 'courier',
        findMissingParcelRequirement: () => 'dimensions',
      },
    });
    expect(await executor.execute(input(ACTION))).toMatchObject({ status: 'failed', reasonCode: 'shipment-no-dimensions' });
    expect(shipping.dispatch).not.toHaveBeenCalled();
  });

  it('should refuse before the carrier when it needs a size the rule does not give', async () => {
    const carrier = { getSupportedMethods: () => ['paczkomat'], getParcelRequirements: () => ({}) };
    const { executor, shipping } = build(
      {},
      { weightGrams: 500 },
      {
        services: {
          INTEGRATIONS_SERVICE_TOKEN: {
            getCapabilityAdapter: jest.fn().mockResolvedValue(carrier),
          },
        },
        exports: {
          isParcelRequirementsReader: () => true,
          resolveCarrierMethod: () => 'paczkomat',
          findMissingParcelRequirement: () => 'template',
        },
      }
    );
    expect(await executor.execute(input(ACTION))).toMatchObject({
      status: 'failed',
      reasonCode: 'shipment-no-template',
    });
    expect(shipping.dispatch).not.toHaveBeenCalled();
  });

  it('should let the carrier decide when its parcel requirements cannot be read', async () => {
    const { executor, shipping } = build({}, { weightGrams: 500 }, {
      services: { INTEGRATIONS_SERVICE_TOKEN: { getCapabilityAdapter: jest.fn().mockRejectedValue(new Error('credentials')) } },
      exports: {
        isParcelRequirementsReader: () => true,
        resolveCarrierMethod: () => 'courier',
        findMissingParcelRequirement: () => 'dimensions',
      },
    });
    expect(await executor.execute(input(ACTION))).toMatchObject({ status: 'done', reasonCode: 'shipment-label-bought' });
    expect(shipping.dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('RelayStatusToSourceExecutorService', () => {
  it('should report done when at least one channel accepted the update', async () => {
    const relay = { relay: jest.fn().mockResolvedValue({ targets: [{ connectionId: 'c1', outcome: 'applied' }] }) };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );

    const result = await executor.execute(input({ action: 'relay-status-to-source' }));

    expect(result.status).toBe('done');
    expect(relay.relay).toHaveBeenCalledWith(
      expect.objectContaining({ internalOrderId: 'ol_order_1' }),
    );
  });

  it('should NOT pass the order source connection as the relay origin', async () => {
    // originConnectionId EXCLUDES that participant, so passing the source would
    // suppress exactly the marketplace this action exists to notify.
    const origins: string[] = [];
    const relay = {
      relay: (relayInput: { originConnectionId: string }) => {
        origins.push(relayInput.originConnectionId);
        return Promise.resolve({ targets: [] });
      },
    };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );

    await executor.execute(
      input({ action: 'relay-status-to-source' }, { ...FACTS, sourceConnectionId: 'src-1' }),
    );

    expect(origins).toEqual(['openlinker:automation']);
  });

  it('should report nothing-to-do when no participant accepts status updates', async () => {
    const relay = { relay: jest.fn().mockResolvedValue({ targets: [] }) };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );
    const result = await executor.execute(input({ action: 'relay-status-to-source' }));
    expect(result.status).toBe('nothing-to-do');
    expect(result.reasonCode).toBe('relay-no-participant');
  });

  it('should carry the per-target reason so an operator can act on it', async () => {
    const relay = {
      relay: jest.fn().mockResolvedValue({
        targets: [{ connectionId: 'c1', outcome: 'rejected', detail: 'token expired' }],
      }),
    };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );
    const result = await executor.execute(input({ action: 'relay-status-to-source' }));
    expect(result.detail).toContain('token expired');
  });

  it('should report nothing-to-do for a return subject rather than relaying a return id', async () => {
    const relay = { relay: jest.fn() };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );
    const result = await executor.execute(
      input({ action: 'relay-status-to-source' }, { subjectKind: 'return', subjectId: 'ol_return_1' }),
    );
    expect(result.status).toBe('nothing-to-do');
    expect(result.reasonCode).toBe('relay-not-for-return');
    expect(relay.relay).not.toHaveBeenCalled();
  });

  it('should fail (not throw) when the relay is not wired into this process', async () => {
    const executor = new RelayStatusToSourceExecutorService(stubResolver({}));
    const result = await executor.execute(input({ action: 'relay-status-to-source' }));
    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('relay-unavailable');
  });

  it('should fail (not throw) when the relay itself throws', async () => {
    const relay = { relay: jest.fn().mockRejectedValue(new Error('boom')) };
    const executor = new RelayStatusToSourceExecutorService(
      stubResolver({ ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN: relay }),
    );
    const result = await executor.execute(input({ action: 'relay-status-to-source' }));
    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('relay-failed');
    expect(result.detail).toContain('boom');
  });
});

describe('SendEmailExecutorService', () => {
  const EMAIL_TO_ADDRESS: AutomationAction = {
    action: 'send-email',
    recipient: { kind: 'address', address: 'ops@example.com' },
    subject: 'Order {order.reference}',
    body: 'Automation {rule.name} fired for {order.reference}.',
  };
  const EMAIL_TO_BUYER: AutomationAction = {
    ...EMAIL_TO_ADDRESS,
    recipient: { kind: 'buyer' },
  } as AutomationAction;

  it('should send to a fixed address with merge fields rendered', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const executor = new SendEmailExecutorService(stubResolver({ MAILER_TOKEN: mailer }));

    const result = await executor.execute(input(EMAIL_TO_ADDRESS));

    expect(result.status).toBe('done');
    expect(mailer.sendEmail).toHaveBeenCalledWith({
      to: 'ops@example.com',
      subject: 'Order ol_order_1',
      text: 'Automation Notify ops fired for ol_order_1.',
    });
  });

  it('should fail naming the missing binding when no mailer is wired into this process', async () => {
    // Both hosts bind a mailer since #3552, so an unresolved one is a
    // misconfigured host rather than a standing limitation: the operator must
    // still be able to tell it apart from a bounced email.
    const executor = new SendEmailExecutorService(stubResolver({}));
    const result = await executor.execute(input(EMAIL_TO_ADDRESS));
    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('email-no-sender');
    expect(availabilityForAction('send-email').availability).toBe('available');
    expect(result.detail).toBe(
      'No email sender is configured in this process, so no email was sent.',
    );
  });

  it('should send to the buyer address from the order snapshot', async () => {
    const recipients: string[] = [];
    const mailer = {
      sendEmail: (message: { to: string }) => {
        recipients.push(message.to);
        return Promise.resolve();
      },
    };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({
        buyerEmail: 'buyer@example.com', placedAt: null, dispatchByAt: null,
        sourceConnectionId: 'conn-shop',
      }),
    };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders, CONNECTION_PORT_TOKEN: shopConnection('mb-shop') }),
    );

    const result = await executor.execute(input(EMAIL_TO_BUYER));

    expect(result.status).toBe('done');
    expect(recipients).toEqual(['buyer@example.com']);
  });

  const BUYER_SEND = EMAIL_TO_BUYER as Extract<AutomationAction, { action: 'send-email' }>;

  it('should send a buyer email from the mailbox the rule picked for the order connection (#4472)', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({ buyerEmail: 'buyer@example.com', sourceConnectionId: 'conn-shop' }),
    };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders, CONNECTION_PORT_TOKEN: shopConnection('mb-shop') }),
    );

    const result = await executor.execute(input({ ...BUYER_SEND, senders: { 'conn-shop': 'mb-invoices' } }));

    expect(result.status).toBe('done');
    expect(mailer.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: 'mb-invoices' }));
  });

  it.each([
    [{ 'conn-shop': 'none' }, 'mb-shop', 'email-mailbox-off'],
    [undefined, null, 'email-no-mailbox'],
  ])('should send nothing when senders=%j and the default is %s (#4472)', async (senders, fallback, code) => {
    const mailer = { sendEmail: jest.fn() };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({ buyerEmail: 'buyer@example.com', sourceConnectionId: 'conn-shop' }),
    };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders, CONNECTION_PORT_TOKEN: shopConnection(fallback) }),
    );

    const result = await executor.execute(input({ ...BUYER_SEND, ...(senders ? { senders } : {}) }));

    expect(result).toMatchObject({ status: 'nothing-to-do', reasonCode: code });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should fail, not report "no mailbox", when the order connection cannot be read (#4472)', async () => {
    const mailer = { sendEmail: jest.fn() };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({ buyerEmail: 'buyer@example.com', sourceConnectionId: 'conn-shop' }),
    };
    const connections = { get: jest.fn().mockRejectedValue(new Error('connection timeout')) };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders, CONNECTION_PORT_TOKEN: connections }),
    );

    const result = await executor.execute(input(BUYER_SEND));

    expect(result).toMatchObject({ status: 'failed', reasonCode: 'email-failed' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should not need the connection when the rule picked the mailbox (#4472)', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({ buyerEmail: 'buyer@example.com', sourceConnectionId: 'conn-shop' }),
    };
    const connections = { get: jest.fn().mockRejectedValue(new Error('connection timeout')) };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders, CONNECTION_PORT_TOKEN: connections }),
    );

    const result = await executor.execute(input({ ...BUYER_SEND, senders: { 'conn-shop': 'mb-invoices' } }));

    expect(result.status).toBe('done');
    expect(connections.get).not.toHaveBeenCalled();
  });

  it('should FAIL rather than silently skip when no buyer email is stored', async () => {
    const mailer = { sendEmail: jest.fn() };
    const orders = { getOrderRecord: jest.fn().mockResolvedValue({ placedAt: null, dispatchByAt: null }) };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders }),
    );

    const result = await executor.execute(input(EMAIL_TO_BUYER));

    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('email-no-buyer-address');
    expect(result.detail).toContain('buyer email');
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should still send to a fixed address when the order read fails', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const orders = { getOrderRecord: jest.fn().mockRejectedValue(new Error('db down')) };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, ORDER_RECORD_SERVICE_TOKEN: orders }),
    );

    const result = await executor.execute(input(EMAIL_TO_ADDRESS));

    expect(result.status).toBe('done');
  });

  it('should render the buyer name and the newest tracking number (#3553)', async () => {
    const sent: Array<{ subject: string; text: string }> = [];
    const mailer = {
      sendEmail: jest.fn((message: { subject: string; text: string }) => {
        sent.push(message);
        return Promise.resolve();
      }),
    };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({
        buyerName: 'Jan Kowalski',
        placedAt: null,
        dispatchByAt: null,
      }),
    };
    const shipments = { getLatestOutboundTrackingNumber: jest.fn().mockResolvedValue('TRK123') };
    const executor = new SendEmailExecutorService(
      stubResolver({
        MAILER_TOKEN: mailer,
        ORDER_RECORD_SERVICE_TOKEN: orders,
        SHIPMENT_QUERY_SERVICE_TOKEN: shipments,
      }),
    );

    const result = await executor.execute(
      input({
        action: 'send-email',
        recipient: { kind: 'address', address: 'ops@example.com' },
        subject: 'Hi {buyer.name}',
        body: 'Tracking: {shipment.tracking}',
      }),
    );

    expect(result.status).toBe('done');
    expect(sent[0]).toEqual(
      expect.objectContaining({ subject: 'Hi Jan Kowalski', text: 'Tracking: TRK123' }),
    );
  });

  it('should render the fallbacks when the name is not stored and no shipment exists (#3553)', async () => {
    const sent: Array<{ subject: string; text: string }> = [];
    const mailer = {
      sendEmail: jest.fn((message: { subject: string; text: string }) => {
        sent.push(message);
        return Promise.resolve();
      }),
    };
    const orders = {
      getOrderRecord: jest.fn().mockResolvedValue({ placedAt: null, dispatchByAt: null }),
    };
    const shipments = { getLatestOutboundTrackingNumber: jest.fn().mockResolvedValue(null) };
    const executor = new SendEmailExecutorService(
      stubResolver({
        MAILER_TOKEN: mailer,
        ORDER_RECORD_SERVICE_TOKEN: orders,
        SHIPMENT_QUERY_SERVICE_TOKEN: shipments,
      }),
    );

    await executor.execute(
      input({
        action: 'send-email',
        recipient: { kind: 'address', address: 'ops@example.com' },
        subject: 'Hi {buyer.name}',
        body: 'Tracking: {shipment.tracking}',
      }),
    );

    expect(sent[0]).toEqual(
      expect.objectContaining({ subject: 'Hi customer', text: 'Tracking: not yet' }),
    );
  });

  it('should still send, with the tracking fallback, when the shipment read fails (#3553)', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const shipments = {
      getLatestOutboundTrackingNumber: jest.fn().mockRejectedValue(new Error('db down')),
    };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, SHIPMENT_QUERY_SERVICE_TOKEN: shipments }),
    );

    const result = await executor.execute(input(EMAIL_TO_ADDRESS));

    expect(result.status).toBe('done');
  });

  it('should not read the tracking number when no template uses it (#3553)', async () => {
    const mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    const shipments = { getLatestOutboundTrackingNumber: jest.fn().mockResolvedValue('TRK123') };
    const executor = new SendEmailExecutorService(
      stubResolver({ MAILER_TOKEN: mailer, SHIPMENT_QUERY_SERVICE_TOKEN: shipments }),
    );

    const result = await executor.execute(
      input({
        action: 'send-email',
        recipient: { kind: 'address', address: 'ops@example.com' },
        subject: 'Order {order.reference}',
        body: 'Hello {buyer.name}',
      }),
    );

    expect(result.status).toBe('done');
    expect(shipments.getLatestOutboundTrackingNumber).not.toHaveBeenCalled();
  });

  describe('buyer-email templates (#3554)', () => {
    const SHIPPED_TO_BUYER: AutomationAction = {
      action: 'send-email',
      recipient: { kind: 'buyer' },
      subject: 'Your order {order.reference} shipped',
      body: 'Tracking: {shipment.tracking}',
      buyerEmailTemplate: 'shipped',
    };
    const ORDER = {
      internalOrderId: 'ol_order_1',
      sourceConnectionId: 'conn-allegro',
      buyerEmail: 'abc+123@allegromail.pl',
      placedAt: null,
      dispatchByAt: null,
    };

    it('should route the send through the connection opt-in with the order connection', async () => {
      const mailer = { sendEmail: jest.fn() };
      const notifications = { send: jest.fn().mockResolvedValue({ status: 'sent', deliveryId: 'd-1' }) };
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: mailer,
          ORDER_RECORD_SERVICE_TOKEN: { getOrderRecord: jest.fn().mockResolvedValue(ORDER) },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: notifications,
        }),
      );

      const result = await executor.execute(input(SHIPPED_TO_BUYER));

      expect(result.status).toBe('done');
      expect(mailer.sendEmail).not.toHaveBeenCalled();
      expect(notifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          internalOrderId: 'ol_order_1',
          connectionId: 'conn-allegro',
          templateKey: 'shipped',
          recipient: 'abc+123@allegromail.pl',
          subject: 'Your order ol_order_1 shipped',
        }),
      );
    });

    it('should render a missing tracking number as "not available" in a buyer email (#3555)', async () => {
      const notifications = { send: jest.fn().mockResolvedValue({ status: 'sent', deliveryId: 'd-1' }) };
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: { sendEmail: jest.fn() },
          ORDER_RECORD_SERVICE_TOKEN: { getOrderRecord: jest.fn().mockResolvedValue(ORDER) },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: notifications,
        }),
      );

      await executor.execute(input(SHIPPED_TO_BUYER));

      expect(notifications.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Tracking: not available' }),
      );
    });

    it("should put the channel's order number in {order.reference}, not the internal id", async () => {
      const notifications = { send: jest.fn().mockResolvedValue({ status: 'sent', deliveryId: 'd-1' }) };
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: { sendEmail: jest.fn() },
          ORDER_RECORD_SERVICE_TOKEN: {
            getOrderRecord: jest
              .fn()
              .mockResolvedValue({ ...ORDER, orderNumber: '461f8380-d6ae-11f1-a205-6d39a3fe2163' }),
          },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: notifications,
        }),
      );

      await executor.execute(input(SHIPPED_TO_BUYER));

      expect(notifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'Your order 461f8380-d6ae-11f1-a205-6d39a3fe2163 shipped',
        }),
      );
    });

    it('should report nothing-to-do with the reason when the connection has not opted in', async () => {
      const notifications = {
        send: jest.fn().mockResolvedValue({
          status: 'suppressed',
          reason: 'emails-off-for-connection',
          message: "Buyer emails are off for this order's connection.",
        }),
      };
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: { sendEmail: jest.fn() },
          ORDER_RECORD_SERVICE_TOKEN: { getOrderRecord: jest.fn().mockResolvedValue(ORDER) },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: notifications,
        }),
      );

      const result = await executor.execute(input(SHIPPED_TO_BUYER));

      expect(result.status).toBe('nothing-to-do');
      expect(result.detail).toContain('Buyer emails are off');
    });

    it('should resolve the order of a return subject before sending', async () => {
      const notifications = { send: jest.fn().mockResolvedValue({ status: 'sent', deliveryId: null }) };
      const getOrderRecord = jest.fn().mockResolvedValue(ORDER);
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: { sendEmail: jest.fn() },
          ORDER_RECORD_SERVICE_TOKEN: { getOrderRecord },
          RETURNS_SERVICE_TOKEN: {
            getReturn: jest.fn().mockResolvedValue({ internalOrderId: 'ol_order_1' }),
          },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: notifications,
        }),
      );

      const result = await executor.execute(
        input(
          { ...SHIPPED_TO_BUYER, buyerEmailTemplate: 'return-received' } as AutomationAction,
          { subjectKind: 'return', subjectId: 'ol_return_1' },
        ),
      );

      expect(result.status).toBe('done');
      expect(getOrderRecord).toHaveBeenCalledWith('ol_order_1');
      expect(notifications.send).toHaveBeenCalledWith(
        expect.objectContaining({ internalOrderId: 'ol_order_1', templateKey: 'return-received' }),
      );
    });

    it('should fail when the return is an orphan with no order', async () => {
      const executor = new SendEmailExecutorService(
        stubResolver({
          MAILER_TOKEN: { sendEmail: jest.fn() },
          RETURNS_SERVICE_TOKEN: { getReturn: jest.fn().mockResolvedValue({ internalOrderId: null }) },
          BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN: { send: jest.fn() },
        }),
      );

      const result = await executor.execute(
        input(SHIPPED_TO_BUYER, { subjectKind: 'return', subjectId: 'ol_return_1' }),
      );

      expect(result.status).toBe('failed');
      expect(result.reasonCode).toBe('email-order-unreadable');
    });
  });

  it('should fail (not throw) when the mailer throws', async () => {
    const mailer = { sendEmail: jest.fn().mockRejectedValue(new Error('smtp down')) };
    const executor = new SendEmailExecutorService(stubResolver({ MAILER_TOKEN: mailer }));
    const result = await executor.execute(input(EMAIL_TO_ADDRESS));
    expect(result.status).toBe('failed');
    expect(result.reasonCode).toBe('email-failed');
    expect(result.detail).toContain('smtp down');
  });
});

describe('AutomationActionExecutorRegistry', () => {
  const registry = new AutomationActionExecutorRegistry(
    new RelayStatusToSourceExecutorService(stubResolver({})),
    new SendEmailExecutorService(stubResolver({})),
    new HoldExecutorService(stubResolver({})),
    new IssueSalesDocumentExecutorService(stubResolver({})),
    new DispatchShipmentExecutorService(stubResolver({})),
  );

  it('should cover every declared action', () => {
    expect([...registry.coveredActions()].sort()).toEqual([...AutomationActionValues].sort());
    for (const action of AutomationActionValues) {
      expect(registry.resolve(action)).toBeDefined();
    }
  });

  it('should not mention any of the four pruned actions', () => {
    for (const pruned of ['mark-packed', 'propose-credit-note', 'adjust-stock', 'call-a-webhook']) {
      expect(registry.coveredActions()).not.toContain(pruned);
    }
  });
});
