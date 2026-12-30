import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { FakturowniaAdapterFactory } from '../application/fakturownia-adapter.factory';
import { FakturowniaApiError } from '../domain/exceptions/fakturownia-api.error';
import { FakturowniaRefusedError } from '../domain/exceptions/fakturownia-refused.error';
import { fakturowniaAdapterManifest } from '../fakturownia-plugin';
import { FakturowniaConnectionConfigShapeValidatorAdapter } from '../infrastructure/adapters/fakturownia-connection-config-shape-validator.adapter';
import { FakturowniaConnectionCredentialsShapeValidatorAdapter } from '../infrastructure/adapters/fakturownia-connection-credentials-shape-validator.adapter';
import { FakturowniaConnectionTesterAdapter } from '../infrastructure/adapters/fakturownia-connection-tester.adapter';
import { FakturowniaRetryClassifierAdapter } from '../infrastructure/adapters/fakturownia-retry-classifier.adapter';

describe('Fakturownia plugin', () => {
  it('should advertise invoicing only', () => {
    expect(fakturowniaAdapterManifest).toMatchObject({
      adapterKey: 'fakturownia.api.v1',
      platformType: 'fakturownia',
      supportedCapabilities: ['Invoicing'],
    });
  });

  describe('config validator', () => {
    const validator = new FakturowniaConnectionConfigShapeValidatorAdapter('Fakturownia');

    it('should accept a full config and explicitly cleared settings', async () => {
      await validator.validate({
        subdomain: 'acme',
        defaultPaymentMethod: 'transfer',
        bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'S' },
        annotationsDefault: { exemptionBasis: { kind: 'statute', text: 'art. 43' } },
        npTaxKind: 'export_service',
      });
      await validator.validate({
        subdomain: 'acme',
        defaultPaymentMethod: null,
        bankAccount: null,
        annotationsDefault: { exemptionBasis: null },
        npTaxKind: null,
      });
    });

    it.each([
      ['subdomain', { subdomain: 'evil.com' }],
      ['subdomain', { subdomain: undefined }],
      ['defaultPaymentMethod', { defaultPaymentMethod: 'barter' }],
      ['npTaxKind', { npTaxKind: 'x' }],
      ['bankAccount.accountNumber', { bankAccount: { id: '1', bankName: 'S' } }],
      ['annotationsDefault.exemptionBasis.kind', { annotationsDefault: { exemptionBasis: { text: 'x' } } }],
      ['annotationsDefault.exemptionBasis.text', { annotationsDefault: { exemptionBasis: { kind: 'other', text: ' ' } } }],
    ])('should refuse a bad %s', async (path, override) => {
      const error: unknown = await validator
        .validate({ subdomain: 'acme', ...override })
        .catch((e: unknown) => e);
      expect(JSON.stringify(error)).toContain(`"path":"${path}"`);
    });
  });

  it('should require a token without echoing it', async () => {
    const validator = new FakturowniaConnectionCredentialsShapeValidatorAdapter('Fakturownia');
    await validator.validate({ apiToken: 'abc' });
    await expect(validator.validate({ apiToken: ' ' })).rejects.toThrow(/apiToken/);
  });

  it('should retry only what can change', () => {
    const classifier = new FakturowniaRetryClassifierAdapter();
    expect(classifier.isNonRetryable(new FakturowniaRefusedError('x'))).toBe(true);
    expect(classifier.isNonRetryable(new FakturowniaApiError('x', 422))).toBe(true);
    for (const status of [408, 429, 503, null]) {
      expect(classifier.isNonRetryable(new FakturowniaApiError('x', status))).toBe(false);
    }
    expect(classifier.isNonRetryable(new Error('someone else'))).toBe(false);
  });

  describe('connection tester', () => {
    const connection = {
      id: 'c1',
      config: { subdomain: 'acme' },
      credentialsRef: 'db:1',
      enabledCapabilities: ['Invoicing'],
    } as unknown as Connection;
    const credentials = {
      get: () => Promise.resolve({ apiToken: 'secret-token' }),
    } as unknown as CredentialsResolverPort;

    function test(status: number, target = connection): ReturnType<FakturowniaConnectionTesterAdapter['test']> {
      const http = {
        forConnection: () => () => Promise.resolve(new Response('{}', { status })),
      } as unknown as HttpTransportFactoryPort;
      return new FakturowniaConnectionTesterAdapter(new FakturowniaAdapterFactory(), http).test(
        target,
        credentials
      );
    }

    it('should pass on a readable account and say KSeF was not checked', async () => {
      const result = await test(200);
      expect(result.success).toBe(true);
      expect(JSON.stringify(result.permissions)).toContain('KSeF');
    });

    it('should name the token and the subdomain on a 401', async () => {
      const result = await test(401);
      expect(result).toMatchObject({ success: false, status: 401, outcome: 'unauthorized' });
      expect(result.message).toMatch(/token.*subdomain/i);
      expect(JSON.stringify(result)).not.toContain('secret-token');
    });

    it('should report a missing subdomain as a setting to fix', async () => {
      const result = await test(200, { ...connection, config: {} } as unknown as Connection);
      expect(result).toMatchObject({ success: false, outcome: 'misconfigured' });
    });
  });
});
