/**
 * Capability Metadata Tests
 *
 * Unit coverage for the shared capability exclusivity helpers consumed by the
 * setup wizards and the ConnectionCapabilitiesPanel.
 */
import { describe, expect, it } from 'vitest';
import {
  capabilityConflictMessage,
  getCapabilityConflict,
  hasCapabilityConflict,
  hasMasterPublisherConflict,
} from './capability-metadata';

describe('getCapabilityConflict', () => {
  it('should report InventoryMaster as the blocker for OfferManager when selected', () => {
    expect(getCapabilityConflict(['InventoryMaster'], 'OfferManager')).toBe('InventoryMaster');
  });

  it('should report OfferManager as the blocker for InventoryMaster when selected', () => {
    expect(getCapabilityConflict(new Set(['OfferManager']), 'InventoryMaster')).toBe(
      'OfferManager'
    );
  });

  it('should return null when the counterpart is not selected', () => {
    expect(getCapabilityConflict(['ProductMaster', 'OrderSource'], 'OfferManager')).toBeNull();
  });

  it('should return null for capabilities outside any exclusivity pair', () => {
    expect(getCapabilityConflict(['InventoryMaster', 'OfferManager'], 'ProductMaster')).toBeNull();
  });
});

describe('hasCapabilityConflict', () => {
  it('should detect the InventoryMaster/OfferManager pair', () => {
    expect(hasCapabilityConflict(['ProductMaster', 'InventoryMaster', 'OfferManager'])).toBe(true);
  });

  it('should pass a set containing only one side of the pair', () => {
    expect(hasCapabilityConflict(['InventoryMaster', 'OrderSource'])).toBe(false);
    expect(hasCapabilityConflict(['OfferManager', 'ProductPublisher'])).toBe(false);
  });

  it('should pass an empty set', () => {
    expect(hasCapabilityConflict([])).toBe(false);
  });
});

describe('master and publisher exclusion (#3985)', () => {
  it('should block each of ProductMaster and ProductPublisher while the other is selected', () => {
    expect(getCapabilityConflict(['ProductMaster'], 'ProductPublisher')).toBe('ProductMaster');
    expect(getCapabilityConflict(['ProductPublisher'], 'ProductMaster')).toBe('ProductPublisher');
    expect(hasCapabilityConflict(['ProductMaster', 'ProductPublisher'])).toBe(true);
  });

  it('should explain the catalog conflict in its own words', () => {
    expect(capabilityConflictMessage('ProductMaster')).toContain('duplicates');
  });
});

describe('catalogue and offer-creating marketplace exclusion (#4182)', () => {
  const creatingMarketplace = ['ProductMaster', 'OfferManager', 'OfferCreator'];

  it('should block each of ProductMaster and OfferManager while the other is selected', () => {
    expect(getCapabilityConflict(['OfferManager'], 'ProductMaster', creatingMarketplace)).toBe(
      'OfferManager'
    );
    expect(getCapabilityConflict(['ProductMaster'], 'OfferManager', creatingMarketplace)).toBe(
      'ProductMaster'
    );
  });

  it('should allow the pair when the adapter creates no offers', () => {
    expect(
      getCapabilityConflict(['OfferManager'], 'ProductMaster', ['ProductMaster', 'OfferManager'])
    ).toBeNull();
  });

  it('should explain it as duplicates, not as a stock write-back conflict', () => {
    expect(capabilityConflictMessage('OfferManager', 'ProductMaster')).toContain(
      'Unavailable while Marketplace offers is selected'
    );
    expect(capabilityConflictMessage('OfferManager', 'ProductMaster')).toContain('duplicates');
  });
});

describe('capabilityConflictMessage', () => {
  it('should name the conflicting role in operator words, not by its code name', () => {
    expect(capabilityConflictMessage('InventoryMaster')).toContain(
      'Unavailable while Stock levels is selected'
    );
  });
});

describe('hasMasterPublisherConflict', () => {
  it('should match only the ProductMaster/ProductPublisher pair', () => {
    expect(hasMasterPublisherConflict(['ProductMaster', 'ProductPublisher'])).toBe(true);
    expect(hasMasterPublisherConflict(['InventoryMaster', 'OfferManager'])).toBe(false);
  });
});
