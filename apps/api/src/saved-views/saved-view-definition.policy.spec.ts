import { InvalidSavedViewError, type SavedViewDefinition } from '@openlinker/core/saved-views';
import {
  SAVED_VIEW_PAGES,
  SAVED_VIEW_PAGE_KEYS,
  SAVED_VIEW_PAGE_KEY_FORMAT,
} from './saved-view-page-keys';
import { SavedViewDefinitionPolicy } from './saved-view-definition.policy';

const def = (query: string): SavedViewDefinition => ({
  v: 1,
  query,
  sort: null,
  columns: ['a'],
  parts: {},
});

describe('SavedViewDefinitionPolicy', () => {
  const policy = new SavedViewDefinitionPolicy();

  it('should strip search, offset, cursor, limit and withTotal and keep real filters', async () => {
    const out = await policy.normalise(
      'customers',
      def('search=jan%40x.pl&offset=40&cursor=abc&limit=10&withTotal=false')
    );
    expect(out.query).toBe('');
    expect(out.columns).toEqual(['a']);
  });

  it('should reject a filter key the page\'s list DTO does not declare', async () => {
    await expect(policy.normalise('customers', def('bogusFilter=1'))).rejects.toBeInstanceOf(
      InvalidSavedViewError
    );
  });

  it('should reject a value the DTO refuses', async () => {
    await expect(
      policy.normalise('orders', def('sourceConnectionId=not-a-uuid'))
    ).rejects.toMatchObject({ field: 'definition.query' });
  });

  it('should accept a valid filter and persist the sanitised query', async () => {
    const out = await policy.normalise(
      'orders',
      def('sourceConnectionId=11111111-1111-4111-8111-111111111111&search=leak')
    );
    expect(out.query).toBe('sourceConnectionId=11111111-1111-4111-8111-111111111111');
  });

  it('should accept a promotions status view and refuse a status the list does not know', async () => {
    const out = await policy.normalise('promotions', def('tab=paused&attention=stock&benefit=gift'));
    expect(out.query).toBe('tab=paused&attention=stock&benefit=gift');
    await expect(policy.normalise('promotions', def('tab=bogus'))).rejects.toMatchObject({
      field: 'definition.query',
    });
  });

  it('should validate a bundles view against the products list DTO', async () => {
    const out = await policy.normalise('bundles', def('stock=out&search=leak'));
    expect(out.query).toBe('stock=out');
    await expect(policy.normalise('bundles', def('stock=bogus'))).rejects.toMatchObject({
      field: 'definition.query',
    });
  });

  it.each([
    ['orders', 'orderStatus=hold'],
    ['orders', 'phase=in_transit&fulfillmentState=dispatched&health=synced'],
    ['shipments', 'status=held'],
    ['shipments', 'status=generated'],
  ])('should accept the new status filter and the ones it replaced: %s %s (#4664)', async (page, query) => {
    expect((await policy.normalise(page, def(query))).query).toBe(query);
  });

  it('should refuse an unregistered page', async () => {
    await expect(policy.normalise('nope', def(''))).rejects.toBeInstanceOf(InvalidSavedViewError);
  });
});

describe('saved view page registry', () => {
  it('should hold only well-formed keys, each with a list DTO class', () => {
    expect(SAVED_VIEW_PAGE_KEYS.length).toBeGreaterThan(0);
    for (const key of SAVED_VIEW_PAGE_KEYS) {
      expect(key).toMatch(SAVED_VIEW_PAGE_KEY_FORMAT);
      expect(typeof SAVED_VIEW_PAGES[key].queryDto).toBe('function');
    }
  });

  it('should register the pages the first release ships views on', () => {
    expect([...SAVED_VIEW_PAGE_KEYS].sort()).toEqual(
      [
        'customers', 'webhook-deliveries', 'shipments', 'sales-documents', 'returns',
        'invoices', 'sync-jobs', 'products', 'bundles', 'listings', 'orders', 'promotions',
      ].sort()
    );
  });
});
