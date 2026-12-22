/**
 * Return receive API (#4624 E3)
 *
 * The bench's reads and writes for opening a returned parcel: the queue, one
 * parcel's view, the label lookup, and the writes the mockup's receive screen
 * makes - receive with a condition, set aside, extra units, an added product and
 * photos. Responses are parsed, never cast.
 *
 * @module apps/web/src/features/returns/api
 */
import { z } from 'zod/v4';

export const RETURN_ITEM_CONDITION_VALUES = ['new', 'opened', 'used', 'damaged'] as const;
export type ReturnItemCondition = (typeof RETURN_ITEM_CONDITION_VALUES)[number];

export const RETURN_SET_ASIDE_REASON_VALUES = ['repair', 'hold', 'send_back'] as const;
export type ReturnSetAsideReason = (typeof RETURN_SET_ASIDE_REASON_VALUES)[number];

const componentSchema = z.object({
  variantId: z.string(),
  name: z.string().nullable(),
  sku: z.string().nullable(),
  ean: z.string().nullable(),
  imageUrl: z.string().nullable(),
  perUnit: z.number(),
});

const lineSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  sku: z.string().nullable(),
  ean: z.string().nullable(),
  imageUrl: z.string().nullable(),
  quantityOrdered: z.number().nullable(),
  unitPriceGross: z
    .number()
    .nullish()
    .transform((v) => v ?? null),
  quantityAdvised: z.number(),
  quantityReceived: z.number(),
  quantityRestocked: z.number(),
  quantityScrapped: z.number(),
  quantitySetAside: z.number(),
  condition: z.string().nullable(),
  setAsideReason: z.string().nullable(),
  custodyState: z.string(),
  serialNumbers: z.array(z.string()),
  restockTo: z.string().nullable(),
  sourceRestocksOnReturn: z.boolean(),
  components: z.array(componentSchema),
});

const viewSchema = z.object({
  returnId: z.string(),
  displayNumber: z.string(),
  channelName: z.string().nullable(),
  platformType: z.string().nullable(),
  buyerName: z.string().nullable(),
  buyerComment: z.string().nullable(),
  reasonLabel: z.string().nullable(),
  // Absent from an older API reads as a return (#4624 E7).
  kind: z.enum(['return', 'complaint', 'exchange']).catch('return').default('return'),
  openedAt: z.string().nullable(),
  waybill: z.string().nullable(),
  lines: z.array(lineSchema),
});

const matchSchema = z.object({ returnId: z.string(), matchedBy: z.string() });
const disposeSchema = z.object({
  restockBlocked: z
    .object({ quantity: z.number(), reason: z.string(), detail: z.string().nullish() })
    .nullish(),
});

/** A restock the inventory master did not take: the units are disposed, the stock did not move. */
export interface ReturnRestockRefusal {
  quantity: number;
  reason: string;
  detail: string | null;
}
const photoSchema = z.object({ id: z.string() });
const photoListSchema = z.array(
  z.object({
    id: z.string(),
    returnLineId: z.string(),
    contentType: z.string(),
    createdAt: z.string(),
  })
);
export type ReturnPhoto = z.infer<typeof photoListSchema>[number];

export type ReturnReceiveLine = z.infer<typeof lineSchema>;
export type ReturnReceiveView = z.infer<typeof viewSchema>;
export type ReturnParcelMatch = z.infer<typeof matchSchema>;

export interface ReturnReceiveApi {
  queue: () => Promise<ReturnReceiveView[]>;
  view: (returnId: string) => Promise<ReturnReceiveView>;
  lookup: (code: string) => Promise<ReturnParcelMatch[]>;
  receive: (
    returnId: string,
    lineId: string,
    input: { quantity: number; condition?: ReturnItemCondition; note?: string }
  ) => Promise<void>;
  dispose: (
    returnId: string,
    lineId: string,
    input: { quantity: number; disposition: 'restock' | 'scrap'; returnedVariantIds?: string[] }
  ) => Promise<ReturnRestockRefusal | null>;
  setAside: (
    returnId: string,
    lineId: string,
    /** `quantity` is added to the units parked; with `relabel` it moves parked units to `reason`. */
    input: { quantity: number; reason: ReturnSetAsideReason; relabel?: boolean }
  ) => Promise<void>;
  adviseExtra: (
    returnId: string,
    lineId: string,
    input: { quantity: number; acknowledgeOverReturn?: boolean }
  ) => Promise<void>;
  addLine: (
    returnId: string,
    input: {
      quantity: number;
      sku?: string;
      name?: string;
      orderLineId?: string;
      acknowledgeOverReturn?: boolean;
    }
  ) => Promise<string>;
  addPhoto: (returnId: string, lineId: string, file: Blob) => Promise<string>;
  /** The photos taken while the parcel was checked, without their bytes (#4624 E7). */
  photos: (returnId: string) => Promise<ReturnPhoto[]>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

const enc = encodeURIComponent;
const linePath = (returnId: string, lineId: string, action: string): string =>
  `/returns/${enc(returnId)}/lines/${enc(lineId)}/${action}`;
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

export function createReturnReceiveApi(request: ApiRequest): ReturnReceiveApi {
  return {
    async queue(): Promise<ReturnReceiveView[]> {
      return z.array(viewSchema).parse(await request<unknown>('/returns/receive-queue'));
    },
    async view(returnId): Promise<ReturnReceiveView> {
      return viewSchema.parse(await request<unknown>(`/returns/${enc(returnId)}/receive-view`));
    },
    async lookup(code): Promise<ReturnParcelMatch[]> {
      return z
        .array(matchSchema)
        .parse(await request<unknown>(`/returns/lookup?code=${enc(code)}`));
    },
    async receive(returnId, lineId, input): Promise<void> {
      await request<unknown>(linePath(returnId, lineId, 'receive'), post(input));
    },
    async dispose(returnId, lineId, input): Promise<ReturnRestockRefusal | null> {
      const raw = await request<unknown>(linePath(returnId, lineId, 'dispose'), post(input));
      const blocked = disposeSchema.parse(raw ?? {}).restockBlocked;
      return blocked
        ? { quantity: blocked.quantity, reason: blocked.reason, detail: blocked.detail ?? null }
        : null;
    },
    async setAside(returnId, lineId, input): Promise<void> {
      await request<unknown>(linePath(returnId, lineId, 'set-aside'), post(input));
    },
    async adviseExtra(returnId, lineId, input): Promise<void> {
      await request<unknown>(linePath(returnId, lineId, 'advise-extra'), post(input));
    },
    async addLine(returnId, input): Promise<string> {
      const raw = await request<unknown>(`/returns/${enc(returnId)}/lines`, post(input));
      return z.object({ id: z.string() }).parse(raw).id;
    },
    async photos(returnId): Promise<ReturnPhoto[]> {
      return photoListSchema.parse(await request<unknown>(`/returns/${enc(returnId)}/photos`));
    },
    async addPhoto(returnId, lineId, file): Promise<string> {
      const form = new FormData();
      form.append('file', file, 'photo.jpg');
      const raw = await request<unknown>(`/returns/${enc(returnId)}/lines/${enc(lineId)}/photos`, {
        method: 'POST',
        body: form,
      });
      return photoSchema.parse(raw).id;
    },
  };
}
