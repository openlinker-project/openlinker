/**
 * InPost Von Halsky Policies - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import { VonHalskyUnreadableAnswerException } from '../../exceptions/vonhalsky-unreadable-answer.exception';
import { parseVonHalskyConfig } from '../vonhalsky-config.policy';
import {
  findVonHalskyCredentialIssues,
  readVonHalskyCredentials,
} from '../vonhalsky-credentials.policy';
import { describeVonHalskyErrorBody, parseVonHalskyErrorBody } from '../vonhalsky-error-body.policy';
import { mapVonHalskyRecords } from '../vonhalsky-page.policy';
import { requiredVonHalskyScope } from '../vonhalsky-scope.policy';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const CATALOG_ID = '11111111-2222-4333-8444-555555555555';

describe('parseVonHalskyConfig', () => {
  const valid = { environment: 'stage', organizationId: ORGANIZATION_ID };

  it('should accept a config and ignore keys the host owns', () => {
    expect(
      parseVonHalskyConfig({
        ...valid,
        organizationId: ` ${ORGANIZATION_ID} `,
        masterCatalogConnectionId: CATALOG_ID,
        rateLimit: { maxConcurrent: 2 },
      }),
    ).toEqual({
      ok: true,
      config: { ...valid, masterCatalogConnectionId: CATALOG_ID, refundsThroughInpost: false },
    });
  });

  it.each([undefined, null, ''])('should read catalog id %p as not chosen', (catalog) => {
    expect(parseVonHalskyConfig({ ...valid, masterCatalogConnectionId: catalog })).toEqual({
      ok: true,
      config: { ...valid, masterCatalogConnectionId: null, refundsThroughInpost: false },
    });
  });

  it.each([
    ['environment', { ...valid, environment: 'sandbox' }],
    ['environment', { organizationId: ORGANIZATION_ID }],
    ['organizationId', { environment: 'production' }],
    ['organizationId', { ...valid, organizationId: 'https://portal.example/organizations/1' }],
    ['masterCatalogConnectionId', { ...valid, masterCatalogConnectionId: 'shop' }],
    ['refundsThroughInpost', { ...valid, refundsThroughInpost: 'true' }],
  ])('should name %s when it is wrong', (path, config) => {
    const parsed = parseVonHalskyConfig(config);
    expect(parsed.ok ? [] : parsed.issues.map((issue) => issue.path)).toEqual([path]);
  });

  it('should send refunds only after an explicit true', () => {
    const read = (value: unknown): unknown => {
      const parsed = parseVonHalskyConfig({ ...valid, refundsThroughInpost: value });
      return parsed.ok && parsed.config.refundsThroughInpost;
    };
    expect([undefined, null, false, 1, 'true', true].map(read)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('should name every wrong field when the config is not an object', () => {
    const parsed = parseVonHalskyConfig(null);
    expect(parsed.ok ? [] : parsed.issues.map((issue) => issue.path)).toEqual([
      'environment',
      'organizationId',
    ]);
  });
});

describe('Von Halsky credentials', () => {
  it('should name the missing and blank fields when the blob is incomplete', () => {
    expect(findVonHalskyCredentialIssues({ clientId: ' ' })).toEqual(['clientId', 'clientSecret']);
    expect(findVonHalskyCredentialIssues(null)).toEqual(['clientId', 'clientSecret']);
  });

  it('should trim pasted keys', () => {
    expect(readVonHalskyCredentials({ clientId: ' id ', clientSecret: 'secret\n' })).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
    });
  });
});

describe('Von Halsky error bodies', () => {
  it.each([
    ['the token service', '{"error":"invalid_client"}', 'invalid_client'],
    ['the gateway', '{"timestamp":"x","message":"JWT token missing","status":401}', 'JWT token missing'],
    ['the API without details', '{"errorCode":"FORBIDDEN"}', 'FORBIDDEN'],
    [
      'the API with details',
      '{"errorCode":"BAD","errorMessage":"Failed","details":[{"field":"limit","detail":"za duże"},{"detail":"inny"}]}',
      'BAD - Failed | limit: za duże; inny',
    ],
    ['a page that is not JSON', '<html>secret page</html>', ''],
    ['JSON that is not an object', '"text"', ''],
  ])('should describe %s', (_name, text, expected) => {
    expect(describeVonHalskyErrorBody(parseVonHalskyErrorBody(text))).toBe(expected);
  });

  it('should tell an empty body from an unreadable one', () => {
    expect(parseVonHalskyErrorBody('').empty).toBe(true);
    expect(parseVonHalskyErrorBody('<html>').empty).toBe(false);
  });

  it('should mask buyer data, bound the text and count what it hides', () => {
    const details = [
      { field: 'email', detail: 'jan.kowalski@example.com is wrong' },
      { field: 'phone', detail: '+48 600 100 200 is wrong' },
      { field: 'name', detail: 'x'.repeat(1_000) },
      ...Array.from({ length: 4 }, (_, i) => ({ field: `f${i}`, detail: 'bad' })),
    ];
    const text = describeVonHalskyErrorBody(
      parseVonHalskyErrorBody(JSON.stringify({ errorCode: 'BAD', details })),
    );
    expect(text).not.toMatch(/kowalski|600 100/);
    expect(text).toContain('and 2 more');
    expect(text.length).toBeLessThan(500);
  });
});

describe('requiredVonHalskyScope', () => {
  it.each([
    ['GET', '/v1/categories/1/attributes', 'api:categories:read'],
    ['GET', '/v1/organizations/1/offers', 'api:offers:read'],
    ['PATCH', '/v1/organizations/1/offers/stocks', 'api:offers:write'],
    ['POST', '/v1/organizations/1/campaigns/declarations', 'api:offers:write'],
    ['GET', '/v2/dictionaries/refund-reasons', 'api:orders:read'],
    ['POST', '/v2/organizations/1/orders/2/refund', 'api:orders:write'],
  ])('should name the scope of %s %s', (method, path, scope) => {
    expect(requiredVonHalskyScope(method, path)).toBe(scope);
  });
});

describe('mapVonHalskyRecords', () => {
  const readName = (row: unknown): string => {
    const name = (row as { name?: unknown }).name;
    if (typeof name !== 'string') {
      throw new Error('no name');
    }
    return name;
  };

  it.each(['data', 'items'])('should keep the good rows of "%s" and report the odd one', (key) => {
    const body = { [key]: [{ name: 'a' }, { id: 'row-2' }, null, { name: 'b' }] };
    const page = mapVonHalskyRecords(body, readName);
    expect(page.records).toEqual(['a', 'b']);
    expect(page.skipped).toEqual([
      { index: 1, id: 'row-2', reason: 'no name' },
      { index: 2, id: null, reason: expect.any(String) },
    ]);
  });

  it.each([undefined, {}, { data: 'x' }, []])('should refuse %p instead of reading it as empty', (body) => {
    expect(() => mapVonHalskyRecords(body, readName)).toThrow(VonHalskyUnreadableAnswerException);
  });
});
