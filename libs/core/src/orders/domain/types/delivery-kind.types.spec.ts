import { readDeliveryKind } from './delivery-kind.types';

describe('readDeliveryKind', () => {
  const read = (methodName: string | null, hasPickupPoint = false, methodId: string | null = 'm1') =>
    readDeliveryKind({ methodId, methodName, hasPickupPoint });

  it('should read a chosen point as a locker, whatever the method is called', () => {
    expect(read('Allegro Paczkomaty InPost', true)).toBe('locker');
    expect(read(null, true, null)).toBe('locker');
  });

  it.each(['Allegro Kurier DPD', 'Standard', 'DHL', null])('should read %s as a courier', (name) => {
    expect(read(name)).toBe('courier');
  });

  it.each([
    'Odbiór osobisty',
    'Paczkomaty InPost',
    'List polecony',
    'Przesyłka elektroniczna',
    'Click & Collect',
    'Osobní odběr',
  ])('should not guess for %s', (name) => {
    expect(read(name)).toBeNull();
  });

  it('should know nothing without a method', () => {
    expect(read('Kurier', false, null)).toBeNull();
  });
});
