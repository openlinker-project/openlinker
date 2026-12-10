/**
 * Move the label-time tracking notice from the carrier to the sales channels (#4465)
 *
 * Until #4465 a CARRIER connection decided, through
 * `config.shipping.notifyMarketplaceOnLabelPurchase`, that every shop it served
 * was told the parcel shipped as soon as the label was bought. The choice now
 * lives on each SALES CHANNEL as `config.shipping.trackingNoticeMoment`
 * (`'on-label' | 'on-handover'`, absent reads as `'on-handover'`).
 *
 * Which channels keep `'on-label'`. The old setting described carriers, the new
 * one describes channels, so no backfill maps one onto the other exactly. Two
 * errors are possible and they are not equal: a channel wrongly left at
 * `'on-handover'` is told later than before (at the pickup or the operator's
 * click), while a channel wrongly set to `'on-label'` is told "shipped" for a
 * parcel still on the shelf, which cannot be recalled. So the backfill sets
 * `'on-label'` only where the old behaviour is proven, in two cases:
 *
 * 1. Whole install. At least one carrier has the toggle on and no carrier
 *    WITHOUT it ever bought an outbound label. Then every label OpenLinker
 *    bought told the order's channels at label time, so every connection that
 *    takes part in orders (OrderSource or OrderProcessorManager) keeps it,
 *    including a channel with no shipment yet. This is the usual one-carrier
 *    install, which a per-shipment rule would miss.
 * 2. Per channel. Otherwise a channel keeps it when MOST of its outbound
 *    shipments went through a carrier with the toggle on: a channel that once
 *    used that carrier but mostly ships through another was mostly told at the
 *    handover, and making it `'on-label'` for every carrier would send the early
 *    notice it never had. A tie stays at the default.
 *
 * "Took part" is an Order identifier mapping, the same store the lifecycle relay
 * fans out over; only `outbound` shipments count (a return label was never a
 * dispatch), and the carrier itself is skipped, because the relay never told it
 * (it is the relay's origin). A channel that already carries the key is left
 * alone: an operator set it. The changed channels, and the channels left out of
 * case 2 although they did have an opted-in shipment, are reported with
 * RAISE NOTICE so the release note can point at them.
 *
 * Also stamps the carrier-pickup cutoff (`shipping.carrierHandoverNotice.since`,
 * see `ShipmentStatusSyncService`) on every carrier, so a `generated` shipment
 * from before this deploy is not told on its next poll.
 *
 * The carrier key stays in place and is no longer read.
 *
 * `down()` is a no-op: the new key is an ordinary operator setting by then, and
 * on reverted code neither it nor the cursor is read.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Per-channel decision, shared by the update and the report. */
const DECISIONS = `
  opted AS (
    SELECT "id" FROM "connections"
    WHERE "config" -> 'shipping' ->> 'notifyMarketplaceOnLabelPurchase' = 'true'
  ),
  install_wide AS (
    SELECT EXISTS (SELECT 1 FROM opted)
      AND NOT EXISTS (
        SELECT 1 FROM "shipments" AS shipment
        WHERE shipment."direction" = 'outbound'
          AND shipment."connectionId" NOT IN (SELECT "id" FROM opted)
      ) AS yes
  ),
  per_channel AS (
    SELECT
      mapping."connectionId" AS channel_id,
      COUNT(*) FILTER (WHERE shipment."connectionId" IN (SELECT "id" FROM opted)) AS opted_count,
      COUNT(*) FILTER (WHERE shipment."connectionId" NOT IN (SELECT "id" FROM opted)) AS other_count
    FROM "identifier_mappings" AS mapping
    JOIN "shipments" AS shipment ON shipment."orderId" = mapping."internalId"
    WHERE mapping."entityType" = 'Order'
      AND shipment."direction" = 'outbound'
      AND mapping."connectionId" <> shipment."connectionId"
    GROUP BY mapping."connectionId"
  ),
  targets AS (
    SELECT channel."id"
    FROM "connections" AS channel, install_wide
    WHERE install_wide.yes
      AND (channel."enabledCapabilities" ? 'OrderSource'
        OR channel."enabledCapabilities" ? 'OrderProcessorManager')
    UNION
    SELECT channel_id FROM per_channel WHERE opted_count > other_count
  ),
  candidates AS (
    SELECT channel."id", channel."config"
    FROM "connections" AS channel
    WHERE channel."id" IN (SELECT "id" FROM targets)
      AND COALESCE(channel."config" -> 'shipping' ? 'trackingNoticeMoment', false) = false
  )
`;

export class MoveTrackingNoticeMomentToSalesChannels1966800000000 implements MigrationInterface {
  name = 'MoveTrackingNoticeMomentToSalesChannels1966800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        changed text;
        left_out text;
      BEGIN
        WITH ${DECISIONS},
        updated AS (
          UPDATE "connections" AS channel
          SET "config" = jsonb_set(
            COALESCE(candidates."config", '{}'::jsonb),
            '{shipping}',
            CASE
              WHEN jsonb_typeof(candidates."config" -> 'shipping') = 'object'
                THEN candidates."config" -> 'shipping'
              ELSE '{}'::jsonb
            END || jsonb_build_object('trackingNoticeMoment', 'on-label'),
            true
          )
          FROM candidates
          WHERE channel."id" = candidates."id"
          RETURNING channel."id"
        )
        SELECT string_agg("id"::text, ', ') INTO changed FROM updated;

        WITH ${DECISIONS}
        SELECT string_agg(per_channel.channel_id::text, ', ') INTO left_out
        FROM per_channel
        WHERE per_channel.opted_count > 0
          AND per_channel.channel_id NOT IN (SELECT "id" FROM targets);

        RAISE NOTICE '[4465] channels set to trackingNoticeMoment=on-label: %', COALESCE(changed, 'none');
        RAISE NOTICE
          '[4465] channels with a label-time notice before but mostly shipped through a carrier without it, left at on-handover: %',
          COALESCE(left_out, 'none');
      END$$;
    `);

    await queryRunner.query(`
      INSERT INTO "connection_cursors" ("connectionId", "cursorKey", "value")
      SELECT carrier."id", 'shipping.carrierHandoverNotice.since',
        to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      FROM "connections" AS carrier
      WHERE carrier."enabledCapabilities" ? 'ShippingProviderManager'
         OR carrier."id" IN (SELECT "connectionId" FROM "shipments")
      ON CONFLICT ("connectionId", "cursorKey") DO NOTHING
    `);
  }

  public async down(): Promise<void> {
    // Nothing to undo: see the file header.
  }
}
