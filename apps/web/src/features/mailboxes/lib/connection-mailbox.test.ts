import { describe, expect, it } from 'vitest';
import { connectionsMissingMailbox, readConnectionMailboxId, withConnectionMailbox } from './connection-mailbox';

describe('withConnectionMailbox', () => {
  it('should start a missing buyerEmails object switched off, so the server accepts it', () => {
    expect(withConnectionMailbox({ rateLimit: 5 }, 'mb-1')).toEqual({
      rateLimit: 5,
      buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-1' },
    });
  });

  it('should keep enabled and templates when setting and clearing the default', () => {
    const config = { buyerEmails: { enabled: true, templates: { shipped: { enabled: true } }, mailboxId: 'mb-1' } };
    expect(withConnectionMailbox(config, 'mb-2').buyerEmails).toEqual({
      enabled: true,
      templates: { shipped: { enabled: true } },
      mailboxId: 'mb-2',
    });
    expect(withConnectionMailbox(config, null).buyerEmails).toEqual({
      enabled: true,
      templates: { shipped: { enabled: true } },
    });
  });
});

describe('readConnectionMailboxId', () => {
  it('should read the id, and null for no object, no key or an empty string', () => {
    expect(readConnectionMailboxId({ buyerEmails: { enabled: true, mailboxId: 'mb-1' } })).toBe('mb-1');
    expect(readConnectionMailboxId({})).toBeNull();
    expect(readConnectionMailboxId({ buyerEmails: { mailboxId: '' } })).toBeNull();
  });
});

describe('connectionsMissingMailbox', () => {
  interface TestConnection {
    id: string;
    status: string;
    enabledCapabilities: string[];
    config: Record<string, unknown>;
  }
  const conn = (
    id: string,
    config: Record<string, unknown>,
    extra: Partial<{ status: string; caps: string[] }> = {},
  ): TestConnection => ({
    id,
    status: extra.status ?? 'active',
    enabledCapabilities: extra.caps ?? ['OrderSource'],
    config,
  });

  it('should list every order-taking connection with no default or a deleted one, whatever its old switch', () => {
    const result = connectionsMissingMailbox(
      [
        conn('ok', { buyerEmails: { enabled: true, mailboxId: 'mb-1' } }),
        conn('none', { buyerEmails: { enabled: true } }),
        conn('gone', { buyerEmails: { enabled: true, mailboxId: 'mb-9' } }),
        conn('off', { buyerEmails: { enabled: false } }),
        conn('archived', { buyerEmails: { enabled: true } }, { status: 'archived' }),
        conn('carrier', { buyerEmails: { enabled: true } }, { caps: ['ShippingProviderManager'] }),
      ],
      new Set(['mb-1']),
    );
    expect(result.map((c) => c.id)).toEqual(['none', 'gone', 'off']);
  });
});
