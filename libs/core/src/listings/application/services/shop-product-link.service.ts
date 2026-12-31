/**
 * Shop Product Link Service (#4729)
 *
 * An approved pair gets the same identifier mappings a publish writes: `ShopProduct` for
 * the variant, `ShopProduct` for the parent when the shop product is one of several
 * choices, and `ShopProductVariant` where the shop's orders carry an id of their own. The
 * parent is written first: a variant mapping without it would make the next publish add a
 * second parent.
 *
 * The catalogue stream then finds the variant in the shop and takes its content as the
 * starting point (#4710), so nothing is sent until the catalogue changes. Its row is
 * removed here for that: it may still hold the refusal that made the operator look.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IShopProductLinkService}
 */
import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  type Connection,
  ConnectionPort,
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  IdentifierMappingConflictException,
  IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { ShopProductManagerPort } from '@openlinker/core/listings';
import { isShopProductLister } from '@openlinker/core/listings';
import { JOB_ENQUEUE_TOKEN, JobEnqueuePort } from '@openlinker/core/sync';

import {
  ShopProductLinkBlockedException,
  ShopProductLinkBusyException,
  ShopProductLinkNotFoundException,
} from '../../domain/exceptions/shop-product-link.exceptions';
import { CatalogueStreamRepositoryPort } from '../../domain/ports/catalogue-stream-repository.port';
import { ShopProductLinkCheckRepositoryPort } from '../../domain/ports/shop-product-link-check-repository.port';
import { ShopProductLinkRepositoryPort } from '../../domain/ports/shop-product-link-repository.port';
import {
  PICKABLE_LINK_REASONS,
  type ShopProductLink,
  type ShopProductLinkApproval,
  type ShopProductLinkApprovalResult,
  type ShopProductLinkAttention,
  type ShopProductLinkBlocker,
  type ShopProductLinkCheck,
  type ShopProductLinkFilter,
  type ShopProductLinkOverview,
  type ShopProductLinkVariant,
  type ShopProductLinkView,
} from '../../domain/types/shop-product-link.types';
import {
  CATALOGUE_STREAM_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_REPOSITORY_TOKEN,
} from '../../listings.tokens';
import type { IShopProductLinkService } from '../interfaces/shop-product-link.service.interface';
import { readMasterCatalogConnectionId } from './read-master-catalog-connection-id';
import { enqueueShopProductLinkJob } from './shop-product-link-job';

/** A working check writes every minute, so one this old has no job behind it. */
const STALLED_AFTER_MS = 60 * 60 * 1000;
const ATTENTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ShopProductLinkService implements IShopProductLinkService {
  constructor(
    @Inject(SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN)
    private readonly checks: ShopProductLinkCheckRepositoryPort,
    @Inject(SHOP_PRODUCT_LINK_REPOSITORY_TOKEN)
    private readonly links: ShopProductLinkRepositoryPort,
    @Inject(CATALOGUE_STREAM_REPOSITORY_TOKEN)
    private readonly streamItems: CatalogueStreamRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly mappings: IIdentifierMappingService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobs: JobEnqueuePort
  ) {}

  async getOverview(connectionId: string): Promise<ShopProductLinkOverview> {
    const [connection, check, counts] = await Promise.all([
      this.connections.get(connectionId),
      this.checks.find(connectionId),
      this.links.count(connectionId),
    ]);
    const stalled = check !== null && check.phase !== 'ready' && check.updatedAt < stalledBefore();
    return {
      blocker: blockerOf(connection),
      check: stalled ? { ...check, failedAt: check.failedAt ?? check.updatedAt } : check,
      counts,
    };
  }

  async list(connectionId: string, filter: ShopProductLinkFilter): Promise<ShopProductLinkView[]> {
    const links = await this.links.list(connectionId, filter);
    const variants = new Map(
      (await this.links.describeVariants([...new Set(links.flatMap(variantIdsOf))])).map(
        (variant) => [variant.variantId, variant]
      )
    );
    return links.map((link) => ({
      link,
      variants: variantIdsOf(link)
        .map((id) => variants.get(id))
        .filter((variant): variant is ShopProductLinkVariant => variant !== undefined),
    }));
  }

  async startCheck(connectionId: string, { resume }: { resume: boolean }): Promise<void> {
    await this.assertCanCheck(await this.connections.get(connectionId));
    await this.enqueue(
      connectionId,
      resume
        ? await this.checks.resume(connectionId, stalledBefore())
        : await this.checks.begin({ connectionId, checkId: randomUUID() }, stalledBefore())
    );
  }

  async approve(
    connectionId: string,
    approvals: ShopProductLinkApproval[],
    userId: string | null
  ): Promise<ShopProductLinkApprovalResult> {
    const check = await this.checks.find(connectionId);
    if (check?.phase !== 'ready') {
      throw new ShopProductLinkBusyException(connectionId);
    }
    const picked = new Map(approvals.map(({ linkId, variantId }) => [linkId, variantId]));
    const rows = await this.links.findByIds(connectionId, [...picked.keys()]);

    let linked = 0;
    for (const row of rows) {
      const variantId = approvableVariant(row, picked.get(row.id));
      if (variantId !== null && (await this.link(row, variantId, userId))) {
        linked += 1;
      }
    }
    return { linked, refused: approvals.length - linked };
  }

  async approveAllSuggested(connectionId: string, userId: string | null): Promise<void> {
    await this.enqueue(connectionId, await this.checks.beginLinking(connectionId, userId));
  }

  async linkNextSuggested(
    connectionId: string,
    limit: number,
    userId: string | null
  ): Promise<number> {
    const rows = await this.links.list(connectionId, { status: 'suggested', limit, offset: 0 });
    for (const row of rows) {
      await this.link(row, row.variantId ?? '', userId);
    }
    return rows.length;
  }

  async unlink(connectionId: string, linkId: string): Promise<void> {
    const [row] = await this.links.findByIds(connectionId, [linkId]);
    if (row?.status !== 'linked' || row.approvedAt === null || row.variantId === null) {
      throw new ShopProductLinkNotFoundException(connectionId, linkId);
    }
    const { variantId } = row;
    await this.removeMapping(
      connectionId,
      CORE_ENTITY_TYPE.ShopProduct,
      row.externalProductId,
      variantId
    );
    await this.removeMapping(
      connectionId,
      CORE_ENTITY_TYPE.ShopProductVariant,
      row.externalVariantId,
      variantId
    );

    const [variant] = await this.links.describeVariants([variantId]);
    // The parent stays while another variant of the product is in the shop.
    if (
      variant !== undefined &&
      !(await this.links.hasLinkedSibling(connectionId, variant.productId, variantId))
    ) {
      await this.removeMapping(
        connectionId,
        CORE_ENTITY_TYPE.ShopProduct,
        row.externalParentProductId,
        variant.productId
      );
    }
    await this.links.markUnlinked(linkId);
  }

  async listAttention(): Promise<ShopProductLinkAttention[]> {
    const waiting = await this.checks.listWithSuggestions(
      new Date(Date.now() - ATTENTION_WINDOW_MS)
    );
    if (waiting.length === 0) {
      return [];
    }
    const names = new Map(
      (await this.connections.list({ status: 'active' })).map(({ id, name }) => [id, name])
    );
    return waiting.flatMap((shop) => {
      const connectionName = names.get(shop.connectionId);
      return connectionName === undefined ? [] : [{ ...shop, connectionName }];
    });
  }

  /** `false` when the pair cannot be linked. The row then says why. */
  private async link(
    row: ShopProductLink,
    variantId: string,
    userId: string | null
  ): Promise<boolean> {
    const { id, connectionId } = row;
    const [variant] = await this.links.describeVariants([variantId]);
    if (variant === undefined) {
      await this.links.refuse(id, null, variantId);
      return false;
    }
    const obstacle = await this.links.findObstacle(row, variantId);
    if (obstacle !== null) {
      await this.links.refuse(id, obstacle, variantId);
      return false;
    }
    try {
      await this.addMapping(
        connectionId,
        CORE_ENTITY_TYPE.ShopProduct,
        row.externalParentProductId,
        variant.productId
      );
      await this.addMapping(
        connectionId,
        CORE_ENTITY_TYPE.ShopProduct,
        row.externalProductId,
        variantId
      );
      await this.addMapping(
        connectionId,
        CORE_ENTITY_TYPE.ShopProductVariant,
        row.externalVariantId,
        variantId
      );
    } catch (error) {
      // A publish took one of the ids between the question and the write.
      if (!(error instanceof IdentifierMappingConflictException)) {
        throw error;
      }
      await this.links.refuse(id, 'linked-elsewhere', variantId);
      return false;
    }
    await this.streamItems.restoreItem({ connectionId, variantId }, null);
    await this.links.markLinked(id, variantId, userId);
    return true;
  }

  private async addMapping(
    connectionId: string,
    entityType: string,
    externalId: string | null,
    internalId: string
  ): Promise<void> {
    if (externalId !== null) {
      await this.mappings.getOrCreateExactMapping(entityType, externalId, internalId, connectionId);
    }
  }

  /** Only a mapping that still says what the link says. */
  private async removeMapping(
    connectionId: string,
    entityType: string,
    externalId: string | null,
    internalId: string
  ): Promise<void> {
    if (
      externalId !== null &&
      (await this.mappings.getInternalId(entityType, externalId, connectionId)) === internalId
    ) {
      await this.mappings.deleteMapping(entityType, externalId, connectionId);
    }
  }

  private async assertCanCheck(connection: Connection): Promise<void> {
    const blocker = blockerOf(connection);
    if (blocker !== null) {
      throw new ShopProductLinkBlockedException(connection.id, blocker);
    }
    const adapter = await this.integrations.getCapabilityAdapter<ShopProductManagerPort>(
      connection.id,
      'ProductPublisher'
    );
    if (!isShopProductLister(adapter)) {
      throw new ShopProductLinkBlockedException(connection.id, 'shop-not-supported');
    }
  }

  private async enqueue(connectionId: string, check: ShopProductLinkCheck | null): Promise<void> {
    if (check === null) {
      throw new ShopProductLinkBusyException(connectionId);
    }
    try {
      await enqueueShopProductLinkJob(this.jobs, check);
    } catch (error) {
      // Without a job the check would look busy until it counts as stalled.
      await this.checks.fail(check);
      throw error;
    }
  }
}

function stalledBefore(): Date {
  return new Date(Date.now() - STALLED_AFTER_MS);
}

function blockerOf({ id, config, enabledCapabilities }: Connection): ShopProductLinkBlocker | null {
  if (
    !enabledCapabilities.includes('ProductPublisher') ||
    enabledCapabilities.includes('ProductMaster')
  ) {
    return 'shop-not-supported';
  }
  const masterConnectionId = readMasterCatalogConnectionId(config);
  return masterConnectionId === null || masterConnectionId === id ? 'no-master-catalogue' : null;
}

function variantIdsOf({ variantId, candidateVariantIds }: ShopProductLink): string[] {
  return variantId === null ? candidateVariantIds : [variantId];
}

/** The variant an approval of this row links, or `null` when the row takes none. */
function approvableVariant(row: ShopProductLink, picked: string | undefined): string | null {
  if (row.status === 'suggested') {
    return picked === undefined || picked === row.variantId ? row.variantId : null;
  }
  const canPick =
    row.status === 'unclear' && row.reason !== null && PICKABLE_LINK_REASONS.includes(row.reason);
  return canPick && picked !== undefined && row.candidateVariantIds.includes(picked)
    ? picked
    : null;
}
