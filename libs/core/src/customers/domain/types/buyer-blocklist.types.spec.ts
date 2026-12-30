import {
  addressBlocklistKey,
  formatBlocklistAddress,
  phoneBlocklistKey,
  readBuyerBlocklistHits,
  taxIdBlocklistKey,
} from './buyer-blocklist.types';

const POLNA = { address1: 'ul. Polna 4/12', postcode: '00-625', city: 'Warszawa', countryIso2: 'PL' };

describe('buyer blocklist keys', () => {
  it.each(['+48 600 100 222', '600-100-222', '0048600100222', '(48) 600 100 222'])(
    'should read %s as the same phone number',
    (phone) => {
      expect(phoneBlocklistKey(phone)).toBe('600100222');
    }
  );

  it.each([undefined, null, '', '123', 'brak'])('should not compare by the phone %s', (phone) => {
    expect(phoneBlocklistKey(phone)).toBeNull();
  });

  it.each(['1112223344', '111-222-33-44', 'PL1112223344', 'pl 111 222 33 44'])(
    'should read %s as the same tax id',
    (taxId) => {
      expect(taxIdBlocklistKey(taxId)).toBe('1112223344');
    }
  );

  it('should not compare by an empty tax id', () => {
    expect(taxIdBlocklistKey(' - ')).toBeNull();
    expect(taxIdBlocklistKey(null)).toBeNull();
  });

  it('should ignore case, accents, punctuation and where the flat number was typed', () => {
    const key = addressBlocklistKey(POLNA);
    expect(addressBlocklistKey({ ...POLNA, address1: 'POLNA 4', address2: '12', postcode: '00625', city: 'warszawa' })).toBe(key);
    expect(addressBlocklistKey({ address1: 'Łąkowa 1', postcode: '1', countryIso2: 'pl' })).toBe(
      addressBlocklistKey({ address1: 'ulica lakowa 1', postcode: '1', countryIso2: 'PL' })
    );
  });

  it('should keep different addresses apart', () => {
    const key = addressBlocklistKey(POLNA);
    expect(addressBlocklistKey({ ...POLNA, address1: 'Polna 5/12' })).not.toBe(key);
    expect(addressBlocklistKey({ ...POLNA, address1: 'Polna 41/2' })).not.toBe(key);
    expect(addressBlocklistKey({ ...POLNA, address1: 'Polna 412' })).not.toBe(key);
    expect(addressBlocklistKey({ ...POLNA, postcode: '00-626' })).not.toBe(key);
    expect(addressBlocklistKey({ ...POLNA, countryIso2: 'CZ' })).not.toBe(key);
  });

  it('should not compare by an incomplete address', () => {
    expect(addressBlocklistKey({ ...POLNA, address1: ' ' })).toBeNull();
    expect(addressBlocklistKey({ ...POLNA, postcode: '' })).toBeNull();
    expect(addressBlocklistKey(null)).toBeNull();
  });

  it('should format an address on one line', () => {
    expect(formatBlocklistAddress(POLNA)).toBe('ul. Polna 4/12, 00-625 Warszawa, PL');
  });
});

describe('readBuyerBlocklistHits', () => {
  const hit = {
    entryId: 'e1',
    type: 'email',
    valueHash: 'abc',
    connectionId: null,
    addedByUsername: 'anna',
    addedAt: '2026-01-01T00:00:00.000Z',
  };

  it('should drop a stored reason: it is free text an erase cannot reach', () => {
    expect(readBuyerBlocklistHits([{ ...hit, reason: 'Jan K.' }])).toEqual([hit]);
  });

  it('should keep readable hits and drop the rest', () => {
    expect(readBuyerBlocklistHits([hit, { ...hit, type: 'ip' }, null, 'x'])).toEqual([hit]);
    expect(readBuyerBlocklistHits(null)).toEqual([]);
  });
});
