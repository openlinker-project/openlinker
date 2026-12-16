/**
 * Courier Handover Repository Port (#831)
 *
 * The claim is the serialisation point: one row per shipment in
 * `courier_handover_shipments`, keyed by the shipment, so a parcel is handed
 * over at most once whoever clicks first.
 *
 * @module libs/core/src/shipping/domain/ports
 */
import type {
  CourierHandover,
  HandoverProtocolIssue,
  HandoverSource,
} from '../entities/courier-handover.entity';
import type { LabelDocument } from '../types/label-document.types';

export interface CreateCourierHandoverInput {
  id: string;
  connectionId: string;
  shipmentIds: readonly string[];
  createdByUserId: string | null;
  createdAt: Date;
  /** Defaults to `operator`. */
  source?: HandoverSource;
}

export interface CourierHandoverRepositoryPort {
  /**
   * Insert the handover and claim each shipment not already handed over, in
   * one transaction. Returns the ids this call claimed; when none, nothing is
   * persisted.
   */
  createWithClaims(input: CreateCourierHandoverInput): Promise<string[]>;
  /** Store the protocol; clears any earlier protocol issue. */
  saveProtocol(handoverId: string, document: LabelDocument): Promise<void>;
  /** The carrier gave no protocol: the handover stands, and says why. */
  recordProtocolIssue(handoverId: string, issue: HandoverProtocolIssue, message: string): Promise<void>;
  findById(handoverId: string): Promise<CourierHandover | null>;
  findProtocol(handoverId: string): Promise<LabelDocument | null>;
  /** Newest first; `since` inclusive, `until` exclusive. */
  findByConnection(connectionId: string, since: Date, until?: Date): Promise<CourierHandover[]>;
  /** The subset of `shipmentIds` already handed over. */
  findHandedOver(shipmentIds: readonly string[]): Promise<Set<string>>;
}
