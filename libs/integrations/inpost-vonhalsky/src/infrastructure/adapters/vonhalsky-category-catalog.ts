/**
 * InPost Von Halsky Category Catalog
 *
 * Reads the category tree and the attributes of a category. One call returns
 * the whole tree (about 9 000 categories), so the taxonomy sync costs one call
 * and not one per category. InPost refuses a depth above 4, although its
 * specification allows 10.
 *
 * The attributes of a category rarely change and one offer needs them several
 * times, so they stay in the shared cache for a day.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { CategoryParameter, CategoryPathSegment, OfferCategory } from '@openlinker/core/listings';
import type { CachePort } from '@openlinker/shared';
import { Logger } from '@openlinker/shared/logging';

import type { VonHalskyCategory } from '../../domain/types/vonhalsky-category.types';
import type { VonHalskyEnvironment } from '../../domain/types/vonhalsky-config.types';
import type { IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import {
  readVonHalskyCategoryParameters,
  readVonHalskyCategoryTree,
} from '../mappers/vonhalsky-category.mapper';

const TREE_DEPTH = 4;
const PARAMETERS_TTL_SECONDS = 24 * 60 * 60;

export class VonHalskyCategoryCatalog {
  private readonly logger = new Logger(VonHalskyCategoryCatalog.name);
  private tree: Promise<Map<string, VonHalskyCategory>> | null = null;

  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly environment: VonHalskyEnvironment,
    private readonly cache?: CachePort,
  ) {}

  async listChildren(parentId: string | null): Promise<OfferCategory[]> {
    const tree = await this.readTree();
    return [...tree.values()].filter((category) => category.parentId === parentId);
  }

  /** From the root to the category itself. Empty when InPost has no such category. */
  async readPath(categoryId: string): Promise<CategoryPathSegment[]> {
    const tree = await this.readTree();
    const path: CategoryPathSegment[] = [];
    let current = tree.get(categoryId);
    while (current !== undefined) {
      path.unshift({ id: current.id, name: current.name });
      current = current.parentId === null ? undefined : tree.get(current.parentId);
    }
    return path;
  }

  async readParameters(categoryId: string): Promise<CategoryParameter[]> {
    const key = `inpost-vonhalsky:category-parameters:${this.environment}:${categoryId}`;
    const cached = await this.tryCache(() => this.cache?.get<CategoryParameter[]>(key));
    if (cached) {
      return cached;
    }
    const parameters = readVonHalskyCategoryParameters(
      await this.client.get(`/v1/categories/${encodeURIComponent(categoryId)}/attributes`),
    );
    await this.tryCache(() => this.cache?.set(key, parameters, PARAMETERS_TTL_SECONDS));
    return parameters;
  }

  /** The host builds a new adapter for each job, so the tree never gets old. */
  private readTree(): Promise<Map<string, VonHalskyCategory>> {
    this.tree ??= this.client
      .get('/v1/categories', { depth: TREE_DEPTH })
      .then((answer) => new Map(readVonHalskyCategoryTree(answer).map((node) => [node.id, node])))
      .catch((error: unknown) => {
        this.tree = null;
        throw error;
      });
    return this.tree;
  }

  /** A broken cache costs one more call. It must not stop a listing. */
  private async tryCache<T>(use: () => Promise<T> | undefined): Promise<T | undefined> {
    try {
      return await use();
    } catch (error) {
      this.logger.warn(`The category cache is not available: ${(error as Error).message}`);
      return undefined;
    }
  }
}
