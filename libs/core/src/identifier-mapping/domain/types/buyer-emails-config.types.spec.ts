import {
  readBuyerEmailsAddresses,
  NO_MAILBOX,
  readBuyerEmailsConfig,
  readBuyerEmailsDefaultMailbox,
  resolveBuyerEmailMailbox,
} from './buyer-emails-config.types';

const withDefault = (mailboxId?: string): Record<string, unknown> => ({
  buyerEmails: { enabled: true, templates: {}, ...(mailboxId ? { mailboxId } : {}) },
});

describe('resolveBuyerEmailMailbox (#4472)', () => {
  it('should use the mailbox the rule picked for the order connection', () => {
    expect(
      resolveBuyerEmailMailbox({
        senders: { 'conn-a': 'mb-rule' },
        connectionId: 'conn-a',
        connectionConfig: withDefault('mb-default'),
      })
    ).toEqual({ kind: 'mailbox', mailboxId: 'mb-rule' });
  });

  it('should honour "No mailbox" even when the connection has a default', () => {
    expect(
      resolveBuyerEmailMailbox({
        senders: { 'conn-a': NO_MAILBOX },
        connectionId: 'conn-a',
        connectionConfig: withDefault('mb-default'),
      })
    ).toEqual({ kind: 'off' });
  });

  it("should fall back to the connection's default when the rule picked nothing for it", () => {
    expect(
      resolveBuyerEmailMailbox({
        senders: { 'conn-b': 'mb-rule' },
        connectionId: 'conn-a',
        connectionConfig: withDefault('mb-default'),
      })
    ).toEqual({ kind: 'mailbox', mailboxId: 'mb-default' });
  });

  it('should never guess when neither the rule nor the connection names a mailbox', () => {
    expect(
      resolveBuyerEmailMailbox({ senders: undefined, connectionId: 'conn-a', connectionConfig: {} })
    ).toEqual({ kind: 'missing' });
  });
});

describe('readBuyerEmailsDefaultMailbox (#4472)', () => {
  it('should read the default whether or not buyer emails are switched on', () => {
    expect(
      readBuyerEmailsDefaultMailbox({ buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-1' } })
    ).toBe('mb-1');
    expect(readBuyerEmailsDefaultMailbox({ buyerEmails: { enabled: true, mailboxId: '' } })).toBeNull();
    expect(readBuyerEmailsDefaultMailbox(undefined)).toBeNull();
  });

  it('should carry the default on the parsed config and drop a legacy per-template From', () => {
    const parsed = readBuyerEmailsConfig({
      buyerEmails: {
        enabled: true,
        mailboxId: 'mb-1',
        templates: { shipped: { enabled: true, fromAddress: 'a@b.pl', replyTo: 'r@b.pl' } },
      },
    });

    expect(parsed).toEqual({
      enabled: true,
      mailboxId: 'mb-1',
      templates: { shipped: { enabled: true, replyTo: 'r@b.pl' } },
    });
  });
});

describe('readBuyerEmailsAddresses (#4472)', () => {
  it('should read named addresses, never repeating the default or one mailbox twice', () => {
    expect(
      readBuyerEmailsAddresses({
        buyerEmails: {
          enabled: false,
          mailboxId: 'def',
          addresses: [
            { mailboxId: 'ship', label: ' shipping ' },
            { mailboxId: 'def', label: 'orders' },
            { mailboxId: 'ship', label: 'twice' },
            { mailboxId: 'books', label: '' },
            null,
          ],
        },
      })
    ).toEqual([{ mailboxId: 'ship', label: 'shipping' }]);
  });

  it('should read no addresses from a connection that has none', () => {
    expect(readBuyerEmailsAddresses({})).toEqual([]);
  });
});
