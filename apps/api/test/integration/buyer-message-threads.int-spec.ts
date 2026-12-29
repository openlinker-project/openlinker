/**
 * Buyer Message Threads Integration Test (#3608 review)
 *
 * Real Postgres for the hand-written `ON CONFLICT` upsert whose `unread`
 * versus `readAt` rule is the core of read state: idempotent re-ingest, a
 * thread opened in OpenLinker staying read until a newer message, the inbox
 * counts, and linking threads stored before their order was imported.
 *
 * @module apps/api/test/integration
 */
import {
  BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN,
  type BuyerInboxQuery,
  type BuyerThreadPage,
  type BuyerThreadRecord,
  type BuyerThreadRecordInput,
} from '@openlinker/core/buyer-messages';
import {
  getTestHarness,
  type IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';

/** The repository as this spec drives it; the port itself is the context's own contract. */
interface ThreadRepository {
  upsertFromSource(input: BuyerThreadRecordInput): Promise<BuyerThreadRecord>;
  findInbox(query: BuyerInboxQuery): Promise<BuyerThreadPage>;
  findByOrder(internalOrderId: string): Promise<BuyerThreadRecord[]>;
  markRead(id: string, userId: string | null, at: Date): Promise<void>;
  countUnreadForOrder(internalOrderId: string): Promise<number>;
  findOrphanOrderIds(connectionId: string, since: Date, limit: number, after: string): Promise<string[]>;
  linkOrder(connectionId: string, externalOrderId: string, internalOrderId: string): Promise<number>;
}

const CONNECTION_ID = '22222222-2222-4222-8222-222222222222';

function input(overrides: Partial<BuyerThreadRecordInput> = {}): BuyerThreadRecordInput {
  return {
    connectionId: CONNECTION_ID,
    externalThreadId: 't-1',
    kind: 'conversation',
    internalOrderId: 'ol_order_1',
    externalOrderId: 'ext-1',
    offerExternalId: null,
    offerTitle: null,
    subject: 'Parcel',
    buyerLabel: 'buyer',
    lastMessageAt: new Date('2026-12-20T10:00:00.000Z'),
    lastMessageAuthor: 'buyer',
    lastMessagePreview: 'Hi',
    unreadAtSource: true,
    claimStatus: null,
    claimReplyDeadlineAt: null,
    closed: false,
    channelUrl: null,
    ...overrides,
  };
}

describe('Buyer message threads (integration)', () => {
  let harness: IntegrationTestHarness;
  let repository: ThreadRepository;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness.getApp().get<ThreadRepository>(BUYER_MESSAGE_THREAD_REPOSITORY_TOKEN);
  });
  afterEach(async () => resetTestHarness());
  afterAll(async () => teardownTestHarness());

  it('should update the same row when the same thread is ingested twice', async () => {
    const first = await repository.upsertFromSource(input());
    const second = await repository.upsertFromSource(input({ lastMessagePreview: 'Hi again' }));

    expect(second.id).toBe(first.id);
    expect(second.lastMessagePreview).toBe('Hi again');
    expect((await repository.findByOrder('ol_order_1')).length).toBe(1);
  });

  it('should keep a thread read in OpenLinker read until a newer message arrives', async () => {
    const thread = await repository.upsertFromSource(input());
    await repository.markRead(thread.id, null, new Date('2026-12-20T11:00:00.000Z'));

    const reingested = await repository.upsertFromSource(input());
    expect(reingested.unread).toBe(false);

    const newer = await repository.upsertFromSource(
      input({ lastMessageAt: new Date('2026-12-20T12:00:00.000Z') })
    );
    expect(newer.unread).toBe(true);
  });

  it('should never clear a known order when the channel stops reporting it', async () => {
    await repository.upsertFromSource(input());
    const again = await repository.upsertFromSource(input({ internalOrderId: null, externalOrderId: null }));

    expect(again.internalOrderId).toBe('ol_order_1');
    expect(again.externalOrderId).toBe('ext-1');
  });

  it('should count every inbox filter whatever filter the page uses', async () => {
    await repository.upsertFromSource(input({ externalThreadId: 'a' }));
    const read = await repository.upsertFromSource(input({ externalThreadId: 'b' }));
    await repository.markRead(read.id, null, new Date('2026-12-21T00:00:00.000Z'));
    await repository.upsertFromSource(input({ externalThreadId: 'c', kind: 'claim', unreadAtSource: false }));

    const page = await repository.findInbox({ filter: 'unread', limit: 50, offset: 0 });

    expect(page.items.map((t) => t.externalThreadId)).toEqual(['a']);
    expect(page.counts).toEqual({ all: 3, unread: 1, awaiting: 2, claim: 1 });
    expect(await repository.countUnreadForOrder('ol_order_1')).toBe(1);
  });

  it('should link threads stored before their order was imported, once', async () => {
    await repository.upsertFromSource(input({ externalThreadId: 'o1', internalOrderId: null, externalOrderId: 'ext-9' }));
    await repository.upsertFromSource(input({ externalThreadId: 'o2', internalOrderId: null, externalOrderId: 'ext-9' }));

    expect(await repository.findOrphanOrderIds(CONNECTION_ID, new Date('2026-01-01'), 10, '')).toEqual(['ext-9']);
    expect(await repository.findOrphanOrderIds(CONNECTION_ID, new Date('2026-01-01'), 10, 'ext-9')).toEqual([]);
    expect(await repository.linkOrder(CONNECTION_ID, 'ext-9', 'ol_order_9')).toBe(2);
    expect(await repository.linkOrder(CONNECTION_ID, 'ext-9', 'ol_order_9')).toBe(0);
    expect((await repository.findByOrder('ol_order_9')).length).toBe(2);
    expect(await repository.findOrphanOrderIds(CONNECTION_ID, new Date('2026-01-01'), 10, '')).toEqual([]);
  });
});
