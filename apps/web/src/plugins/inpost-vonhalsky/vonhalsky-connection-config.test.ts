/**
 * Tests for the InPost Von Halsky edit fields and their mapping to the stored
 * config.
 */
import { describe, expect, it } from 'vitest';
import { mergeStructuredIntoConfig } from '../../features/connections';
import { readFixedVonHalskyStore, vonHalskyConnectionConfig } from './vonhalsky-connection-config';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const STORED = { environment: 'stage', organizationId: ORGANIZATION_ID, masterCatalogConnectionId: 'shop-1' };

describe('vonHalskyConnectionConfig', () => {
  it('should read the stored settings into the form', () => {
    expect(vonHalskyConnectionConfig.readConfigToForm(STORED)).toEqual({
      vonHalskyEnvironment: 'stage',
      vonHalskyOrganizationId: ORGANIZATION_ID,
    });
  });

  it('should change one setting and keep the others', () => {
    const next = mergeStructuredIntoConfig(
      STORED,
      { vonHalskyEnvironment: 'production' },
      vonHalskyConnectionConfig,
    );
    expect(next).toEqual({ ...STORED, environment: 'production' });
  });

  it('should trim a pasted organization ID', () => {
    const next = vonHalskyConnectionConfig.applyToConfig({}, { vonHalskyOrganizationId: ` ${ORGANIZATION_ID} ` });
    expect(next.organizationId).toBe(ORGANIZATION_ID);
  });

  it('should refuse an organization ID that is not a UUID', () => {
    const rule = vonHalskyConnectionConfig.schemaShape.vonHalskyOrganizationId;
    expect(rule?.safeParse('12345').success).toBe(false);
    expect(rule?.safeParse(ORGANIZATION_ID).success).toBe(true);
  });

  it('should fix only the saved store fields that can be read', () => {
    expect(readFixedVonHalskyStore(STORED)).toEqual({ environment: 'stage', organizationId: ORGANIZATION_ID });
    expect(readFixedVonHalskyStore({ environment: 'qa', organizationId: '12345' })).toEqual({
      environment: null,
      organizationId: null,
    });
    expect(readFixedVonHalskyStore({})).toEqual({ environment: null, organizationId: null });
  });
});
