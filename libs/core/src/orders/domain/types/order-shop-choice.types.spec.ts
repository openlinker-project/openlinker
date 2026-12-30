import { chooseOrderShop } from './order-shop-choice.types';

const choose = (config: Record<string, unknown>, isShop = false) =>
  chooseOrderShop({ connectionId: 'me', config, isShop });

describe('chooseOrderShop', () => {
  it('should name the chosen shop, also for a shop that sells products of another', () => {
    const named = { kind: 'named', connectionId: 'shop' };
    expect(choose({ masterCatalogConnectionId: 'shop' })).toEqual(named);
    expect(choose({ masterCatalogConnectionId: 'shop' }, true)).toEqual(named);
  });

  it.each([{}, { masterCatalogConnectionId: '' }, { masterCatalogConnectionId: null }, { catalogueMode: 'none' }, { catalogueMode: 'none', masterCatalogConnectionId: 'shop' }])(
    'should read %j as no choice',
    (config) => {
      expect(choose(config)).toEqual({ kind: 'every-shop' });
    }
  );

  it('should keep the orders of a shop in it', () => {
    const kept = { kind: 'nowhere', reason: 'kept-in-source-shop' };
    expect(choose({}, true)).toEqual(kept);
    expect(choose({ masterCatalogConnectionId: 'me' }, true)).toEqual(kept);
  });

  it('should put "no shop" before a shop named earlier', () => {
    expect(choose({ orderDestination: 'none', masterCatalogConnectionId: 'shop' })).toEqual({
      kind: 'nowhere',
      reason: 'account-without-shop',
    });
  });
});
