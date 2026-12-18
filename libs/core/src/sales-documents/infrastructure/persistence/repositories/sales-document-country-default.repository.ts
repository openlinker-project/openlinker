/**
 * Sales-Document Country Default Repository (#2170)
 *
 * @module libs/core/src/sales-documents/infrastructure/persistence/repositories
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { SalesDocumentCountryDefaultRepositoryPort } from '../../../domain/ports/sales-document-country-default-repository.port';
import { SalesDocumentCountryDefault } from '../../../domain/entities/sales-document-country-default.entity';
import {
  SalesDocumentCountryDefaultModeValues,
  type SalesDocumentCountryDefaultInput,
  type SalesDocumentCountryDefaultMode,
} from '../../../domain/types/sales-document-rule-write.types';
import { SalesDocumentCountryDefaultOrmEntity } from '../entities/sales-document-country-default.orm-entity';

@Injectable()
export class SalesDocumentCountryDefaultRepository
  implements SalesDocumentCountryDefaultRepositoryPort
{
  constructor(
    @InjectRepository(SalesDocumentCountryDefaultOrmEntity)
    private readonly ormRepository: Repository<SalesDocumentCountryDefaultOrmEntity>,
  ) {}

  async findById(id: string): Promise<SalesDocumentCountryDefault | null> {
    const entity = await this.ormRepository.findOne({ where: { id } });
    return entity ? this.toDomain(entity) : null;
  }

  async findByCountry(country: string): Promise<SalesDocumentCountryDefault[]> {
    const entities = await this.ormRepository.find({ where: { country } });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findByCountries(countries: readonly string[]): Promise<SalesDocumentCountryDefault[]> {
    if (countries.length === 0) {
      return [];
    }
    const entities = await this.ormRepository.find({ where: { country: In([...countries]) } });
    return entities.map((entity) => this.toDomain(entity));
  }

  async findAll(): Promise<SalesDocumentCountryDefault[]> {
    const entities = await this.ormRepository.find();
    return entities.map((entity) => this.toDomain(entity));
  }

  /**
   * `INSERT ... ON CONFLICT (country) DO UPDATE` — one atomic statement, not
   * a `findOne` + `create`/`save` round-trip (review finding 10). The prior
   * TOCTOU shape let two concurrent saves for the same `country` both
   * observe "not found" and both attempt an insert; the second collided
   * against the unique index and 500'd instead of getting the same clean
   * conflict handling `createRule` has. Mirrors
   * `ReportingCurrencySettingRepository.upsertSetting` — the established
   * shape for this repo's singleton/unique-keyed upsert tables.
   *
   * The conflict target is `country` ALONE (#3177) — a country can only
   * ever hold one default now, so a second upsert for the same country
   * under a DIFFERENT `documentKind` overwrites the first rather than
   * inserting a sibling row.
   *
   * `mode` (#4507) is written on every upsert, and an `inherit` / `hold` row
   * clears the kind and connection, so a row switching modes never keeps a
   * stale target the CHECK would refuse.
   */
  async upsert(input: SalesDocumentCountryDefaultInput): Promise<SalesDocumentCountryDefault> {
    const mode = input.mode ?? 'document';
    const document = mode === 'document';
    await this.ormRepository.upsert(
      {
        country: input.country,
        mode,
        documentKind: document ? (input.documentKind ?? null) : null,
        connectionId: document ? (input.connectionId ?? null) : null,
      },
      { conflictPaths: ['country'] },
    );
    const saved = await this.ormRepository.findOneOrFail({
      where: { country: input.country },
    });
    return this.toDomain(saved);
  }

  async delete(id: string): Promise<void> {
    await this.ormRepository.delete({ id });
  }

  private toDomain(entity: SalesDocumentCountryDefaultOrmEntity): SalesDocumentCountryDefault {
    return new SalesDocumentCountryDefault(
      entity.id,
      entity.country,
      entity.documentKind,
      entity.connectionId,
      entity.createdAt,
      entity.updatedAt,
      readMode(entity.mode),
    );
  }
}

/** A value this build does not know reads `hold`: fail closed, never route on a guess. */
function readMode(value: string | undefined): SalesDocumentCountryDefaultMode {
  if (value === undefined) return 'document';
  return (SalesDocumentCountryDefaultModeValues as readonly string[]).includes(value)
    ? (value as SalesDocumentCountryDefaultMode)
    : 'hold';
}
