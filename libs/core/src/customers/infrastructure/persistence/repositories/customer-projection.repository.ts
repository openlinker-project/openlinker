/**
 * Customer Projection Repository
 *
 * Repository implementation for customer projection persistence operations.
 * Provides data access methods for finding and upserting customer projections,
 * with conversion between domain entities and ORM entities.
 *
 * Implements CustomerProjectionRepositoryPort to maintain proper dependency
 * direction and enable easy testing/mocking.
 *
 * @module libs/core/src/customers/infrastructure/persistence/repositories
 * @implements {CustomerProjectionRepositoryPort}
 * @see {@link CustomerProjectionOrmEntity} for the database entity
 * @see {@link CustomerProjectionRepositoryPort} for the port interface
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, type SelectQueryBuilder } from 'typeorm';
import { CustomerProjectionOrmEntity } from '../entities/customer-projection.orm-entity';
import { CustomerAddressProjectionOrmEntity } from '../entities/customer-address-projection.orm-entity';
import { DestinationAddressMappingOrmEntity } from '../entities/destination-address-mapping.orm-entity';
import type { CustomerProjectionRepositoryPort } from '../../../domain/ports/customer-projection-repository.port';
import { CustomerProjection } from '../../../domain/entities/customer-projection.entity';
import { CustomerAddressProjection } from '../../../domain/entities/customer-address-projection.entity';
import { DestinationAddressMapping } from '../../../domain/entities/destination-address-mapping.entity';
import type {
  AddressType,
  CustomerProjectionFilters,
  CustomerProjectionPagination,
  PaginatedCustomerProjections,
} from '../../../domain/types/customer-projection.types';

@Injectable()
export class CustomerProjectionRepository implements CustomerProjectionRepositoryPort {
  constructor(
    @InjectRepository(CustomerProjectionOrmEntity)
    private readonly customerRepository: Repository<CustomerProjectionOrmEntity>,
    @InjectRepository(CustomerAddressProjectionOrmEntity)
    private readonly addressRepository: Repository<CustomerAddressProjectionOrmEntity>,
    @InjectRepository(DestinationAddressMappingOrmEntity)
    private readonly mappingRepository: Repository<DestinationAddressMappingOrmEntity>
  ) {}

  async findById(internalCustomerId: string): Promise<CustomerProjection | null> {
    const entity = await this.customerRepository.findOne({
      where: { internalCustomerId },
    });

    if (!entity) {
      return null;
    }

    return this.toDomainCustomer(entity);
  }

  async findByIds(internalCustomerIds: readonly string[]): Promise<CustomerProjection[]> {
    if (internalCustomerIds.length === 0) return [];
    const entities = await this.customerRepository.find({
      where: { internalCustomerId: In([...internalCustomerIds]) },
    });
    return entities.map((entity) => this.toDomainCustomer(entity));
  }

  /**
   * The WHERE clause shared by every read of this list (#2944).
   *
   * `findMany`, `findManyRows` and `countMany` all start here, so the total can
   * never describe a different set than the page: there is one predicate, and
   * the three methods differ only in what they do after it. Note `andWhere` on
   * the first branch even though it is first - the builder is shared, so no
   * branch may assume it opens the clause.
   */
  private buildFilteredQuery(
    filters: CustomerProjectionFilters
  ): SelectQueryBuilder<CustomerProjectionOrmEntity> {
    const qb = this.customerRepository.createQueryBuilder('customer');

    if (filters.search) {
      const escapedSearch = filters.search.replace(/[%_]/g, '\\$&');
      qb.andWhere(
        '(customer.emailHash ILIKE :search OR customer.normalizedEmail ILIKE :search OR customer.firstName ILIKE :search OR customer.lastName ILIKE :search)',
        { search: `%${escapedSearch}%` }
      );
    }

    if (filters.lastSourceConnectionId) {
      qb.andWhere('customer.lastSourceConnectionId = :connectionId', {
        connectionId: filters.lastSourceConnectionId,
      });
    }

    if (filters.firstOrderFrom) {
      // New means the EARLIEST order is in the window, not when the projection
      // was written: importing a connection projects every past buyer at once.
      // Same placement fallback and hidden-order scope as the Start pipeline;
      // `createdAt` is a tz-less UTC timestamp, so it is read as UTC.
      qb.andWhere(
        `(SELECT MIN(COALESCE(o."placedAt", o."createdAt" AT TIME ZONE 'UTC'))
          FROM "order_records" o
          WHERE o."customerId" = customer."internalCustomerId" AND o."hiddenAt" IS NULL) >= :firstOrderFrom`,
        { firstOrderFrom: filters.firstOrderFrom }
      );
    }

    return qb;
  }

  /** {@link buildFilteredQuery} plus this list's ordering and page window. */
  private buildPagedQuery(
    filters: CustomerProjectionFilters,
    pagination: CustomerProjectionPagination
  ): SelectQueryBuilder<CustomerProjectionOrmEntity> {
    return this.buildFilteredQuery(filters)
      .orderBy('customer.lastSeenAt', 'DESC')
      .skip(pagination.offset)
      .take(pagination.limit);
  }

  async findMany(
    filters: CustomerProjectionFilters,
    pagination: CustomerProjectionPagination
  ): Promise<PaginatedCustomerProjections> {
    // Deliberately still ONE `getManyAndCount()` rather than `findManyRows()` +
    // `countMany()`, so `?withTotal=true` - the default - emits exactly the two
    // statements it emitted before #2944, on the one query runner it emitted
    // them on. Composing would be an unmeasured second change (two pool
    // connections per list request) inside a change about something else.
    //
    // It is NOT because the count is skipped for a short page. Read against
    // typeorm@0.3.17: `getManyAndCount` awaits `executeEntitiesAndRawResults`
    // and then `executeCountQuery`, unconditionally and sequentially, with no
    // short-page branch. The count always runs - which is the argument for
    // splitting it out, not against.
    const [entities, total] = await this.buildPagedQuery(filters, pagination).getManyAndCount();
    return { items: entities.map((e) => this.toDomainCustomer(e)), total };
  }

  async findManyRows(
    filters: CustomerProjectionFilters,
    pagination: CustomerProjectionPagination
  ): Promise<CustomerProjection[]> {
    const entities = await this.buildPagedQuery(filters, pagination).getMany();
    return entities.map((e) => this.toDomainCustomer(e));
  }

  async countMany(filters: CustomerProjectionFilters): Promise<number> {
    return this.buildFilteredQuery(filters).getCount();
  }

  async findByEmailHash(emailHash: string): Promise<CustomerProjection[]> {
    const entities = await this.customerRepository.find({
      where: { emailHash },
    });

    return entities.map((entity) => this.toDomainCustomer(entity));
  }

  async upsert(projection: CustomerProjection): Promise<CustomerProjection> {
    const entity = this.toOrmCustomer(projection);
    // TypeORM save() performs upsert on primary key (internalCustomerId)
    const saved = await this.customerRepository.save(entity);
    return this.toDomainCustomer(saved);
  }

  /**
   * See the port. One statement clears both tables, so a customer is never
   * left with names removed but its addresses kept; the CTE picks the batch.
   */
  async redactPersonalDataLastSeenBefore(input: {
    readonly sourceConnectionId: string;
    readonly lastSeenBefore: Date;
    readonly limit: number;
  }): Promise<number> {
    const rows: unknown = await this.customerRepository.query(
      `WITH batch AS (
         SELECT "internalCustomerId" FROM customer_projections
         WHERE "lastSourceConnectionId" = $1
           AND "lastSeenAt" < $2
           AND ("normalizedEmail" IS NOT NULL OR "firstName" IS NOT NULL OR "lastName" IS NOT NULL
                OR EXISTS (
                  SELECT 1 FROM customer_address_projections a
                  WHERE a."internalCustomerId" = customer_projections."internalCustomerId"
                    AND (a.address1 IS NOT NULL OR a.address2 IS NOT NULL OR a.city IS NOT NULL OR a.postcode IS NOT NULL)
                ))
         ORDER BY "lastSeenAt" ASC
         LIMIT $3
       ),
       addresses AS (
         UPDATE customer_address_projections a
         SET address1 = NULL, address2 = NULL, city = NULL, postcode = NULL
         FROM batch WHERE a."internalCustomerId" = batch."internalCustomerId"
         RETURNING a."internalCustomerId"
       )
       UPDATE customer_projections c
       SET "normalizedEmail" = NULL, "firstName" = NULL, "lastName" = NULL
       FROM batch WHERE c."internalCustomerId" = batch."internalCustomerId"
       RETURNING c."internalCustomerId"`,
      [input.sourceConnectionId, input.lastSeenBefore, input.limit],
    );
    // For an UPDATE ... RETURNING, TypeORM's raw `query()` answers `[rows, affectedCount]`
    // rather than the rows, so counting the outer array reads 2 for any batch (and
    // 2 for an empty one, which would keep the pass looping until its cap).
    const returned = Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0] : rows;
    return Array.isArray(returned) ? returned.length : 0;
  }

  async findAddressesByCustomerId(
    internalCustomerId: string
  ): Promise<CustomerAddressProjection[]> {
    const entities = await this.addressRepository.find({
      where: { internalCustomerId },
    });

    return entities.map((entity) => this.toDomainAddress(entity));
  }

  async upsertAddress(address: CustomerAddressProjection): Promise<CustomerAddressProjection> {
    const entity = this.toOrmAddress(address);
    // TypeORM save() performs upsert on composite primary key
    const saved = await this.addressRepository.save(entity);
    return this.toDomainAddress(saved);
  }

  async clearPersonalData(internalCustomerIds: readonly string[]): Promise<number> {
    if (internalCustomerIds.length === 0) {
      return 0;
    }
    const ids = [...internalCustomerIds];
    // `.update()` with an `@UpdateDateColumn` would stamp updatedAt; that is
    // the truthful answer here - the row did change.
    await this.addressRepository.update(
      { internalCustomerId: In(ids) },
      { address1: null, address2: null, city: null, postcode: null }
    );
    const result = await this.customerRepository.update(
      { internalCustomerId: In(ids) },
      { normalizedEmail: null, firstName: null, lastName: null }
    );
    return result.affected ?? 0;
  }

  async findDestinationAddressMapping(
    internalCustomerId: string,
    destinationConnectionId: string,
    addressHash: string,
    addressType: AddressType
  ): Promise<DestinationAddressMapping | null> {
    const entity = await this.mappingRepository.findOne({
      where: {
        internalCustomerId,
        destinationConnectionId,
        addressHash,
        addressType,
      },
    });

    if (!entity) {
      return null;
    }

    return this.toDomainMapping(entity);
  }

  async upsertDestinationAddressMapping(
    mapping: DestinationAddressMapping
  ): Promise<DestinationAddressMapping> {
    const entity = this.toOrmMapping(mapping);
    // TypeORM save() performs upsert on composite primary key
    const saved = await this.mappingRepository.save(entity);
    return this.toDomainMapping(saved);
  }

  private toDomainCustomer(entity: CustomerProjectionOrmEntity): CustomerProjection {
    return new CustomerProjection(
      entity.internalCustomerId,
      entity.emailHash,
      entity.normalizedEmail,
      entity.firstName,
      entity.lastName,
      entity.lastSeenAt,
      entity.lastSourceConnectionId,
      entity.createdAt,
      entity.updatedAt
    );
  }

  private toOrmCustomer(projection: CustomerProjection): CustomerProjectionOrmEntity {
    const entity = new CustomerProjectionOrmEntity();
    entity.internalCustomerId = projection.internalCustomerId;
    entity.emailHash = projection.emailHash;
    entity.normalizedEmail = projection.normalizedEmail;
    entity.firstName = projection.firstName;
    entity.lastName = projection.lastName;
    entity.lastSeenAt = projection.lastSeenAt;
    entity.lastSourceConnectionId = projection.lastSourceConnectionId;
    entity.createdAt = projection.createdAt;
    entity.updatedAt = projection.updatedAt;
    return entity;
  }

  private toDomainAddress(entity: CustomerAddressProjectionOrmEntity): CustomerAddressProjection {
    return new CustomerAddressProjection(
      entity.internalCustomerId,
      entity.addressHash,
      entity.addressType as AddressType,
      entity.address1,
      entity.address2,
      entity.city,
      entity.postcode,
      entity.countryIso2,
      entity.lastSeenAt,
      entity.createdAt,
      entity.updatedAt
    );
  }

  private toOrmAddress(address: CustomerAddressProjection): CustomerAddressProjectionOrmEntity {
    const entity = new CustomerAddressProjectionOrmEntity();
    entity.internalCustomerId = address.internalCustomerId;
    entity.addressHash = address.addressHash;
    entity.addressType = address.addressType;
    entity.address1 = address.address1;
    entity.address2 = address.address2;
    entity.city = address.city;
    entity.postcode = address.postcode;
    entity.countryIso2 = address.countryIso2;
    entity.lastSeenAt = address.lastSeenAt;
    entity.createdAt = address.createdAt;
    entity.updatedAt = address.updatedAt;
    return entity;
  }

  private toDomainMapping(entity: DestinationAddressMappingOrmEntity): DestinationAddressMapping {
    return new DestinationAddressMapping(
      entity.internalCustomerId,
      entity.destinationConnectionId,
      entity.addressHash,
      entity.addressType as AddressType,
      entity.destinationAddressId,
      entity.createdAt,
      entity.updatedAt
    );
  }

  private toOrmMapping(mapping: DestinationAddressMapping): DestinationAddressMappingOrmEntity {
    const entity = new DestinationAddressMappingOrmEntity();
    entity.internalCustomerId = mapping.internalCustomerId;
    entity.destinationConnectionId = mapping.destinationConnectionId;
    entity.addressHash = mapping.addressHash;
    entity.addressType = mapping.addressType;
    entity.destinationAddressId = mapping.destinationAddressId;
    entity.createdAt = mapping.createdAt;
    entity.updatedAt = mapping.updatedAt;
    return entity;
  }
}
