/**
 * Bench Packing Slip Service (#4369)
 *
 * Builds the priceless packing slip of a GIFT order's parcel. It reads only what
 * the slip may carry - the recipient's address lines, what is in THIS box and the
 * buyer's message - and hands exactly that to the renderer, whose input type has
 * no price field at all.
 *
 * `null` means "this order is not a present", which is a state and not a failure:
 * the controller answers it with its own coded 404 rather than printing a slip no
 * one asked for.
 *
 * @module apps/api/src/bench/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  type FulfillmentWorkView,
  type IFulfillmentWorklistService,
} from '@openlinker/core/fulfillment';
import { ORDER_RECORD_SERVICE_TOKEN, IOrderRecordService } from '@openlinker/core/orders';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';

import {
  renderPackingSlipPdf,
  type PackingSlipInput,
} from '../packing-slip/packing-slip.renderer';
import { readOrderReference } from '../bench-order-facts';

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The label's own recipient lines: name, street, "postcode city", country. Nothing else. */
function recipientLinesOf(snapshot: Record<string, unknown>): string[] {
  const raw = snapshot.shippingAddress;
  if (typeof raw !== 'object' || raw === null) return [];
  const address = raw as Record<string, unknown>;
  const name = [text(address.firstName), text(address.lastName)]
    .filter((part): part is string => part !== null)
    .join(' ');
  const company = text(address.company);
  const street = [text(address.address1), text(address.address2)]
    .filter((part): part is string => part !== null)
    .join(' ');
  const city = [text(address.postalCode), text(address.city)]
    .filter((part): part is string => part !== null)
    .join(' ');
  return [name.length > 0 ? name : null, company, street.length > 0 ? street : null, city.length > 0 ? city : null, text(address.country)].filter(
    (line): line is string => line !== null
  );
}

@Injectable()
export class BenchPackingSlipService {
  constructor(
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService
  ) {}

  async build(work: FulfillmentWorkView): Promise<PackingSlipInput | null> {
    const [order] = await this.orders.findByIds([work.orderId]);
    if (order === undefined || !order.isGiftOrder) return null;

    const variantIds = [...new Set(work.lines.map((line) => line.productVariantId))];
    const variants = variantIds.length === 0 ? [] : await this.products.getVariantsByIds(variantIds);
    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    const products = productIds.length === 0 ? [] : await this.products.getProductsByIds(productIds);
    const variantById = new Map(variants.map((variant) => [variant.id, variant]));
    const productById = new Map(products.map((product) => [product.id, product]));

    const siblings = (await this.worklist.listSiblingWorkIds([work.orderId])).get(work.orderId) ?? [
      work.id,
    ];
    const index = siblings.indexOf(work.id);

    return {
      orderReference: readOrderReference(order) ?? work.orderId,
      parcel: siblings.length > 1 ? { index: index >= 0 ? index + 1 : 1, total: siblings.length } : null,
      recipientLines: recipientLinesOf(order.orderSnapshot),
      lines: work.lines
        .map((line) => {
          const variant = variantById.get(line.productVariantId);
          return {
            name: productById.get(variant?.productId ?? '')?.name ?? variant?.sku ?? '-',
            sku: variant?.sku ?? null,
            quantity: Math.max(0, line.totalQuantity - line.cancelledQuantity),
          };
        })
        .filter((line) => line.quantity > 0),
      buyerNote: order.buyerNote,
    };
  }

  async render(work: FulfillmentWorkView): Promise<Buffer | null> {
    const input = await this.build(work);
    return input === null ? null : await renderPackingSlipPdf(input);
  }
}
