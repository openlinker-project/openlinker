/**
 * Move the label-time tracking notice from the carrier to the sales channels (#4465)
 *
 * Until #4465 a CARRIER connection decided, through
 * `config.shipping.notifyMarketplaceOnLabelPurchase`, that every shop it served
 * was told the parcel shipped as soon as the label was bought. The choice now
 * lives on each SALES CHANNEL as `config.shipping.trackingNoticeMoment`
 * (`'on-label' | 'on-handover'`, absent reads as `'on-handover'`).
 *
 * So each install keeps telling the same shops at the same moment, every
 * connection that took part in an order shipped through an opted-in carrier is
 * set to `'on-label'`. Everything else stays absent, i.e. `'on-handover'`.
 * "Took part" is an Order identifier mapping, the same store the lifecycle relay
 * fans out over; the carrier connection itself is skipped, because the relay
 * never told it (it is the relay's origin). A channel that already carries the
 * key is left alone: an operator set it.
 *
 * The carrier key stays in place and is no longer read.
 *
 * `down()` is a no-op: the new key is an ordinary operator setting by then, and
 * on reverted code it is simply not read.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MoveTrackingNoticeMomentToSalesChannels1966800000000 implements MigrationInterface {
  name = 'MoveTrackingNoticeMomentToSalesChannels1966800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "connections" AS channel
      SET "config" = jsonb_set(
        COALESCE(channel."config", '{}'::jsonb),
        '{shipping}',
        CASE
          WHEN jsonb_typeof(channel."config" -> 'shipping') = 'object'
            THEN channel."config" -> 'shipping'
          ELSE '{}'::jsonb
        END || jsonb_build_object('trackingNoticeMoment', 'on-label'),
        true
      )
      WHERE COALESCE(channel."config" -> 'shipping' ? 'trackingNoticeMoment', false) = false
        AND channel."id" IN (
          SELECT mapping."connectionId"
          FROM "identifier_mappings" AS mapping
          JOIN "shipments" AS shipment ON shipment."orderId" = mapping."internalId"
          JOIN "connections" AS carrier ON carrier."id" = shipment."connectionId"
          WHERE mapping."entityType" = 'Order'
            AND mapping."connectionId" <> shipment."connectionId"
            AND carrier."config" -> 'shipping' ->> 'notifyMarketplaceOnLabelPurchase' = 'true'
        )
    `);
  }

  public async down(): Promise<void> {
    // Nothing to undo: see the file header.
  }
}
