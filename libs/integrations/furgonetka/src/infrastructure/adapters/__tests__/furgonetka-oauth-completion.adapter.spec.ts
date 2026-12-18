/**
 * FurgonetkaOAuthCompletionAdapter - unit tests
 */
import { OAuthCodeExchangeException } from '@openlinker/core/integrations';

import { FurgonetkaOAuthCompletionAdapter } from '../furgonetka-oauth-completion.adapter';

function reply(body: unknown, status = 200): jest.Mock {
  return jest.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('FurgonetkaOAuthCompletionAdapter', () => {
  it('should build the authorize URL on the environment API host', () => {
    const adapter = new FurgonetkaOAuthCompletionAdapter(jest.fn());

    const url = new URL(
      adapter.buildAuthorizationUrl({
        clientId: 'client',
        redirectUri: 'https://ol.example.com/integrations/furgonetka/connect/callback',
        state: 'st',
        config: { environment: 'sandbox' },
      }),
    );

    expect(url.origin + url.pathname).toBe('https://api.sandbox.furgonetka.pl/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('client');
    expect(url.searchParams.get('redirect_uri')).toBe('https://ol.example.com/integrations/furgonetka/connect/callback');
    expect(url.searchParams.get('state')).toBe('st');

    const production = adapter.buildAuthorizationUrl({
      clientId: 'c',
      redirectUri: 'https://x',
      state: 's',
      config: { environment: 'production' },
    });
    expect(production.startsWith('https://api.furgonetka.pl/oauth/authorize?')).toBe(true);
  });

  it('should exchange the code with Basic auth and return the credential blob', async () => {
    const fetchImpl = reply({ token_type: 'Bearer', expires_in: 2592000, access_token: 'jwt', refresh_token: 'def50' });
    const adapter = new FurgonetkaOAuthCompletionAdapter(fetchImpl);
    const before = Date.now();

    const blob = await adapter.exchangeCode({
      code: 'code-1',
      clientId: 'client',
      clientSecret: 'secret',
      redirectUri: 'https://ol.example.com/cb',
      config: { environment: 'sandbox' },
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.furgonetka.pl/oauth/token');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('code-1');
    expect(form.get('redirect_uri')).toBe('https://ol.example.com/cb');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('client:secret').toString('base64')}`,
    );
    expect(blob).toMatchObject({ accessToken: 'jwt', refreshToken: 'def50', clientId: 'client', clientSecret: 'secret' });
    const expiresAt = Date.parse(blob.expiresAt as string);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 2592000 * 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 2592000 * 1000);
  });

  it('should report a refused code as a code-exchange exception', async () => {
    const adapter = new FurgonetkaOAuthCompletionAdapter(
      reply({ error: 'invalid_grant', error_description: 'Authorization code has expired' }, 400),
    );

    await expect(
      adapter.exchangeCode({ code: 'old', clientId: 'c', clientSecret: 's', redirectUri: 'https://x', config: {} }),
    ).rejects.toBeInstanceOf(OAuthCodeExchangeException);
  });

  it('should take the actual company as the account identity', async () => {
    const fetchImpl = reply({
      companies: [
        { company_id: 1, name: 'Other', actual: false },
        { company_id: 524123, name: 'SILK SOFTWARE HOUSE', account_type: 'company', acl_role: 'user', actual: true },
      ],
    });
    const adapter = new FurgonetkaOAuthCompletionAdapter(fetchImpl);

    await expect(
      adapter.fetchAccountIdentity({ credentials: { accessToken: 'jwt' }, config: { environment: 'sandbox' } }),
    ).resolves.toEqual({ accountId: '524123', label: 'SILK SOFTWARE HOUSE' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.furgonetka.pl/account/companies');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer jwt');
    expect(headers.Accept).toBe('application/vnd.furgonetka.v1+json');
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('should throw when the identity read fails rather than anchor an unverified account', async () => {
    const adapter = new FurgonetkaOAuthCompletionAdapter(reply({ code: 'access_denied', message: 'Access denied' }, 401));

    await expect(
      adapter.fetchAccountIdentity({ credentials: { accessToken: 'jwt' }, config: { environment: 'sandbox' } }),
    ).rejects.toThrow(/account\/companies/);
  });
});
