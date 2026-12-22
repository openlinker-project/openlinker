import { describe, expect, it } from 'vitest';
import {
  channelSenderOptions,
  channelsFor,
  countOutcomes,
  outcomeOf,
  withSender,
  withSenderByLabel,
} from './email-channels';

const boxes = [
  { id: 'mb-shop', fromAddress: 'kontakt@shop.pl', fromName: 'Shop' },
  { id: 'mb-inv', fromAddress: 'faktury@shop.pl', fromName: 'Shop' },
];
const shop = { id: 'c-shop', name: 'Shop', marketplace: false, defaultMailboxId: 'mb-shop', addresses: [] };
const erli = { id: 'c-erli', name: 'Erli', marketplace: true, defaultMailboxId: null, addresses: [] };

describe('outcomeOf', () => {
  it('should send from the channel default when the rule picks nothing', () => {
    expect(outcomeOf(shop, undefined, boxes)).toEqual({ kind: 'sends', mailbox: boxes[0], isDefault: true });
  });

  it('should send from the rule pick and say it is changed', () => {
    expect(outcomeOf(shop, 'mb-inv', boxes)).toMatchObject({ kind: 'sends', isDefault: false });
  });

  it('should read none as off', () => {
    expect(outcomeOf(shop, 'none', boxes)).toEqual({ kind: 'off' });
  });

  it('should read a channel with no default and no pick as no address', () => {
    expect(outcomeOf(erli, undefined, boxes)).toEqual({ kind: 'no-address' });
  });

  it('should read a deleted mailbox as no address, as the server sends nothing', () => {
    expect(outcomeOf(shop, 'mb-gone', boxes)).toEqual({ kind: 'no-address' });
  });
});

describe('channelsFor', () => {
  it('should leave marketplaces out of the order confirmation', () => {
    expect(channelsFor([shop, erli], false)).toEqual({ listed: [shop], marketplaceCount: 1 });
  });

  it('should list every channel for a template a marketplace may send', () => {
    expect(channelsFor([shop, erli], true).listed).toHaveLength(2);
  });
});

describe('countOutcomes / withSender', () => {
  it('should count each outcome', () => {
    expect(countOutcomes([shop, erli], { 'c-shop': 'none' }, boxes)).toEqual({ sends: 0, off: 1, 'no-address': 1 });
  });

  it('should drop the key when the pick is the channel default', () => {
    expect(withSender({ 'c-shop': 'mb-inv' }, shop, 'mb-shop')).toEqual({});
    expect(withSender({}, shop, 'mb-inv')).toEqual({ 'c-shop': 'mb-inv' });
  });
});

describe('channelSenderOptions (#4472)', () => {
  const box = (id: string): { id: string; fromAddress: string; fromName: string } => ({
    id,
    fromAddress: `${id}@shop.pl`,
    fromName: 'Shop',
  });
  const all = [box('default'), box('ship'), box('books'), box('other-shop')];
  const channel = {
    id: 'c1',
    name: 'Shop 1',
    marketplace: false,
    defaultMailboxId: 'default',
    addresses: [
      { mailboxId: 'ship', label: 'shipping' },
      { mailboxId: 'books', label: 'Księgowość B2B' },
    ],
  };

  it('should offer the default first, then only this channel addresses', () => {
    const options = channelSenderOptions(channel, undefined, all);
    expect(options.map((o) => [o.mailbox.id, o.label, o.isDefault])).toEqual([
      ['default', null, true],
      ['ship', 'shipping', false],
      ['books', 'Księgowość B2B', false],
    ]);
  });

  it('should keep an older pick that the channel no longer lists, so it is not lost', () => {
    expect(channelSenderOptions(channel, 'other-shop', all).map((o) => o.mailbox.id)).toContain('other-shop');
  });

  it('should skip an address whose mailbox was deleted', () => {
    expect(channelSenderOptions(channel, undefined, [box('default')]).map((o) => o.mailbox.id)).toEqual(['default']);
  });
});

describe('withSenderByLabel (#4472)', () => {
  const a = { id: 'a', name: 'A', marketplace: false, defaultMailboxId: 'a-def', addresses: [{ mailboxId: 'a-ship', label: 'shipping' }] };
  const b = { id: 'b', name: 'B', marketplace: false, defaultMailboxId: 'b-def', addresses: [{ mailboxId: 'b-ship', label: 'shipping' }] };
  const c = { id: 'c', name: 'C', marketplace: false, defaultMailboxId: 'c-def', addresses: [] };

  it('should send each channel from its own address with that name and count the rest', () => {
    const { senders, missing } = withSenderByLabel({ c: 'none' }, [a, b, c], 'shipping');
    expect(senders).toEqual({ a: 'a-ship', b: 'b-ship', c: 'none' });
    expect(missing).toBe(1);
  });
});
