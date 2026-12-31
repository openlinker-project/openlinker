import {
  CATALOGUE_STREAM_UNANSWERED_MS,
  CATALOGUE_STREAM_UNRECORDED_MS,
  type CatalogueContent,
  type CatalogueStreamCandidate,
  decideCatalogueStreamAction,
  fingerprintCatalogueContent,
} from '../catalogue-stream.types';

const NOW = new Date('2026-12-29T12:00:00Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const content: CatalogueContent = {
  name: 'Shirt',
  description: '<p>Cotton</p>',
  images: ['https://cdn/1.jpg'],
  variantImages: null,
  price: 59.9,
  currency: 'PLN',
  sku: 'S-1',
  barcode: '5901234123457',
  attributes: { Colour: 'Black', Size: 'M' },
  features: [{ name: 'Material', value: 'Cotton' }],
  category: [{ id: '1', name: 'Clothes' }],
  taxRate: '23',
};
const settings = { pricingRule: null, sendUnmappedAttributes: false };

function candidate(overrides: Partial<CatalogueStreamCandidate> = {}): CatalogueStreamCandidate {
  return {
    productId: 'p1',
    variantId: 'v1',
    content,
    inShop: false,
    item: null,
    recordStatus: null,
    ...overrides,
  };
}
const sent = (fingerprint: string, requestedAt: Date | null = ago(1000)): CatalogueStreamCandidate['item'] => ({
  fingerprint,
  requestedAt,
  listingCreationRecordId: requestedAt === null ? null : 'r1',
});

describe('decideCatalogueStreamAction', () => {
  it('should publish a variant the shop does not have', () => {
    expect(decideCatalogueStreamAction(candidate(), 'a', NOW)).toBe('publish');
  });

  it('should adopt, not overwrite, a variant that was in the shop before the stream', () => {
    expect(decideCatalogueStreamAction(candidate({ inShop: true }), 'a', NOW)).toBe('adopt');
  });

  it('should send an adopted variant once its content changes', () => {
    const adopted = candidate({ inShop: true, item: sent('a', null) });
    expect(decideCatalogueStreamAction(adopted, 'a', NOW)).toBe('skip');
    expect(decideCatalogueStreamAction(adopted, 'b', NOW)).toBe('publish');
  });

  it.each(['draft', 'published', 'failed'] as const)(
    'should skip unchanged content and send changed content after a %s publish',
    (recordStatus) => {
      const answered = candidate({ item: sent('a'), recordStatus });
      expect(decideCatalogueStreamAction(answered, 'a', NOW)).toBe('skip');
      expect(decideCatalogueStreamAction(answered, 'b', NOW)).toBe('publish');
    }
  );

  it('should not start a second publish beside a running one, even for changed content', () => {
    const running = candidate({ item: sent('a'), recordStatus: 'pending' });
    expect(decideCatalogueStreamAction(running, 'b', NOW)).toBe('skip');
  });

  it('should send again when a publish never got an answer', () => {
    const item = sent('a', ago(CATALOGUE_STREAM_UNANSWERED_MS));
    expect(decideCatalogueStreamAction(candidate({ item, recordStatus: 'pending' }), 'a', NOW)).toBe('publish');
  });

  it('should send again soon when the run died before the publish was queued', () => {
    const at = (ms: number): CatalogueStreamCandidate =>
      candidate({ item: { fingerprint: 'a', requestedAt: ago(ms), listingCreationRecordId: null } });
    expect(decideCatalogueStreamAction(at(CATALOGUE_STREAM_UNRECORDED_MS - 1), 'a', NOW)).toBe('skip');
    expect(decideCatalogueStreamAction(at(CATALOGUE_STREAM_UNRECORDED_MS), 'a', NOW)).toBe('publish');
  });
});

describe('fingerprintCatalogueContent', () => {
  const base = fingerprintCatalogueContent(content, settings);

  it('should not depend on the order of attribute names', () => {
    const reordered = { ...content, attributes: { Size: 'M', Colour: 'Black' } };
    expect(fingerprintCatalogueContent(reordered, settings)).toBe(base);
  });

  it.each([
    ['name', { name: 'Shirt 2' }],
    ['description', { description: null }],
    ['photo', { images: ['https://cdn/2.jpg'] }],
    ['order of photos', { images: ['https://cdn/2.jpg', 'https://cdn/1.jpg'] }],
    ['price', { price: 60 }],
    ['attribute', { attributes: { Colour: 'White', Size: 'M' } }],
    ['feature', { features: [] }],
    ['category', { category: null }],
    ['tax rate', { taxRate: '8' }],
  ])('should change with the %s', (_what, change) => {
    expect(fingerprintCatalogueContent({ ...content, ...change }, settings)).not.toBe(base);
  });

  it('should change with a shop setting that changes what is sent', () => {
    expect(fingerprintCatalogueContent(content, { ...settings, sendUnmappedAttributes: true })).not.toBe(base);
    const pricingRule = { type: 'markup', percent: 10, rounding: 'none' } as const;
    expect(fingerprintCatalogueContent(content, { ...settings, pricingRule })).not.toBe(base);
  });
});
