/**
 * Pack-bench API client (#2416, `W3b-3`)
 *
 * Two calls: read the bench's work, and move one parcel to the front of the
 * queue or back into deadline order.
 *
 * ## The expedite goes through the SHARED fulfilment action route
 *
 * `POST /fulfillment/works/:workId/actions/:action` is the one guarded action
 * endpoint (#2406), and its `:action` is validated against the same constant
 * the read model filters `supportedActions` with. Minting a bench-specific
 * write would have been a second door onto the same aggregate carrying its own
 * copy of the optimistic-token handling — the #1487 choke-point rule, one level
 * out. It also means the bench cannot offer a control the server would reject.
 *
 * @module apps/web/src/features/bench/api
 */
import {
  parseBenchActivityEntries,
  parseBenchBuyerNoteAcknowledgementResult,
  parseBenchClaimNextResult,
  parseBenchClaimResult,
  parseBenchSourceChangeTakenOutResult,
  parseBenchCompleteResult,
  parseBenchDocuments,
  parseBenchLabelReplaceResult,
  readReplaceRefusalReason,
  parseBenchMetrics,
  parseBenchPackedTodayList,
  parseBenchParcel,
  parseBenchPresence,
  parseBenchReceiptLink,
  parseBenchReopenResult,
  parseBenchUndoCompletionResult,
  parseBenchUndoResult,
  parseBenchUnlabelledParcelList,
  parseBenchVerificationResult,
} from './bench-parcel.schema';
import type {
  BenchActivityEntry,
  BenchBuyerNoteAcknowledgementResult,
  BenchClaimNextResult,
  BenchClaimResult,
  BenchSourceChangeTakenOutResult,
  BenchCompleteResult,
  BenchDocuments,
  BenchLabelReplaceInput,
  BenchLabelReplaceResult,
  BenchMetrics,
  BenchPackedTodayList,
  BenchParcel,
  BenchPresence,
  BenchReceiptLink,
  BenchReopenResult,
  BenchUndoCompletionResult,
  BenchUndoResult,
  BenchUnlabelledParcelList,
  BenchVerificationResult,
} from './bench-parcel.types';
import { ApiError } from '../../../shared/api/api-error';
import { parseBenchScanClassification, parseBenchWorkList } from './bench-work.schema';
import type { BenchScanClassification, BenchWorkList } from './bench-work.types';

export interface BenchApi {
  /**
   * What an unmatched scanned code IS (#4340, ADR-088 D11): `waybill` when it is
   * exactly a shipment's tracking number, `unknown` otherwise. Never an order.
   */
  classifyScan: (code: string) => Promise<BenchScanClassification>;
  /**
   * Everything routed to this bench's packing connection and accepted there.
   *
   * The scope is a property of the bench and the server decides it; a sales space
   * only narrows it (#4667), and is not read for a packer. The search field
   * filters rows the browser already holds.
   */
  listWork: (salesSpaceId?: string | null) => Promise<BenchWorkList>;
  /**
   * Move one parcel ahead of deadline order, or put it back.
   *
   * `action` is whichever of the pair the server offered in `supportedActions`
   * — the direction is never decided here. `expectedVersion` is the optimistic
   * token read with the row; a stale one answers 409.
   */
  setExpedited: (workId: string, action: string, expectedVersion: number) => Promise<void>;

  // ── #2418, Surfaces D/E/F ────────────────────────────────────────────────
  // Added to the SAME namespace rather than a second one: the bench reaches a
  // parcel THROUGH its work, and every route below is scoped by the server to
  // the work this bench may pack. A separate `benchParcels` client would say
  // otherwise, and would need its own copy of the same scoping story.

  /** What must go in this box, how far it has got, and whether it may be packed. */
  getParcel: (workId: string) => Promise<BenchParcel>;
  /**
   * Record one unit against one line — and shut the box when it was the last.
   *
   * The body names a LINE and a gesture, never a barcode: a scan and a
   * hand-confirm are the identical request, so the two cannot be told apart
   * downstream (D20). The scanned value is matched to a line in the browser and
   * never sent.
   */
  verifyUnit: (
    workId: string,
    input: { readonly workLineId: string; readonly gestureId: string }
  ) => Promise<BenchVerificationResult>;
  /** Reopen a box closed by mistake. `expectedVersion` is the token read with the parcel. */
  reopenParcel: (workId: string, expectedVersion?: number) => Promise<BenchReopenResult>;
  /**
   * Declare a closed parcel finished and off the bench (pack-bench
   * completion). `expectedVersion` is the token read with the parcel; a stale
   * one answers a `version-conflict` refusal with nothing written.
   */
  completeParcel: (workId: string, expectedVersion: number) => Promise<BenchCompleteResult>;
  /**
   * Take back a completion, and keep every scan (#3415).
   *
   * The way back from "done" that is not a reopen — a reopen unpacks the
   * whole box, this clears `completedAt` alone. `expectedVersion` is the
   * token read with the parcel, exactly as `completeParcel`'s is.
   */
  undoCompletion: (workId: string, expectedVersion: number) => Promise<BenchUndoCompletionResult>;
  /** The invoice that goes inside the box and the label that goes on it. */
  getDocuments: (workId: string) => Promise<BenchDocuments>;
  /** The rendered invoice for this parcel's own order. Creates nothing. */
  downloadInvoice: (workId: string) => Promise<Blob>;
  /**
   * A registered receipt's link for this parcel's own order (#3646). The route
   * answers JSON for a link artefact, so the bench can render a plain link.
   */
  getReceiptLink: (workId: string) => Promise<BenchReceiptLink>;
  /** A registered receipt's file for this parcel's own order (#3646). Creates nothing. */
  downloadReceipt: (workId: string) => Promise<Blob>;
  /** The priceless packing slip of a gift order's parcel (#4369). 404 when the order is not a gift. */
  downloadPackingSlip: (workId: string) => Promise<Blob>;
  /**
   * The rendered label for this parcel's own shipment (#3340).
   *
   * The ONLY print call the bench should make — `shipments.downloadLabel`
   * still exists for every other caller of a shipment's label, but it no
   * longer marks anything printed. This route does, because it is reachable
   * only through the WORK, which is what lets the stamp be attributed to a
   * packer's box rather than to any caller who happens to know a shipment id.
   */
  downloadLabel: (workId: string) => Promise<Blob>;
  /**
   * The same label, to LOOK at (#4335): served inline and never marks the label
   * printed, so showing it in the box is not claimed as a print.
   */
  downloadLabelPreview: (workId: string) => Promise<Blob>;
  /**
   * Cancel the box's label and buy a new one with corrected parcel data (#3655).
   *
   * Parcel data only - the server derives recipient and carrier method. A 409
   * refusal resolves as `{ outcome: 'refused', reason }` so the caller renders
   * WHICH refusal it was; every other error rejects.
   */
  replaceLabel: (
    workId: string,
    input: BenchLabelReplaceInput
  ) => Promise<BenchLabelReplaceResult>;
  /**
   * The same replacement by SHIPMENT id, for the order page (admin and operator): `POST /shipments/:id/label/replace`.
   * Same answers as {@link replaceLabel}; a refusal resolves, every other error rejects.
   */
  replaceShipmentLabel: (
    shipmentId: string,
    input: BenchLabelReplaceInput
  ) => Promise<BenchLabelReplaceResult>;
  /** Finished boxes with no label on them, here and in dispatch. */
  listUnlabelledParcels: (salesSpaceId?: string | null) => Promise<BenchUnlabelledParcelList>;

  // ── #3401 mockup-parity: undo, presence, claim, activity, metrics ──────

  /** Undo the single most recent scan on an OPEN parcel (#3405). */
  undoLastScan: (workId: string) => Promise<BenchUndoResult>;
  /**
   * A packer's "I cannot find this product" as a hold (#4353): the server fixes the reason to
   * `stock-shortfall` and answers the parcel as it now stands (held).
   */
  placeBenchHold: (workId: string, input: { workLineId: string; version: number }) => Promise<BenchParcel>;
  /** The same sentence as a note to the office, without stopping the box (#4353). */
  reportProductNotFound: (workId: string, input: { workLineId: string }) => Promise<BenchParcel>;
  /** Tick one packing step of a line (#4352). Idempotent; answers the parcel as it now stands. */
  tickPackingStep: (workId: string, workLineId: string, index: number) => Promise<BenchParcel>;
  /**
   * "Done, I took it out" (#3961): the packer took the extra units of an item
   * the shop lowered back out of the box. Answers the parcel as it now stands.
   */
  confirmSourceChangeTakenOut: (workId: string, workLineId: string) => Promise<BenchSourceChangeTakenOutResult>;
  /** Announce presence on this parcel, and learn whether someone else already has (#3406). */
  pingPresence: (workId: string) => Promise<BenchPresence>;
  /**
   * Record that the signed-in packer read THIS parcel's buyer note (#3539, D12).
   * Fill-once and idempotent per parcel; gates nothing, and is not a parcel
   * close. A refusal is a 200 with `outcome: 'refused'`.
   */
  acknowledgeBuyerNote: (workId: string) => Promise<BenchBuyerNoteAcknowledgementResult>;
  /** "Claim this parcel" — self-assign the CALLER, never anyone else (#3412). */
  claimParcel: (workId: string) => Promise<BenchClaimResult>;
  /** "Take next task" — server-picked from the same sorted, filtered worklist (#3412). */
  claimNext: (salesSpaceId?: string | null) => Promise<BenchClaimNextResult>;
  /** Recent activity for this parcel, newest first (#3411). */
  listActivity: (workId: string) => Promise<readonly BenchActivityEntry[]>;
  /** Parcels this bench has closed today, newest-closed first (#3413). */
  listPackedToday: (salesSpaceId?: string | null) => Promise<BenchPackedTodayList>;
  /** Packed-today count, its trend, and the cross-connection backlog (#3413). */
  getMetrics: (salesSpaceId?: string | null) => Promise<BenchMetrics>;
}

const inSalesSpace = (id?: string | null): string =>
  id ? `?salesSpaceId=${encodeURIComponent(id)}` : '';

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

interface ApiBlobRequest {
  (path: string, init?: RequestInit): Promise<Blob>;
}

export function createBenchApi(request: ApiRequest, requestBlob: ApiBlobRequest): BenchApi {
  const work = (workId: string): string => `/bench/work/${encodeURIComponent(workId)}`;

  return {
    async classifyScan(code): Promise<BenchScanClassification> {
      return parseBenchScanClassification(
        await request<unknown>(`/bench/scan/classify?code=${encodeURIComponent(code)}`)
      );
    },
    async listWork(salesSpaceId): Promise<BenchWorkList> {
      return parseBenchWorkList(await request<unknown>(`/bench/work${inSalesSpace(salesSpaceId)}`));
    },
    async setExpedited(workId, action, expectedVersion): Promise<void> {
      await request<unknown>(
        `/fulfillment/works/${encodeURIComponent(workId)}/actions/${encodeURIComponent(action)}`,
        { method: 'POST', body: JSON.stringify({ expectedVersion }) }
      );
    },

    async getParcel(workId): Promise<BenchParcel> {
      return parseBenchParcel(await request<unknown>(`${work(workId)}/parcel`));
    },
    async verifyUnit(workId, input): Promise<BenchVerificationResult> {
      return parseBenchVerificationResult(
        await request<unknown>(`${work(workId)}/verifications`, {
          method: 'POST',
          // Exactly these two fields, whichever control the packer touched.
          body: JSON.stringify({ workLineId: input.workLineId, gestureId: input.gestureId }),
        })
      );
    },
    async reopenParcel(workId, expectedVersion): Promise<BenchReopenResult> {
      return parseBenchReopenResult(
        await request<unknown>(`${work(workId)}/reopen`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion }),
        })
      );
    },
    async completeParcel(workId, expectedVersion): Promise<BenchCompleteResult> {
      return parseBenchCompleteResult(
        await request<unknown>(`${work(workId)}/complete`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion }),
        })
      );
    },
    async undoCompletion(workId, expectedVersion): Promise<BenchUndoCompletionResult> {
      return parseBenchUndoCompletionResult(
        await request<unknown>(`${work(workId)}/complete/undo`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion }),
        })
      );
    },
    async getDocuments(workId): Promise<BenchDocuments> {
      return parseBenchDocuments(await request<unknown>(`${work(workId)}/documents`));
    },
    async downloadInvoice(workId): Promise<Blob> {
      return requestBlob(`${work(workId)}/documents/invoice`);
    },
    async getReceiptLink(workId): Promise<BenchReceiptLink> {
      return parseBenchReceiptLink(await request<unknown>(`${work(workId)}/documents/receipt`));
    },
    async downloadReceipt(workId): Promise<Blob> {
      return requestBlob(`${work(workId)}/documents/receipt`);
    },
    async downloadPackingSlip(workId): Promise<Blob> {
      return requestBlob(`${work(workId)}/documents/packing-slip`);
    },
    async downloadLabel(workId): Promise<Blob> {
      return requestBlob(`${work(workId)}/documents/label`);
    },
    async downloadLabelPreview(workId): Promise<Blob> {
      return requestBlob(`${work(workId)}/documents/label/preview`);
    },
    async replaceLabel(workId, input): Promise<BenchLabelReplaceResult> {
      try {
        return parseBenchLabelReplaceResult(
          await request<unknown>(`${work(workId)}/label/replace`, {
            method: 'POST',
            body: JSON.stringify(input),
          })
        );
      } catch (error) {
        if (error instanceof ApiError && error.isConflict()) {
          return {
            outcome: 'refused',
            reason: readReplaceRefusalReason(error.details),
            voidState: null,
            keptTemplate: null,
          };
        }
        throw error;
      }
    },
    async replaceShipmentLabel(shipmentId, input): Promise<BenchLabelReplaceResult> {
      try {
        return parseBenchLabelReplaceResult(
          await request<unknown>(`/shipments/${encodeURIComponent(shipmentId)}/label/replace`, {
            method: 'POST',
            body: JSON.stringify(input),
          })
        );
      } catch (error) {
        if (error instanceof ApiError && error.isConflict()) {
          return {
            outcome: 'refused',
            reason: readReplaceRefusalReason(error.details),
            voidState: null,
            keptTemplate: null,
          };
        }
        throw error;
      }
    },
    async listUnlabelledParcels(salesSpaceId): Promise<BenchUnlabelledParcelList> {
      return parseBenchUnlabelledParcelList(await request<unknown>(`/bench/unlabelled-parcels${inSalesSpace(salesSpaceId)}`));
    },

    async confirmSourceChangeTakenOut(workId, workLineId): Promise<BenchSourceChangeTakenOutResult> {
      return parseBenchSourceChangeTakenOutResult(
        await request<unknown>(`${work(workId)}/source-change/taken-out`, {
          method: 'POST',
          body: JSON.stringify({ workLineId }),
        })
      );
    },
    async placeBenchHold(workId, input): Promise<BenchParcel> {
      return parseBenchParcel(
        await request<unknown>(`${work(workId)}/hold`, {
          method: 'POST',
          body: JSON.stringify(input),
        })
      );
    },
    async reportProductNotFound(workId, input): Promise<BenchParcel> {
      return parseBenchParcel(
        await request<unknown>(`${work(workId)}/office-notes`, {
          method: 'POST',
          body: JSON.stringify({ kind: 'product-not-found', workLineId: input.workLineId }),
        })
      );
    },
    async tickPackingStep(workId, workLineId, index): Promise<BenchParcel> {
      return parseBenchParcel(
        await request<unknown>(
          `${work(workId)}/lines/${encodeURIComponent(workLineId)}/steps/${String(index)}/tick`,
          { method: 'POST' }
        )
      );
    },
    async undoLastScan(workId): Promise<BenchUndoResult> {
      return parseBenchUndoResult(
        await request<unknown>(`${work(workId)}/verifications/undo`, { method: 'POST' })
      );
    },
    async pingPresence(workId): Promise<BenchPresence> {
      return parseBenchPresence(
        await request<unknown>(`${work(workId)}/presence`, { method: 'POST' })
      );
    },
    async acknowledgeBuyerNote(workId): Promise<BenchBuyerNoteAcknowledgementResult> {
      return parseBenchBuyerNoteAcknowledgementResult(
        await request<unknown>(`${work(workId)}/buyer-note/acknowledge`, { method: 'POST' })
      );
    },
    async claimParcel(workId): Promise<BenchClaimResult> {
      return parseBenchClaimResult(
        await request<unknown>(`${work(workId)}/claim`, { method: 'POST' })
      );
    },
    async claimNext(salesSpaceId): Promise<BenchClaimNextResult> {
      return parseBenchClaimNextResult(
        await request<unknown>('/bench/work/claim-next', {
          method: 'POST',
          ...(salesSpaceId ? { body: JSON.stringify({ salesSpaceId }) } : {}),
        })
      );
    },
    async listActivity(workId): Promise<readonly BenchActivityEntry[]> {
      return parseBenchActivityEntries(await request<unknown>(`${work(workId)}/activity`));
    },
    async listPackedToday(salesSpaceId): Promise<BenchPackedTodayList> {
      return parseBenchPackedTodayList(await request<unknown>(`/bench/work/packed-today${inSalesSpace(salesSpaceId)}`));
    },
    async getMetrics(salesSpaceId): Promise<BenchMetrics> {
      return parseBenchMetrics(await request<unknown>(`/bench/metrics${inSalesSpace(salesSpaceId)}`));
    },
  };
}
