import { describe, expect, it } from 'vitest';
import { readConnectionAddresses, withConnectionAddresses } from './connection-mailbox';
import { addressLabelText } from './address-label';

describe('connection addresses (#4472)', () => {
  it('should read the list and drop the default, duplicates and unnamed entries', () => {
    const config = {
      buyerEmails: {
        enabled: false,
        mailboxId: 'def',
        addresses: [
          { mailboxId: 'ship', label: 'shipping' },
          { mailboxId: 'def', label: 'orders' },
          { mailboxId: 'ship', label: 'again' },
          { mailboxId: 'x', label: '  ' },
          'junk',
        ],
      },
    };
    expect(readConnectionAddresses(config)).toEqual([{ mailboxId: 'ship', label: 'shipping' }]);
  });

  it('should write the default and the list together and keep every other key', () => {
    const next = withConnectionAddresses({ rateLimit: 5, buyerEmails: { enabled: true, templates: {} } }, 'def', [
      { mailboxId: 'def', label: 'orders' },
      { mailboxId: 'books', label: ' Księgowość ' },
    ]);
    expect(next).toEqual({
      rateLimit: 5,
      buyerEmails: { enabled: true, templates: {}, mailboxId: 'def', addresses: [{ mailboxId: 'books', label: 'Księgowość' }] },
    });
  });

  it('should drop the key when the list is empty', () => {
    const next = withConnectionAddresses({ buyerEmails: { enabled: false, addresses: [{ mailboxId: 'a', label: 'x' }] } }, null, []);
    expect(next.buyerEmails).toEqual({ enabled: false });
  });

  it('should translate a ready-made name and show an own name as typed', () => {
    const labels = { orders: 'Zamówienia', shipping: 'Wysyłka', accounting: 'Księgowość', returns: 'Zwroty' };
    expect(addressLabelText('shipping', labels)).toBe('Wysyłka');
    expect(addressLabelText('Hurt B2B', labels)).toBe('Hurt B2B');
  });
});
