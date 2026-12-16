/**
 * Courier Handover Repository (#831)
 *
 * TypeORM implementation of `CourierHandoverRepositoryPort`. The claim is a
 * bare `INSERT ... ON CONFLICT DO NOTHING RETURNING` on the shipment-keyed
 * table, so two operators handing over the same parcel cannot both win it.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, In, LessThan, MoreThanOrEqual, Repository } from 'typeorm';

import {
  CourierHandover,
  HandoverProtocolIssueValues,
  type HandoverProtocolIssue,
} from '../../../domain/entities/courier-handover.entity';
import type {
  CourierHandoverRepositoryPort,
  CreateCourierHandoverInput,
} from '../../../domain/ports/courier-handover-repository.port';
import type { LabelDocument } from '../../../domain/types/label-document.types';
import { CourierHandoverOrmEntity } from '../entities/courier-handover.orm-entity';
import { CourierHandoverShipmentOrmEntity } from '../entities/courier-handover-shipment.orm-entity';

@Injectable()
export class CourierHandoverRepository implements CourierHandoverRepositoryPort {
  constructor(
    @InjectRepository(CourierHandoverOrmEntity)
    private readonly handovers: Repository<CourierHandoverOrmEntity>,
    @InjectRepository(CourierHandoverShipmentOrmEntity)
    private readonly claims: Repository<CourierHandoverShipmentOrmEntity>,
  ) {}

  async createWithClaims(input: CreateCourierHandoverInput): Promise<string[]> {
    if (input.shipmentIds.length === 0) return [];
    return this.handovers.manager.transaction(async (manager) => {
      await manager.insert(CourierHandoverOrmEntity, {
        id: input.id,
        connectionId: input.connectionId,
        protocolContentType: null,
        protocolBody: null,
        createdByUserId: input.createdByUserId,
        createdAt: input.createdAt,
        source: input.source ?? 'operator',
      });
      const rows: Array<{ shipmentId: string }> = await manager.query(
        `INSERT INTO "courier_handover_shipments" ("shipmentId", "handoverId")
         SELECT id, $2 FROM unnest($1::text[]) AS id
         ON CONFLICT ("shipmentId") DO NOTHING
         RETURNING "shipmentId"`,
        [[...input.shipmentIds], input.id],
      );
      if (rows.length === 0) {
        await manager.delete(CourierHandoverOrmEntity, { id: input.id });
      }
      return rows.map((row) => row.shipmentId);
    });
  }

  async saveProtocol(handoverId: string, document: LabelDocument): Promise<void> {
    await this.handovers.update(
      { id: handoverId },
      {
        protocolContentType: document.contentType,
        protocolBody: Buffer.from(document.body),
        protocolIssue: null,
        protocolIssueMessage: null,
      },
    );
  }

  async recordProtocolIssue(handoverId: string, issue: HandoverProtocolIssue, message: string): Promise<void> {
    await this.handovers.update({ id: handoverId }, { protocolIssue: issue, protocolIssueMessage: message });
  }

  async findById(handoverId: string): Promise<CourierHandover | null> {
    const row = await this.handovers.findOne({
      where: { id: handoverId },
      select: ['id', 'connectionId', 'protocolContentType', 'protocolIssue', 'protocolIssueMessage', 'createdByUserId', 'createdAt', 'source'],
    });
    if (!row) return null;
    const [handover] = await this.toDomain([row]);
    return handover ?? null;
  }

  async findProtocol(handoverId: string): Promise<LabelDocument | null> {
    const row = await this.handovers.findOne({
      where: { id: handoverId },
      select: ['id', 'protocolContentType', 'protocolBody'],
    });
    if (!row?.protocolBody || !row.protocolContentType) return null;
    return { contentType: row.protocolContentType, body: new Uint8Array(row.protocolBody) };
  }

  async findByConnection(connectionId: string, since: Date, until?: Date): Promise<CourierHandover[]> {
    const rows = await this.handovers.find({
      where: {
        connectionId,
        createdAt: until ? And(MoreThanOrEqual(since), LessThan(until)) : MoreThanOrEqual(since),
      },
      select: ['id', 'connectionId', 'protocolContentType', 'protocolIssue', 'protocolIssueMessage', 'createdByUserId', 'createdAt', 'source'],
      order: { createdAt: 'DESC' },
    });
    return this.toDomain(rows);
  }

  async findHandedOver(shipmentIds: readonly string[]): Promise<Set<string>> {
    if (shipmentIds.length === 0) return new Set();
    const rows = await this.claims.find({ where: { shipmentId: In([...shipmentIds]) } });
    return new Set(rows.map((row) => row.shipmentId));
  }

  private async toDomain(rows: CourierHandoverOrmEntity[]): Promise<CourierHandover[]> {
    if (rows.length === 0) return [];
    const claims = await this.claims.find({ where: { handoverId: In(rows.map((row) => row.id)) } });
    const byHandover = new Map<string, string[]>();
    for (const claim of claims) {
      byHandover.set(claim.handoverId, [...(byHandover.get(claim.handoverId) ?? []), claim.shipmentId]);
    }
    return rows.map(
      (row) =>
        new CourierHandover(
          row.id,
          row.connectionId,
          byHandover.get(row.id) ?? [],
          row.protocolContentType,
          row.createdByUserId,
          row.createdAt,
          isHandoverProtocolIssue(row.protocolIssue) ? row.protocolIssue : null,
          row.protocolIssueMessage,
          row.source === 'carrier' ? 'carrier' : 'operator',
        ),
    );
  }
}

function isHandoverProtocolIssue(value: string | null): value is HandoverProtocolIssue {
  return (HandoverProtocolIssueValues as readonly (string | null)[]).includes(value);
}
