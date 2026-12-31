/**
 * The one place `BenchParcelView` -> `BenchParcelResponseDto` is spelled
 * (#3412, mockup-parity epic #3401).
 *
 * `BenchParcelController` and `BenchWorkController` (its `claim-next` route)
 * both need to serialise a parcel; before this each wrote its own
 * field-by-field mapping, which is exactly the shape where a field added to
 * one is silently missing from the other. Field-by-field, never a spread —
 * see `bench-parcel-response.dto.ts`'s module docblock for why.
 *
 * @module apps/api/src/bench/http/dto
 */
import { DEFAULT_PACK_POLICY } from '@openlinker/oms';

import type {
  BenchPackingPolicyView,
  BenchParcelRouteView,
  BenchParcelView,
} from '../../application/types/bench-parcel.types';
import type {
  BenchChannelResponseDto,
  BenchPackingPolicyResponseDto,
  BenchParcelResponseDto,
  BenchParcelRouteResponseDto,
} from './bench-parcel-response.dto';
import type { BenchChannelView } from '../../application/types/bench-channel.types';

export function toParcelResponseDto(view: BenchParcelView): BenchParcelResponseDto {
  return {
    workId: view.workId,
    version: view.version,
    orderId: view.orderId,
    orderReference: view.orderReference,
    buyerName: view.buyerName,
    totalAmount: view.totalAmount,
    currency: view.currency,
    carrierName: view.carrierName,
    route: toRouteResponseDto(view.route),
    channel: toChannelResponseDto(view.channel),
    channels: (view.channels ?? []).map((entry) => ({
      connectionId: entry.connectionId,
      role: entry.role,
      state: entry.state,
      at: entry.at,
    })),
    isGiftOrder: view.isGiftOrder ?? false,
    packingPolicy: toPackingPolicyResponseDto(view.packingPolicy),
    assignedToUserId: view.assignedToUserId,
    dispatchByAt: view.dispatchByAt,
    parcelIndex: view.parcelIndex,
    parcelTotal: view.parcelTotal,
    refusal: view.refusal,
    holdReason: view.holdReason,
    sourceChange:
      view.sourceChange === null
        ? null
        : { takeOut: view.sourceChange.takeOut.map((entry) => ({ ...entry })) },
    closedAt: view.closedAt,
    packedByUserId: view.packedByUserId,
    packedByName: view.packedByName ?? null,
    invoicePrintedAt: view.invoicePrintedAt,
    labelPrintedAt: view.labelPrintedAt,
    slipPrintedAt: view.slipPrintedAt ?? null,
    completedAt: view.completedAt,
    lines: view.lines.map((line) => ({
      workLineId: line.workLineId,
      bundle: line.bundle,
      gift: line.gift,
      productVariantId: line.productVariantId,
      name: line.name,
      sku: line.sku,
      ean: line.ean,
      gtin: line.gtin,
      requiredQuantity: line.requiredQuantity,
      verifiedQuantity: line.verifiedQuantity,
      imageUrl: line.imageUrl,
      attributes: line.attributes,
      binCode: line.binCode,
      packingSteps: line.packingSteps.map((step) => ({
        index: step.index,
        text: step.text,
        tickedAt: step.tickedAt,
      })),
      weightGrams: line.weightGrams,
      lengthMm: line.lengthMm,
      widthMm: line.widthMm,
      heightMm: line.heightMm,
    })),
    buyerNote: view.buyerNote,
    buyerNoteAt: view.buyerNoteAt,
    hasBuyerNote: view.hasBuyerNote,
    buyerNoteAcknowledgedAt: view.buyerNoteAcknowledgedAt,
    buyerNoteAcknowledgedByUserId: view.buyerNoteAcknowledgedByUserId,
    otherParcelBuyerNoteAcknowledgements: view.otherParcelBuyerNoteAcknowledgements.map((entry) => ({
      workId: entry.workId,
      parcelIndex: entry.parcelIndex,
      acknowledgedAt: entry.acknowledgedAt,
      acknowledgedByUserId: entry.acknowledgedByUserId,
    })),
    packerNotes: view.packerNotes.map((note) => ({
      id: note.id,
      body: note.body,
      authorUsername: note.authorUsername,
      createdAt: note.createdAt,
    })),
  };
}

/**
 * Field by field, like the rest of the parcel. The falsy test rather than
 * `=== null` is deliberate: a view built before #3958 (a partial fixture, a
 * cached shape) carries no `route` key at all, and that must serialise as
 * "not resolved" instead of throwing on a property read.
 */
function toRouteResponseDto(
  route: BenchParcelRouteView | null | undefined
): BenchParcelRouteResponseDto | null {
  if (!route) return null;
  return {
    processorKind: route.processorKind,
    processorName: route.processorName,
    fromRule: route.fromRule,
    processorAvailable: route.processorAvailable,
    methodLabel: route.methodLabel,
  };
}

/**
 * Optional on the input for the same reason `route` is: a cached shape from
 * before #4367 carries no `channel` key at all, and that must serialise as an
 * explicit `null`.
 */
export function toChannelResponseDto(
  channel: BenchChannelView | null | undefined
): BenchChannelResponseDto | null {
  if (!channel) return null;
  return {
    connectionId: channel.connectionId,
    name: channel.name,
    platformType: channel.platformType,
    salesSpace: channel.salesSpace && {
      id: channel.salesSpace.id,
      name: channel.salesSpace.name,
      color: channel.salesSpace.color,
    },
  };
}

/**
 * Field by field. A view built before #4394 carries no `packingPolicy`, which
 * must serialise as the defaults rather than throw on a property read.
 */
function toPackingPolicyResponseDto(
  policy: BenchPackingPolicyView | undefined
): BenchPackingPolicyResponseDto {
  return {
    doneCheck: policy?.doneCheck ?? DEFAULT_PACK_POLICY.doneCheck,
    afterDone: policy?.afterDone ?? DEFAULT_PACK_POLICY.afterDone,
    shelf: policy?.shelf ?? DEFAULT_PACK_POLICY.shelf,
    labelAtAcceptance: policy?.labelAtAcceptance ?? false,
  };
}
