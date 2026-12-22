import { decideBuyerEmail } from './buyer-email-gate.domain-service';

const base = {
  templateKey: 'shipped' as const,
  buyerAddress: 'a@b.pl',
  channelKind: 'shop' as const,
};

describe('decideBuyerEmail', () => {
  it('should send when the buyer has an address, with no connection switch involved', () => {
    expect(decideBuyerEmail(base)).toEqual({ decision: 'send' });
  });

  it('should suppress order-confirmed on a marketplace', () => {
    expect(
      decideBuyerEmail({ ...base, templateKey: 'order-confirmed', channelKind: 'marketplace' })
    ).toEqual({ decision: 'suppressed', reason: 'template-not-allowed-on-channel' });
  });

  it('should let a marketplace send a template it may send', () => {
    expect(decideBuyerEmail({ ...base, channelKind: 'marketplace' })).toEqual({ decision: 'send' });
  });

  it('should name the channel before the missing address', () => {
    expect(
      decideBuyerEmail({
        ...base,
        templateKey: 'order-confirmed',
        channelKind: 'marketplace',
        buyerAddress: null,
      })
    ).toMatchObject({ reason: 'template-not-allowed-on-channel' });
  });

  it.each([null, undefined, '', '  '])('should suppress when the buyer address is %p', (buyerAddress) => {
    expect(decideBuyerEmail({ ...base, buyerAddress })).toEqual({
      decision: 'suppressed',
      reason: 'no-buyer-address',
    });
  });
});
