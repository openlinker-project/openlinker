/**
 * ConnectionResponseDto — secret redaction unit tests (#1124, #1616)
 *
 * Verifies that the role-aware static factory never leaks raw config values
 * to non-admin callers (deny-by-default, not late-blanking), and that the
 * demo-mode-aware relaxation (#1616) only widens visibility for the
 * read-only 'viewer' role while a deployment is in demo mode — a production
 * 'operator', or any role outside demo mode, still gets a blanked config.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ConnectionResponseDto } from './connection-response.dto';
import type { Connection } from '@openlinker/core/identifier-mapping';

const baseConnection: Connection = {
  id: 'conn-uuid-001',
  platformType: 'prestashop',
  name: 'Test Store',
  status: 'active',
  config: { baseUrl: 'https://shop.example.com', apiKey: 'secret-key-123' },
  credentialsRef: 'db:conn-uuid-001',
  adapterKey: 'prestashop.webservice.v1',
  enabledCapabilities: ['ProductMaster'],
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-01T00:00:00Z'),
};

const supportedCapabilities = ['ProductMaster', 'InventoryMaster'];

describe('ConnectionResponseDto.fromDomain', () => {
  describe('config redaction', () => {
    it('should return full config for admin role', () => {
      const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'admin');
      expect(dto.config).toEqual({ baseUrl: 'https://shop.example.com', apiKey: 'secret-key-123' });
    });

    it('should return empty config for viewer role outside demo mode', () => {
      const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(dto.config).toEqual({});
    });

    it('should return empty config for viewer role when demo mode is explicitly disabled', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        null,
        'viewer',
        false
      );
      expect(dto.config).toEqual({});
    });

    it('should return real config for viewer role when demo mode is enabled (#1616)', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        null,
        'viewer',
        true
      );
      expect(dto.config).toEqual({
        baseUrl: 'https://shop.example.com',
        apiKey: 'secret-key-123',
      });
    });

    it('should still blank config for operator role even when demo mode is enabled (#1124 protection preserved)', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        null,
        'operator',
        true
      );
      expect(dto.config).toEqual({});
    });

    it('should return full config for admin role regardless of demo mode flag', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        null,
        'admin',
        false
      );
      expect(dto.config).toEqual({
        baseUrl: 'https://shop.example.com',
        apiKey: 'secret-key-123',
      });
    });

    it('should return empty config when role is undefined (no secret reaches unauthenticated callers)', () => {
      const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, undefined);
      expect(dto.config).toEqual({});
    });

    it('should return {} not null or undefined for non-admin — preserves FE Record<string,unknown> contract', () => {
      const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(dto.config).not.toBeNull();
      expect(dto.config).not.toBeUndefined();
      expect(typeof dto.config).toBe('object');
    });

    it('should never include secret field values in viewer response even when config has many keys', () => {
      const connection: Connection = {
        ...baseConnection,
        config: {
          apiKey: 'top-secret',
          webhookSecret: 'also-secret',
          baseUrl: 'https://shop.example.com',
          oauthClientId: 'client-id',
        },
      };
      const dto = ConnectionResponseDto.fromDomain(connection, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(Object.keys(dto.config)).toHaveLength(0);
    });
  });

  describe('non-sensitive fields', () => {
    it('should always project id, platformType, name, status regardless of role', () => {
      for (const role of ['admin', 'viewer', undefined] as const) {
        const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, role);
        expect(dto.id).toBe('conn-uuid-001');
        expect(dto.platformType).toBe('prestashop');
        expect(dto.name).toBe('Test Store');
        expect(dto.status).toBe('active');
      }
    });

    it('should always project supportedCapabilities regardless of role', () => {
      for (const role of ['admin', 'viewer', undefined] as const) {
        const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, role);
        expect(dto.supportedCapabilities).toEqual(['ProductMaster', 'InventoryMaster']);
      }
    });

    it('should derive credentialsBacked from credentialsRef prefix', () => {
      const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(dto.credentialsBacked).toBe(true);

      const envBacked: Connection = { ...baseConnection, credentialsRef: 'env:PRESTASHOP_KEY' };
      const dto2 = ConnectionResponseDto.fromDomain(envBacked, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(dto2.credentialsBacked).toBe(false);
    });

    it('should report archivable, defaulting to true (#3657)', () => {
      const dflt = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'admin');
      expect(dflt.archivable).toBe(true);
      const oms = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'admin', false, false, false);
      expect(oms.archivable).toBe(false);
    });

    it('should report the channel write switches to every role, defaulting to on (#4775)', () => {
      const dflt = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
        'parent-child', null, 'viewer');
      expect(dflt.sendsStock).toBe(true);
      expect(dflt.sendsPrices).toBe(true);

      const off: Connection = {
        ...baseConnection,
        config: { ...baseConnection.config, sendStock: false, sendPrices: false },
      };
      const dto = ConnectionResponseDto.fromDomain(off, supportedCapabilities,
        'parent-child', null, 'operator');
      expect(dto.config).toEqual({});
      expect(dto.sendsStock).toBe(false);
      expect(dto.sendsPrices).toBe(false);
    });

    describe('credentials after an archive / restore (#3657)', () => {
      it('should report a db-backed credential as editable and stored', () => {
        const dto = ConnectionResponseDto.fromDomain(baseConnection, supportedCapabilities,
          'parent-child', null, 'admin', false, true);
        expect(dto.credentialsBacked).toBe(true);
        expect(dto.credentialsStored).toBe(true);
      });

      it('should report an empty ref as editable but not stored when the adapter needs credentials', () => {
        const restored: Connection = { ...baseConnection, status: 'disabled', credentialsRef: '' };
        const dto = ConnectionResponseDto.fromDomain(restored, supportedCapabilities,
          'parent-child', null, 'admin', false, true);
        expect(dto.credentialsBacked).toBe(true);
        expect(dto.credentialsStored).toBe(false);
      });

      it('should report an empty ref as not editable when the adapter takes no credentials', () => {
        const credentialLess: Connection = { ...baseConnection, credentialsRef: '' };
        const dto = ConnectionResponseDto.fromDomain(credentialLess, supportedCapabilities,
          'parent-child', null, 'admin', false, false);
        expect(dto.credentialsBacked).toBe(false);
        expect(dto.credentialsStored).toBe(false);
      });

      it('should keep an environment-variable ref not editable and not stored', () => {
        const envBacked: Connection = { ...baseConnection, credentialsRef: 'env:PRESTASHOP_KEY' };
        const dto = ConnectionResponseDto.fromDomain(envBacked, supportedCapabilities,
          'parent-child', null, 'admin', false, true);
        expect(dto.credentialsBacked).toBe(false);
        expect(dto.credentialsStored).toBe(false);
      });
    });

    it('should project the resolved variantGrouping regardless of role (#1924)', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'catalog-implicit',
        null,
        'viewer'
      );
      expect(dto.variantGrouping).toBe('catalog-implicit');
    });

    it('should project the resolved defaultRateLimit regardless of role (#1810)', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        { requestsPerMinute: 60, maxConcurrent: 4 },
        'viewer'
      );
      expect(dto.defaultRateLimit).toEqual({ requestsPerMinute: 60, maxConcurrent: 4 });
    });

    it('should project null defaultRateLimit when the adapter declares none (#1810)', () => {
      const dto = ConnectionResponseDto.fromDomain(
        baseConnection,
        supportedCapabilities,
        'parent-child',
        null,
        'admin'
      );
      expect(dto.defaultRateLimit).toBeNull();
    });
  });
});

describe('ConnectionResponseDto.fromDomain publicConfig (DEF-02)', () => {
  const ksef: Connection = {
    ...baseConnection,
    platformType: 'ksef',
    config: { env: 'prod', seller: { nip: '1189981779' }, allowCrossBorder: true },
  };

  it('should expose the declared scalar keys to an operator whose config is hidden', () => {
    const dto = ConnectionResponseDto.fromDomain(
      ksef, [], 'parent-child', null, 'operator', false, true, true, undefined, ['env'],
    );

    expect(dto.config).toEqual({});
    expect(dto.publicConfig).toEqual({ env: 'prod' });
  });

  it('should never expose an undeclared or structured key', () => {
    const dto = ConnectionResponseDto.fromDomain(
      ksef, [], 'parent-child', null, 'viewer', false, true, true, undefined, ['seller'],
    );

    expect(dto.publicConfig).toEqual({});
  });

  it('should expose a list of strings, copied, and drop a list holding anything else', () => {
    const amazon: Connection = {
      ...baseConnection,
      platformType: 'amazon',
      config: { marketplaceIds: ['A1PA6795UKMFR9', 'A1C3SOZRARQ6R3'], mixed: ['a', 1], nested: [['a']] },
    };

    const dto = ConnectionResponseDto.fromDomain(
      amazon, [], 'parent-child', null, 'operator', false, true, true, undefined,
      ['marketplaceIds', 'mixed', 'nested'],
    );

    expect(dto.config).toEqual({});
    expect(dto.publicConfig).toEqual({ marketplaceIds: ['A1PA6795UKMFR9', 'A1C3SOZRARQ6R3'] });
    expect(dto.publicConfig.marketplaceIds).not.toBe(amazon.config.marketplaceIds);
  });

  it('should default to an empty publicConfig', () => {
    const dto = ConnectionResponseDto.fromDomain(ksef, [], 'parent-child', null, 'operator');

    expect(dto.publicConfig).toEqual({});
  });
});
