/**
 * Courier Pickup Repository (#831)
 *
 * TypeORM implementation of `CourierPickupRepositoryPort`. A unique
 * violation on the active-parcel index becomes the domain
 * `ShipmentAlreadyInPickupException`, never a driver error.
 *
 * @module libs/core/src/shipping/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, QueryFailedError, Repository } from 'typeorm';

import { CourierPickup } from '../../../domain/entities/courier-pickup.entity';
import { ShipmentAlreadyInPickupException } from '../../../domain/exceptions/courier-pickup.exceptions';
import type {
  CourierPickupPatch,
  CourierPickupRepositoryPort,
  CreateCourierPickupInput,
} from '../../../domain/ports/courier-pickup-repository.port';
import type { CourierPickupStatus } from '../../../domain/types/courier-pickup.types';
import { CourierPickupOrmEntity } from '../entities/courier-pickup.orm-entity';
import { CourierPickupShipmentOrmEntity } from '../entities/courier-pickup-shipment.orm-entity';

const ACTIVE_SHIPMENT_INDEX = 'UQ_courier_pickup_shipments_active_shipment';
const RELEASING_STATUSES: ReadonlySet<CourierPickupStatus> = new Set(['refused', 'cancelled', 'missed']);

function isActiveShipmentConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as { code?: string; constraint?: string } | undefined;
  return driver?.code === '23505' && driver.constraint === ACTIVE_SHIPMENT_INDEX;
}

@Injectable()
export class CourierPickupRepository implements CourierPickupRepositoryPort {
  constructor(
    @InjectRepository(CourierPickupOrmEntity)
    private readonly pickups: Repository<CourierPickupOrmEntity>,
    @InjectRepository(CourierPickupShipmentOrmEntity)
    private readonly links: Repository<CourierPickupShipmentOrmEntity>,
  ) {}

  async create(input: CreateCourierPickupInput): Promise<CourierPickup> {
    try {
      await this.pickups.manager.transaction(async (manager) => {
        await manager.insert(CourierPickupOrmEntity, {
          id: input.id,
          connectionId: input.connectionId,
          carrier: input.carrier,
          status: 'draft',
          windowDate: input.window?.date ?? null,
          windowFrom: input.window?.from ?? null,
          windowTo: input.window?.to ?? null,
          readyDate: input.readyDate,
          providerCommandId: null,
          providerPickupId: null,
          carrierPickupReference: null,
          providerCode: null,
          errorMessage: null,
          createdByUserId: input.createdByUserId,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        });
        await manager.insert(
          CourierPickupShipmentOrmEntity,
          input.shipmentIds.map((shipmentId) => ({ courierPickupId: input.id, shipmentId, active: true })),
        );
      });
    } catch (error) {
      if (isActiveShipmentConflict(error)) {
        const taken = await this.links.find({
          where: { shipmentId: In([...input.shipmentIds]), active: true },
        });
        throw new ShipmentAlreadyInPickupException(taken.map((link) => link.shipmentId));
      }
      throw error;
    }
    const created = await this.findById(input.id);
    if (!created) throw new Error(`Courier pickup ${input.id} vanished after insert`);
    return created;
  }

  async findById(id: string): Promise<CourierPickup | null> {
    const row = await this.pickups.findOne({ where: { id } });
    if (!row) return null;
    const [pickup] = await this.toDomain([row]);
    return pickup ?? null;
  }

  async releaseLeftBehind(handedShipmentIds: readonly string[]): Promise<number> {
    if (handedShipmentIds.length === 0) return 0;
    const result = await this.links
      .createQueryBuilder()
      .update(CourierPickupShipmentOrmEntity)
      .set({ active: false })
      .where('active = true')
      .andWhere('"shipmentId" NOT IN (:...handed)')
      .andWhere(
        `"courierPickupId" IN (SELECT held."courierPickupId" FROM courier_pickup_shipments held
           WHERE held.active = true AND held."shipmentId" IN (:...handed))`,
      )
      .setParameters({ handed: [...handedShipmentIds] })
      .execute();
    return result.affected ?? 0;
  }

  async listByConnection(connectionId: string, since: Date): Promise<CourierPickup[]> {
    const rows = await this.pickups
      .createQueryBuilder('pickup')
      .where('pickup.connectionId = :connectionId', { connectionId })
      .andWhere(
        new Brackets((when) =>
          when.where('pickup.createdAt >= :since', { since }).orWhere(
            `EXISTS (SELECT 1 FROM courier_pickup_shipments link
               WHERE link."courierPickupId" = pickup.id AND link.active = true)`,
          ),
        ),
      )
      .orderBy('pickup.createdAt', 'DESC')
      .getMany();
    return this.toDomain(rows);
  }

  async transition(
    id: string,
    from: readonly CourierPickupStatus[],
    patch: CourierPickupPatch,
  ): Promise<boolean> {
    return this.pickups.manager.transaction(async (manager) => {
      const values: Partial<CourierPickupOrmEntity> = { status: patch.status, updatedAt: new Date() };
      if (patch.window !== undefined) {
        values.windowDate = patch.window?.date ?? null;
        values.windowFrom = patch.window?.from ?? null;
        values.windowTo = patch.window?.to ?? null;
      }
      if (patch.providerCommandId !== undefined) values.providerCommandId = patch.providerCommandId;
      if (patch.providerPickupId !== undefined) values.providerPickupId = patch.providerPickupId;
      if (patch.carrierPickupReference !== undefined) {
        values.carrierPickupReference = patch.carrierPickupReference;
      }
      if (patch.providerCode !== undefined) values.providerCode = patch.providerCode;
      if (patch.errorMessage !== undefined) values.errorMessage = patch.errorMessage;
      const result = await manager.update(CourierPickupOrmEntity, { id, status: In([...from]) }, values);
      const moved = (result.affected ?? 0) > 0;
      if (moved && RELEASING_STATUSES.has(patch.status)) {
        await manager.update(CourierPickupShipmentOrmEntity, { courierPickupId: id }, { active: false });
      }
      if (moved && patch.rejectedShipmentIds !== undefined) {
        await manager.update(CourierPickupShipmentOrmEntity, { courierPickupId: id }, { rejected: false });
        if (patch.rejectedShipmentIds.length > 0) {
          // A refused parcel is free to be booked again, whatever the booking's status.
          await manager.update(
            CourierPickupShipmentOrmEntity,
            { courierPickupId: id, shipmentId: In([...patch.rejectedShipmentIds]) },
            { rejected: true, active: false },
          );
        }
      }
      return moved;
    });
  }

  private async toDomain(rows: CourierPickupOrmEntity[]): Promise<CourierPickup[]> {
    if (rows.length === 0) return [];
    const links = await this.links.find({ where: { courierPickupId: In(rows.map((row) => row.id)) } });
    const byPickup = new Map<string, string[]>();
    const rejectedByPickup = new Map<string, string[]>();
    const activeByPickup = new Map<string, string[]>();
    for (const link of links) {
      byPickup.set(link.courierPickupId, [...(byPickup.get(link.courierPickupId) ?? []), link.shipmentId]);
      if (link.active) {
        activeByPickup.set(link.courierPickupId, [...(activeByPickup.get(link.courierPickupId) ?? []), link.shipmentId]);
      }
      if (link.rejected) {
        rejectedByPickup.set(link.courierPickupId, [...(rejectedByPickup.get(link.courierPickupId) ?? []), link.shipmentId]);
      }
    }
    return rows.map(
      (row) =>
        new CourierPickup(
          row.id,
          row.connectionId,
          row.carrier,
          row.status,
          byPickup.get(row.id) ?? [],
          row.windowDate && row.windowFrom && row.windowTo
            ? { date: row.windowDate, from: row.windowFrom, to: row.windowTo }
            : null,
          row.providerCommandId,
          row.providerPickupId,
          row.carrierPickupReference,
          row.providerCode,
          row.errorMessage,
          row.createdByUserId,
          row.createdAt,
          row.updatedAt,
          row.readyDate,
          rejectedByPickup.get(row.id) ?? [],
          activeByPickup.get(row.id) ?? [],
        ),
    );
  }
}
