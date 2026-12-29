/**
 * Catalogue Stream Service (#4710, ADR-094)
 *
 * One pass over the live variants of a shop's master catalogue. For each variant it
 * compares a fingerprint of OpenLinker's own copy of the content with the one last sent,
 * and queues a publish when they differ. An unchanged catalogue therefore costs local
 * reads and starts no job.
 *
 * The publish reads the master live, so it may send content newer than the fingerprint.
 * The next catalogue sync then changes the fingerprint and the variant is sent once
 * more. The other order, a change that is never sent, cannot happen.
 *
 * The row is written BEFORE the publish is queued. A run that dies in between leaves a
 * request without a record, which counts as running for a short while and is then sent
 * again, instead of a queued publish nobody remembers.
 *
 * @module libs/core/src/listings/application/services
 * @implements {ICatalogueStreamService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  type Connection,
  ConnectionPort,
  readCatalogueStream,
  readPricingRuleForSource,
  readSendUnmappedAttributes,
} from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { Logger } from '@openlinker/shared/logging';

import {
  CatalogueStreamRepositoryPort,
  type CatalogueStreamScope,
} from '../../domain/ports/catalogue-stream-repository.port';
import {
  type CatalogueContentSettings,
  type CatalogueStreamAttention,
  type CatalogueStreamBlocker,
  type CatalogueStreamCandidate,
  type CatalogueStreamCursor,
  type CatalogueStreamOverview,
  type CatalogueStreamRunInput,
  type CatalogueStreamRunResult,
  decideCatalogueStreamAction,
  fingerprintCatalogueContent,
} from '../../domain/types/catalogue-stream.types';
import type { PublishProductStatus } from '../../domain/types/product-publish.types';
import {
  CATALOGUE_STREAM_REPOSITORY_TOKEN,
  PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN,
} from '../../listings.tokens';
import type { ICatalogueStreamService } from '../interfaces/catalogue-stream.service.interface';
import { IProductPublishEnqueueService } from '../interfaces/product-publish-enqueue.service.interface';
import { readMasterCatalogConnectionId } from './read-master-catalog-connection-id';

/**
 * Publishes of one shop that may wait for an answer at the same time. The stream slows
 * down to the pace of the shop instead of filling the queue ahead of it.
 */
export const CATALOGUE_STREAM_MAX_UNANSWERED = 200;
/** A publish older than this no longer holds a place, so dead jobs cannot stop the stream. */
const UNANSWERED_WINDOW_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;
const REFUSALS_SHOWN = 50;

const NO_COUNTS = { total: 0, sent: 0, waiting: 0, refused: 0 };

@Injectable()
export class CatalogueStreamService implements ICatalogueStreamService {
  private readonly logger = new Logger(CatalogueStreamService.name);

  constructor(
    @Inject(CATALOGUE_STREAM_REPOSITORY_TOKEN)
    private readonly items: CatalogueStreamRepositoryPort,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN)
    private readonly publishing: IProductPublishEnqueueService
  ) {}

  async run(
    connectionId: string,
    input: CatalogueStreamRunInput
  ): Promise<CatalogueStreamRunResult> {
    const connection = await this.connections.get(connectionId);
    const setting = readCatalogueStream(connection.config);
    if (!setting.enabled) {
      return stopped('off', null);
    }
    const target = await this.resolveTarget(connection);
    if ('blocker' in target) {
      this.logger.warn(
        `Catalogue stream is on for connection ${connectionId} and cannot run: ${target.blocker}`
      );
      return stopped(target.blocker, input.cursor);
    }

    const unanswered = await this.items.countUnanswered(
      connectionId,
      new Date(Date.now() - UNANSWERED_WINDOW_MS)
    );
    const room = Math.min(input.budget, CATALOGUE_STREAM_MAX_UNANSWERED - unanswered);
    if (room <= 0) {
      return stopped('ran', input.cursor);
    }

    const settings: CatalogueContentSettings = {
      pricingRule: readPricingRuleForSource(connection.config, target.scope.masterConnectionId),
      sendUnmappedAttributes: readSendUnmappedAttributes(connection.config),
    };
    return this.walk(target.scope, { ...input, budget: room }, settings, setting.status);
  }

  async getOverview(connectionId: string): Promise<CatalogueStreamOverview> {
    const connection = await this.connections.get(connectionId);
    const setting = readCatalogueStream(connection.config);
    const target = await this.resolveTarget(connection);
    if ('blocker' in target) {
      return { ...setting, blocker: target.blocker, counts: NO_COUNTS, refusals: [] };
    }
    const [counts, refusals] = await Promise.all([
      this.items.count(target.scope),
      this.items.listRefusals(target.scope, REFUSALS_SHOWN),
    ]);
    return { ...setting, blocker: null, counts, refusals };
  }

  async listAttention(): Promise<CatalogueStreamAttention[]> {
    const summaries = await this.items.summarizeRefusals();
    if (summaries.length === 0) {
      return [];
    }
    const streaming = new Map(
      (await this.connections.list({ status: 'active' }))
        .filter((connection) => readCatalogueStream(connection.config).enabled)
        .map((connection) => [connection.id, connection.name])
    );
    return summaries.flatMap((summary) => {
      const connectionName = streaming.get(summary.connectionId);
      return connectionName === undefined ? [] : [{ ...summary, connectionName }];
    });
  }

  resendRefused(connectionId: string): Promise<number> {
    return this.items.markRefusedForResend(connectionId);
  }

  private async walk(
    scope: CatalogueStreamScope,
    input: CatalogueStreamRunInput,
    settings: CatalogueContentSettings,
    status: PublishProductStatus
  ): Promise<CatalogueStreamRunResult> {
    let cursor = input.cursor;
    let scanned = 0;
    let published = 0;
    let adopted = 0;

    while (scanned < input.scanLimit) {
      const page = await this.items.listCandidates(scope, cursor, PAGE_SIZE);
      for (const candidate of page) {
        const fingerprint = fingerprintCatalogueContent(candidate.content, settings);
        const action = decideCatalogueStreamAction(candidate, fingerprint, new Date());
        if (action === 'publish') {
          if (published >= input.budget) {
            return { outcome: 'ran', scanned, published, adopted, nextCursor: cursor };
          }
          await this.publish(scope.connectionId, candidate, fingerprint, status);
          published += 1;
        } else if (action === 'adopt') {
          await this.items.saveItem(
            { connectionId: scope.connectionId, variantId: candidate.variantId },
            { fingerprint, requestedAt: null, listingCreationRecordId: null }
          );
          adopted += 1;
        }
        scanned += 1;
        cursor = positionOf(candidate);
      }
      if (page.length < PAGE_SIZE) {
        return { outcome: 'ran', scanned, published, adopted, nextCursor: null };
      }
    }
    return { outcome: 'ran', scanned, published, adopted, nextCursor: cursor };
  }

  private async publish(
    connectionId: string,
    candidate: CatalogueStreamCandidate,
    fingerprint: string,
    status: PublishProductStatus
  ): Promise<void> {
    const key = { connectionId, variantId: candidate.variantId };
    const request = { fingerprint, requestedAt: new Date() };
    await this.items.saveItem(key, { ...request, listingCreationRecordId: null });
    let recordId: string;
    try {
      const { listingCreationRecord } = await this.publishing.enqueuePublish({
        connectionId,
        internalVariantId: candidate.variantId,
        status,
        keepShopState: true,
      });
      recordId = listingCreationRecord.id;
    } catch (error) {
      await this.items.restoreItem(key, candidate.item);
      throw error;
    }
    await this.items.saveItem(key, { ...request, listingCreationRecordId: recordId });
  }

  private async resolveTarget(
    connection: Connection
  ): Promise<{ scope: CatalogueStreamScope } | { blocker: CatalogueStreamBlocker }> {
    const metadata = await this.integrations.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    if (metadata.acceptsCatalogueStream !== true) {
      return { blocker: 'shop-not-supported' };
    }
    const masterConnectionId = readMasterCatalogConnectionId(connection.config);
    if (masterConnectionId === null || masterConnectionId === connection.id) {
      return { blocker: 'no-master-catalogue' };
    }
    return { scope: { connectionId: connection.id, masterConnectionId } };
  }
}

function positionOf({ productId, variantId }: CatalogueStreamCandidate): CatalogueStreamCursor {
  return { productId, variantId };
}

function stopped(
  outcome: CatalogueStreamRunResult['outcome'],
  nextCursor: CatalogueStreamCursor | null
): CatalogueStreamRunResult {
  return { outcome, scanned: 0, published: 0, adopted: 0, nextCursor };
}
