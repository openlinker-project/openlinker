import { isMailboxUsed, mailboxUsage } from './mailbox-usage';

const conn = (id: string, mailboxId?: string) => ({
  id,
  name: `Conn ${id}`,
  config: mailboxId ? { buyerEmails: { enabled: true, templates: {}, mailboxId } } : {},
});

const rule = (id: string, senders?: Record<string, string>) => ({
  id,
  name: `Rule ${id}`,
  trigger: 'order.shipped' as const,
  actions: [
    {
      action: 'send-email' as const,
      recipient: { kind: 'buyer' as const },
      subject: 's',
      body: 'b',
      ...(senders ? { senders } : {}),
    },
  ],
});

describe('mailboxUsage', () => {
  it('should list the connections defaulting to the mailbox and the rules picking it', () => {
    const usage = mailboxUsage(
      'mb-1',
      false,
      [conn('a', 'mb-1'), conn('b', 'mb-2'), conn('c')],
      [rule('r1', { b: 'mb-1' }), rule('r2', { a: 'none' }), rule('r3')]
    );

    expect(usage).toEqual({
      account: false,
      connections: [{ id: 'a', name: 'Conn a' }],
      rules: [{ id: 'r1', name: 'Rule r1', trigger: 'order.shipped' }],
    });
    expect(isMailboxUsed(usage)).toBe(true);
  });

  it('should count a mailbox chosen for account emails as used', () => {
    expect(isMailboxUsed(mailboxUsage('mb-1', true, [], []))).toBe(true);
    expect(isMailboxUsed(mailboxUsage('mb-1', false, [conn('a')], [rule('r1')]))).toBe(false);
  });

  it('should count a connection that lists the mailbox as one of its other addresses (#4472)', () => {
    const listing = {
      id: 'd',
      name: 'Conn d',
      config: {
        buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-2', addresses: [{ mailboxId: 'mb-1', label: 'shipping' }] },
      },
    };
    const usage = mailboxUsage('mb-1', false, [listing], []);
    expect(usage.connections).toEqual([{ id: 'd', name: 'Conn d' }]);
    expect(isMailboxUsed(usage)).toBe(true);
  });
});
