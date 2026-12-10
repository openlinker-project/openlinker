/**
 * eparagony.pl Connection Tester - permission report (#4459)
 *
 * The fetch double plays the vendor's OAuth host as observed on the sandbox: a
 * refused scope answers `400 invalid_scope` naming only the FIRST refused scope
 * in request order, and an unknown scope is silently left out of the granted
 * `scope` field.
 *
 * @module libs/integrations/eparagony/src/infrastructure/adapters/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import {
  EPARAGONY_REQUIRED_PERMISSIONS,
  EparagonyConnectionTesterAdapter,
} from '../eparagony-connection-tester.adapter';

interface VendorState {
  /** Scopes the client is allowed; any other requested scope is refused. */
  allowed: string[];
  /** Scopes the vendor grants silently-less (unknown names), dropped from `scope`. */
  silentlyDropped?: string[];
  tokenStatus?: number;
  printerStatus?: number;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeVendor(state: VendorState): jest.Mock {
  return jest.fn().mockImplementation((url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith('/auth/token')) {
      if (state.tokenStatus !== undefined) {
        return Promise.resolve(jsonResponse(state.tokenStatus, { error: 'invalid_client' }));
      }
      const requested = new URLSearchParams(String(init?.body)).get('scope')?.split(' ') ?? [];
      const dropped = state.silentlyDropped ?? [];
      const refused = requested.find((s) => !state.allowed.includes(s) && !dropped.includes(s));
      if (refused !== undefined) {
        return Promise.resolve(
          jsonResponse(400, {
            error: 'invalid_scope',
            error_description: 'requested scope is not allowed',
            scope: refused,
          }),
        );
      }
      const granted = requested.filter((s) => !dropped.includes(s));
      return Promise.resolve(
        jsonResponse(200, { access_token: 'tok', expires_in: 3600, scope: granted.join(' ') }),
      );
    }
    if (url.includes('/printers/')) {
      const status = state.printerStatus ?? 200;
      return Promise.resolve(
        status === 200
          ? jsonResponse(200, { status: 'INACTIVE' })
          : jsonResponse(status, { message: 'Access denied' }),
      );
    }
    return Promise.resolve(jsonResponse(404, {}));
  });
}

const makeConnection = (over: {
  enabledCapabilities?: string[];
  device?: string;
} = {}): Connection =>
  ({
    id: 'conn-1',
    platformType: 'eparagony',
    name: 'ep',
    status: 'active',
    credentialsRef: 'db:eparagony-1',
    enabledCapabilities: over.enabledCapabilities ?? ['Fiscalization', 'Invoicing'],
    config: {
      environment: 'sandbox',
      posId: 'pos-10',
      ...(over.device === undefined ? {} : { fiscalDeviceUniqueNumber: over.device }),
    },
  }) as unknown as Connection;

const resolver = {
  get: jest.fn().mockResolvedValue({ clientId: 'cid', clientSecret: 's3cret' }),
} as unknown as CredentialsResolverPort;

function makeTester(fetchImpl: jest.Mock): EparagonyConnectionTesterAdapter {
  const http = { forConnection: () => fetchImpl } as unknown as HttpTransportFactoryPort;
  return new EparagonyConnectionTesterAdapter(http);
}

const ALL = ['document_create', 'ecommerce', 'printer_get'];

describe('EparagonyConnectionTesterAdapter', () => {
  it('should declare every scope by its own code', () => {
    expect(EPARAGONY_REQUIRED_PERMISSIONS.map((p) => p.code)).toEqual(ALL);
  });

  it('should pass and list the KSeF lane as unchecked when every scope is granted', async () => {
    const fetchImpl = makeVendor({ allowed: ALL });
    const result = await makeTester(fetchImpl).test(makeConnection({ device: 'DEV-1' }), resolver);

    expect(result.success).toBe(true);
    expect(result.permissions?.missing).toEqual([]);
    expect(result.permissions?.unchecked).toEqual([{ kind: 'document-lane', label: 'KSeF' }]);
    // One token request, one device read.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('should name every refused scope when the vendor refuses them one at a time', async () => {
    const fetchImpl = makeVendor({ allowed: ['ecommerce'] });
    const result = await makeTester(fetchImpl).test(makeConnection({ device: 'DEV-1' }), resolver);

    expect(result.success).toBe(false);
    expect(result.outcome).toBe('missing-permissions');
    expect(result.permissions?.missing.map((m) => m.code)).toEqual([
      'document_create',
      'printer_get',
    ]);
    // Two refusals, then the token; printer_get refused so no device read.
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('should report a requested scope missing from the granted set as missing when it is silently dropped', async () => {
    const fetchImpl = makeVendor({ allowed: ALL, silentlyDropped: ['ecommerce'] });
    const result = await makeTester(fetchImpl).test(makeConnection(), resolver);

    expect(result.outcome).toBe('missing-permissions');
    expect(result.permissions?.missing.map((m) => m.code)).toEqual(['ecommerce']);
  });

  it('should report printer_get missing when the device read answers 403', async () => {
    const fetchImpl = makeVendor({ allowed: ALL, printerStatus: 403 });
    const result = await makeTester(fetchImpl).test(makeConnection({ device: 'DEV-1' }), resolver);

    expect(result.outcome).toBe('missing-permissions');
    expect(result.permissions?.missing.map((m) => m.code)).toEqual(['printer_get']);
  });

  it('should keep the soft note and pass when the device reports INACTIVE', async () => {
    const fetchImpl = makeVendor({ allowed: ALL });
    const result = await makeTester(fetchImpl).test(makeConnection({ device: 'DEV-1' }), resolver);

    expect(result.success).toBe(true);
    expect(result.message).toContain('reports "INACTIVE"');
  });

  it('should not require printer_get when no fiscal device is configured', async () => {
    const fetchImpl = makeVendor({ allowed: ['document_create', 'ecommerce'] });
    const result = await makeTester(fetchImpl).test(makeConnection(), resolver);

    expect(result.success).toBe(true);
    const body = String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body);
    expect(body).not.toContain('printer_get');
  });

  it('should not require printer_get nor list KSeF when only Invoicing or only Fiscalization is enabled', async () => {
    const invoicingOnly = await makeTester(makeVendor({ allowed: ['document_create', 'ecommerce'] })).test(
      makeConnection({ enabledCapabilities: ['Invoicing'], device: 'DEV-1' }),
      resolver,
    );
    expect(invoicingOnly.success).toBe(true);

    const fiscalOnly = await makeTester(makeVendor({ allowed: ALL })).test(
      makeConnection({ enabledCapabilities: ['Fiscalization'] }),
      resolver,
    );
    expect(fiscalOnly.permissions?.unchecked).toEqual([]);
  });

  it('should keep the previous outcome when the credentials are rejected', async () => {
    const fetchImpl = makeVendor({ allowed: ALL, tokenStatus: 401 });
    const result = await makeTester(fetchImpl).test(makeConnection(), resolver);

    expect(result.success).toBe(false);
    expect(result.status).toBe(401);
    expect(result.outcome).toBeUndefined();
    expect(result.permissions).toBeUndefined();
  });
});
