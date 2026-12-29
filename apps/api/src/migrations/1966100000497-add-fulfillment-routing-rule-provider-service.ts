import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Add fulfillment_routing_rules.provider_service_id (#4497)
 *
 * A broker connection (Furgonetka) resells many carrier services, and nothing
 * told it which one a routed delivery method ships with: the adapter only saw
 * the raw source method id, which means nothing to a broker. The rule now names
 * an id from the processor's shipping-service catalog.
 *
 * Nullable with no default and no backfill: own-contract carriers have no
 * catalog, so every existing rule keeps resolving exactly as before.
 */
export class AddFulfillmentRoutingRuleProviderService1966100000497 implements MigrationInterface {
  name = 'AddFulfillmentRoutingRuleProviderService1966100000497';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "fulfillment_routing_rules"
        ADD COLUMN IF NOT EXISTS "provider_service_id" character varying(64)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "fulfillment_routing_rules"
        DROP COLUMN IF EXISTS "provider_service_id"
    `);
  }
}
