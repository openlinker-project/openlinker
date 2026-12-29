import { describeInvalidCatalogueStream, readCatalogueStream } from '../catalogue-stream.types';

describe('readCatalogueStream', () => {
  it('should be off and published when nothing is set', () => {
    for (const config of [null, undefined, {}, { catalogueStream: null }]) {
      expect(readCatalogueStream(config)).toEqual({ enabled: false, status: 'published' });
    }
  });

  it('should turn on only for a literal true', () => {
    expect(readCatalogueStream({ catalogueStream: { enabled: true, status: 'draft' } })).toEqual({
      enabled: true,
      status: 'draft',
    });
    for (const enabled of ['true', 1, {}]) {
      expect(readCatalogueStream({ catalogueStream: { enabled } } as never).enabled).toBe(false);
    }
  });
});

describe('describeInvalidCatalogueStream', () => {
  it('should accept absent, cleared and well formed values', () => {
    for (const catalogueStream of [undefined, null, {}, { enabled: null, status: null }, { enabled: true, status: 'draft' }]) {
      expect(describeInvalidCatalogueStream({ catalogueStream } as never)).toBeNull();
    }
  });

  it('should name the part that is wrong', () => {
    const invalid = (catalogueStream: unknown): unknown =>
      describeInvalidCatalogueStream({ catalogueStream } as never);

    expect(invalid(true)).toEqual({ path: 'catalogueStream', rule: 'object' });
    expect(invalid([])).toEqual({ path: 'catalogueStream', rule: 'object' });
    expect(invalid({ enabled: 'yes' })).toEqual({ path: 'catalogueStream.enabled', rule: 'boolean' });
    expect(invalid({ status: 'active' })).toEqual({ path: 'catalogueStream.status', rule: 'one-of' });
  });
});
