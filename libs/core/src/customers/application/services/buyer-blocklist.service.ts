/**
 * Buyer Blocklist Service (#3597)
 *
 * Adds and removes blocklist entries and checks incoming orders against them.
 * Entries and orders are compared by salted hash, so the check works the same
 * with `OL_STORE_PII=false`, when the readable value is never stored at all.
 *
 * @module libs/core/src/customers/application/services
 * @implements {IBuyerBlocklistService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  EMAIL_NORMALIZER_REGISTRY_TOKEN,
  EmailNormalizerRegistryService,
} from '@openlinker/core/integrations';
import { getEnvBoolean, hashEmail, hashPiiValue } from '@openlinker/shared/config';
import { BUYER_BLOCKLIST_REPOSITORY_TOKEN } from '../../customers.tokens';
import { BuyerBlocklistEntry } from '../../domain/entities/buyer-blocklist-entry.entity';
import {
  BuyerAccountUnknownError,
  BuyerBlocklistEntryNotFoundError,
  InvalidBuyerBlocklistValueError,
} from '../../domain/exceptions/buyer-blocklist.exception';
import { BuyerBlocklistRepositoryPort } from '../../domain/ports/buyer-blocklist-repository.port';
import {
  addressBlocklistKey,
  formatBlocklistAddress,
  phoneBlocklistKey,
  taxIdBlocklistKey,
} from '../../domain/types/buyer-blocklist.types';
import type {
  AddBuyerBlocklistEntryInput,
  BuyerBlocklistActor,
  BuyerBlocklistCandidate,
  BuyerBlocklistEntryType,
  BuyerBlocklistHit,
} from '../../domain/types/buyer-blocklist.types';
import type { IBuyerBlocklistService } from '../interfaces/buyer-blocklist.service.interface';

@Injectable()
export class BuyerBlocklistService implements IBuyerBlocklistService {
  constructor(
    @Inject(BUYER_BLOCKLIST_REPOSITORY_TOKEN)
    private readonly repository: BuyerBlocklistRepositoryPort,
    @Inject(EMAIL_NORMALIZER_REGISTRY_TOKEN)
    private readonly emailNormalizers: EmailNormalizerRegistryService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService
  ) {}

  async list(): Promise<BuyerBlocklistEntry[]> {
    return (await this.repository.findAll()).map((entry) => this.readable(entry));
  }

  async findByIds(ids: readonly string[]): Promise<BuyerBlocklistEntry[]> {
    return (await this.repository.findByIds(ids)).map((entry) => this.readable(entry));
  }

  async add(
    input: AddBuyerBlocklistEntryInput,
    reason: string | null,
    actor: BuyerBlocklistActor
  ): Promise<BuyerBlocklistEntry> {
    const { key, value } = await this.resolveInput(input);
    if (key === null) throw new InvalidBuyerBlocklistValueError(input.type);
    return this.repository.insert({
      type: input.type,
      valueHash: this.hash(input.type, key),
      value: this.storesPii() ? value : null,
      connectionId: input.type === 'buyer-account' ? input.connectionId : null,
      reason: reason?.trim() || null,
      addedByUserId: actor.userId,
      addedByUsername: actor.username,
    });
  }

  async remove(id: string): Promise<void> {
    if (!(await this.repository.delete(id))) throw new BuyerBlocklistEntryNotFoundError(id);
  }

  async clearReadableBefore(addedBefore: Date): Promise<number> {
    return this.repository.clearReadableBefore(addedBefore);
  }

  async match(candidate: BuyerBlocklistCandidate): Promise<BuyerBlocklistHit[]> {
    // Read first: an empty list must not start requiring the hash salt.
    const used = new Set(await this.repository.findUsedTypes());
    if (used.size === 0) return [];

    const keys: [BuyerBlocklistEntryType, string | null][] = [
      ['email', this.emailKey(candidate.email)],
      ...(candidate.phones ?? []).map((phone): [BuyerBlocklistEntryType, string | null] => [
        'phone',
        phoneBlocklistKey(phone),
      ]),
      ...(candidate.taxIds ?? []).map((taxId): [BuyerBlocklistEntryType, string | null] => [
        'tax-id',
        taxIdBlocklistKey(taxId),
      ]),
      ['address', addressBlocklistKey(candidate.deliveryAddress)],
      [
        'buyer-account',
        candidate.internalCustomerId
          ? accountKey(candidate.connectionId, candidate.internalCustomerId)
          : null,
      ],
    ];
    const hashes = new Set<string>();
    for (const [type, key] of keys) {
      if (key !== null && used.has(type)) hashes.add(this.hash(type, key));
    }

    const before = candidate.entriesAddedBefore;
    return (await this.repository.findByHashes([...hashes]))
      .filter((entry) => before === undefined || entry.createdAt <= before)
      .map((entry) => ({
        entryId: entry.id,
        type: entry.type,
        valueHash: entry.valueHash,
        connectionId: entry.connectionId,
        addedByUsername: entry.addedByUsername,
        addedAt: entry.createdAt.toISOString(),
      }));
  }

  async findBuyerAccount(buyer: {
    internalCustomerId: string;
    connectionId: string;
  }): Promise<string | null> {
    const account = await this.resolveAccount(buyer);
    return this.storesPii() ? account : null;
  }

  private async resolveAccount(buyer: {
    internalCustomerId: string;
    connectionId: string;
  }): Promise<string> {
    const mappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Customer,
      buyer.internalCustomerId
    );
    // A channel with no buyer id has its customers keyed by email instead
    // (see OrderIngestionService.resolveCustomerId): that is not an account.
    const account = mappings.find(
      (mapping) => mapping.connectionId === buyer.connectionId && !mapping.externalId.includes('@')
    );
    if (!account) throw new BuyerAccountUnknownError(buyer.connectionId);
    return account.externalId;
  }

  private async resolveInput(
    input: AddBuyerBlocklistEntryInput
  ): Promise<{ key: string | null; value: string }> {
    switch (input.type) {
      case 'email': {
        const key = this.emailKey(input.value);
        return { key, value: key ?? '' };
      }
      case 'phone':
        return { key: phoneBlocklistKey(input.value), value: input.value.trim() };
      case 'tax-id': {
        const key = taxIdBlocklistKey(input.value);
        return { key, value: key ?? '' };
      }
      case 'address':
        return {
          key: addressBlocklistKey(input.address),
          value: formatBlocklistAddress(input.address),
        };
      case 'buyer-account': {
        return {
          key: accountKey(input.connectionId, input.internalCustomerId),
          value: await this.resolveAccount(input),
        };
      }
    }
  }

  private emailKey(email: string | null | undefined): string | null {
    const normalized = this.emailNormalizers.normalizeForAnySource(email ?? '');
    return normalized.includes('@') ? normalized : null;
  }

  private hash(type: BuyerBlocklistEntryType, key: string): string {
    return type === 'email' ? hashEmail(key) : hashPiiValue(`${type}|${key}`);
  }

  private storesPii(): boolean {
    return getEnvBoolean('OL_STORE_PII', true);
  }

  /** Hides a value stored before the installation was switched to hash-only. */
  private readable(entry: BuyerBlocklistEntry): BuyerBlocklistEntry {
    if (entry.value === null || this.storesPii()) return entry;
    return new BuyerBlocklistEntry(
      entry.id,
      entry.type,
      entry.valueHash,
      null,
      entry.connectionId,
      entry.reason,
      entry.addedByUserId,
      entry.addedByUsername,
      entry.createdAt
    );
  }
}

function accountKey(connectionId: string, internalCustomerId: string): string {
  return `${connectionId}|${internalCustomerId}`;
}
