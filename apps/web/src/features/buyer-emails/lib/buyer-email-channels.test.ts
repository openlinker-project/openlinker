import { describe, expect, it } from 'vitest';
import { channelsFor, countOutcomes, outcomeOf, textToEditorHtml, withSender } from './buyer-email-channels';

const boxes = [
  { id: 'mb-shop', fromAddress: 'kontakt@shop.pl', fromName: 'Shop' },
  { id: 'mb-inv', fromAddress: 'faktury@shop.pl', fromName: 'Shop' },
];
const shop = { id: 'c-shop', name: 'Shop', marketplace: false, defaultMailboxId: 'mb-shop' };
const erli = { id: 'c-erli', name: 'Erli', marketplace: true, defaultMailboxId: null };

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
    expect(channelsFor([shop, erli], 'order-confirmed')).toEqual({ listed: [shop], marketplaceCount: 1 });
  });

  it('should list every channel for a template a marketplace may send', () => {
    expect(channelsFor([shop, erli], 'shipped').listed).toHaveLength(2);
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

describe('textToEditorHtml', () => {
  it('should turn paragraphs and line breaks into html and escape markup', () => {
    expect(textToEditorHtml('Hi <b>\nline\n\nBye')).toBe('<p>Hi &lt;b&gt;<br>line</p><p>Bye</p>');
  });
});
