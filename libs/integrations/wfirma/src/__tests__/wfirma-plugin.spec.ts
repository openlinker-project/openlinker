import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { WfirmaAdapterFactory } from '../application/wfirma-adapter.factory';
import { WfirmaApiError } from '../domain/exceptions/wfirma-api.error';
import { WfirmaRefusedError } from '../domain/exceptions/wfirma-refused.error';
import { WfirmaConnectionConfigShapeValidatorAdapter } from '../infrastructure/adapters/wfirma-connection-config-shape-validator.adapter';
import { WfirmaConnectionCredentialsShapeValidatorAdapter } from '../infrastructure/adapters/wfirma-connection-credentials-shape-validator.adapter';
import { WfirmaConnectionTesterAdapter } from '../infrastructure/adapters/wfirma-connection-tester.adapter';
import { WfirmaRetryClassifierAdapter } from '../infrastructure/adapters/wfirma-retry-classifier.adapter';
import { wfirmaAdapterManifest } from '../wfirma-plugin';

const KEYS = { accessKey: 'acc-secret', secretKey: 'sec-secret', appKey: 'app-secret' };

describe('wFirma plugin', () => {
  it('should advertise invoicing only', () => {
    expect(wfirmaAdapterManifest).toMatchObject({
      adapterKey: 'wfirma.api2.v1',
      platformType: 'wfirma',
      displayName: 'wFirma',
      supportedCapabilities: ['Invoicing'],
    });
  });

  describe('config validator', () => {
    const validator = new WfirmaConnectionConfigShapeValidatorAdapter('wFirma');

    it('should accept a full config and explicitly cleared settings', async () => {
      await validator.validate({
        companyId: '55',
        defaultPaymentMethod: 'payment_card',
        bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'S' },
      });
      await validator.validate({ companyId: '55', defaultPaymentMethod: null, bankAccount: null });
    });

    it.each([
      ['companyId', { companyId: undefined }],
      ['companyId', { companyId: '55&x=1' }],
      ['defaultPaymentMethod', { defaultPaymentMethod: 'barter' }],
      ['bankAccount.accountNumber', { bankAccount: { id: '1', bankName: 'S' } }],
    ])('should refuse a bad %s', async (path, override) => {
      const error: unknown = await validator
        .validate({ companyId: '55', ...override })
        .catch((e: unknown) => e);
      expect(JSON.stringify(error)).toContain(`"path":"${path}"`);
    });
  });

  it('should require all three keys without echoing them', async () => {
    const validator = new WfirmaConnectionCredentialsShapeValidatorAdapter('wFirma');
    await validator.validate(KEYS);
    const error = await validator.validate({ ...KEYS, appKey: ' ' }).catch((e: Error) => e);
    expect(String(error)).toContain('appKey');
    expect(String(error)).not.toContain('-secret');
  });

  it('should retry only what can change', () => {
    const classifier = new WfirmaRetryClassifierAdapter();
    expect(classifier.isNonRetryable(new WfirmaRefusedError('x'))).toBe(true);
    for (const code of ['ERROR', 'AUTH', 'ACCESS DENIED']) {
      expect(classifier.isNonRetryable(new WfirmaApiError('x', code))).toBe(true);
    }
    for (const code of ['OUT OF SERVICE', 'SNAPSHOT LOCK', 'TOTAL REQUESTS LIMIT EXCEEDED', null]) {
      expect(classifier.isNonRetryable(new WfirmaApiError('x', code))).toBe(false);
    }
    expect(classifier.isNonRetryable(new Error('someone else'))).toBe(false);
  });

  describe('connection tester', () => {
    const connection = {
      id: 'c1',
      config: { companyId: '55' },
      credentialsRef: 'db:1',
      enabledCapabilities: ['Invoicing'],
    } as unknown as Connection;
    const COMPANY = { status: { code: 'OK' }, companies: { 0: { company: { id: '55' } } } };
    const OK = { status: { code: 'OK' } };

    function test(
      answers: object[],
      target = connection,
      keys: object = KEYS
    ): ReturnType<WfirmaConnectionTesterAdapter['test']> {
      const queue = [...answers];
      const http = {
        forConnection: () => () => Promise.resolve(new Response(JSON.stringify(queue.shift()))),
      } as unknown as HttpTransportFactoryPort;
      const credentials = {
        get: () => Promise.resolve(keys),
      } as unknown as CredentialsResolverPort;
      return new WfirmaConnectionTesterAdapter(new WfirmaAdapterFactory(), http).test(
        target,
        credentials
      );
    }

    it('should pass for the chosen company and say KSeF was not checked', async () => {
      const result = await test([COMPANY, OK]);
      expect(result.success).toBe(true);
      expect(JSON.stringify(result.permissions)).toContain('KSeF');
    });

    it('should tell wrong keys, a wrong company and a missing permission apart', async () => {
      const keys = await test([{ status: { code: 'AUTH' } }]);
      const missing = await test([{ status: { code: 'NOT FOUND' } }]);
      const other = await test([{ ...COMPANY, companies: { 0: { company: { id: '99' } } } }]);
      const permission = await test([COMPANY, { status: { code: 'ACCESS DENIED' } }]);
      expect(keys).toMatchObject({ success: false, outcome: 'unauthorized' });
      expect(keys.message).toMatch(/keys/);
      expect(missing.message).toMatch(/company with this ID/);
      expect(other.message).toMatch(/company with this ID/);
      expect(permission.message).toMatch(/no permission/);
      expect(JSON.stringify([keys, missing, other, permission])).not.toContain('-secret');
    });

    it('should report a missing company or key as a setting to fix', async () => {
      const noCompany = await test([], { ...connection, config: {} } as unknown as Connection);
      const noKey = await test([], connection, { ...KEYS, appKey: '' });
      expect(noCompany).toMatchObject({ success: false, outcome: 'misconfigured' });
      expect(noKey).toMatchObject({ success: false, outcome: 'misconfigured' });
      expect(noKey.message).toMatch(/appKey/);
    });
  });
});
