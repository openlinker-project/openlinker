/**
 * Shop Product Link Run Service (#4729)
 *
 * A check goes through `reading` and `comparing`; "link every clear pair" adds
 * `linking`. All three save their progress as they go, so a job may stop anywhere and
 * the next one continues: reading keeps the shop's cursor beside the rows it brought,
 * and the other two take rows out of the set they read from.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IShopProductLinkRunService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { ShopProductManagerPort } from '@openlinker/core/listings';
import { isShopProductLister } from '@openlinker/core/listings';
import { JOB_ENQUEUE_TOKEN, JobEnqueuePort } from '@openlinker/core/sync';

import { ShopProductLinkBlockedException } from '../../domain/exceptions/shop-product-link.exceptions';
import type { ShopProductLister } from '../../domain/ports/capabilities/shop-product-lister.capability';
import {
  ShopProductLinkCheckRepositoryPort,
  type ShopProductLinkCheckKey,
} from '../../domain/ports/shop-product-link-check-repository.port';
import type { ShopProductLinkCheck } from '../../domain/types/shop-product-link.types';
import type { ShopProductListItem } from '../../domain/types/shop-product-list.types';
import {
  SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_SERVICE_TOKEN,
} from '../../listings.tokens';
import type {
  IShopProductLinkRunService,
  ShopProductLinkRunOutcome,
} from '../interfaces/shop-product-link-run.service.interface';
import { IShopProductLinkService } from '../interfaces/shop-product-link.service.interface';
import {
  barcodeForms,
  compareShopProduct,
  LinkableVariantIndex,
  toBarcodeKey,
} from './compare-shop-product';
import { OfferLinkingService } from './offer-linking.service';
import { readMasterCatalogConnectionId } from './read-master-catalog-connection-id';
import { enqueueShopProductLinkJob } from './shop-product-link-job';

const COMPARE_PAGE_SIZE = 200;
const LINK_PAGE_SIZE = 25;

@Injectable()
export class ShopProductLinkRunService implements IShopProductLinkRunService {
  constructor(
    @Inject(SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN)
    private readonly checks: ShopProductLinkCheckRepositoryPort,
    @Inject(SHOP_PRODUCT_LINK_SERVICE_TOKEN)
    private readonly links: IShopProductLinkService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobs: JobEnqueuePort,
    private readonly offerLinking: OfferLinkingService
  ) {}

  async run(
    key: ShopProductLinkCheckKey,
    { maxDurationMs }: { maxDurationMs: number }
  ): Promise<ShopProductLinkRunOutcome> {
    const check = await this.checks.claim(key);
    if (check === null) {
      return 'replaced';
    }
    try {
      return await this.work(check, Date.now() + maxDurationMs);
    } catch (error) {
      await this.checks.fail(key);
      throw error;
    }
  }

  private async work(
    claimed: ShopProductLinkCheck,
    stopAt: number
  ): Promise<ShopProductLinkRunOutcome> {
    const advance = await this.prepare(claimed);
    let check: ShopProductLinkCheck | null = claimed;

    while (check !== null && check.phase !== 'ready') {
      if (Date.now() >= stopAt) {
        check = await this.checks.nextStep(claimed);
        if (check !== null) {
          await enqueueShopProductLinkJob(this.jobs, check);
          return 'continues';
        }
      } else {
        check = await advance(check);
      }
    }
    return check === null ? 'replaced' : 'done';
  }

  /** One bounded piece of whichever phase the check is in. `null` when it was replaced. */
  private async prepare(
    check: ShopProductLinkCheck
  ): Promise<(check: ShopProductLinkCheck) => Promise<ShopProductLinkCheck | null>> {
    const { connection } = await this.integrations.getAdapter(check.connectionId);
    const masterConnectionId = readMasterCatalogConnectionId(connection.config);
    if (masterConnectionId === null) {
      throw new ShopProductLinkBlockedException(connection.id, 'no-master-catalogue');
    }
    let lister: ShopProductLister | null = null;

    return async (current) => {
      switch (current.phase) {
        case 'reading':
          lister ??= await this.resolveLister(connection.id);
          return this.readPage(current, lister);
        case 'comparing':
          return this.comparePage(current, masterConnectionId);
        case 'linking':
          return this.linkPage(current);
        case 'ready':
          return current;
      }
    };
  }

  private async resolveLister(connectionId: string): Promise<ShopProductLister> {
    const adapter = await this.integrations.getCapabilityAdapter<ShopProductManagerPort>(
      connectionId,
      'ProductPublisher'
    );
    if (!isShopProductLister(adapter)) {
      throw new ShopProductLinkBlockedException(connectionId, 'shop-not-supported');
    }
    return adapter;
  }

  private async readPage(
    check: ShopProductLinkCheck,
    lister: ShopProductLister
  ): Promise<ShopProductLinkCheck | null> {
    const page = await lister.listShopProducts({ cursor: check.cursor });
    return this.checks.savePage(check, { ...page, items: page.items.map(withComparableCodes) });
  }

  private async comparePage(
    check: ShopProductLinkCheck,
    masterConnectionId: string
  ): Promise<ShopProductLinkCheck | null> {
    const products = await this.checks.listUncompared(check, COMPARE_PAGE_SIZE);
    if (products.length === 0) {
      return this.checks.finishComparing(check);
    }
    const catalogue = new LinkableVariantIndex(
      await this.checks.findLinkableVariants(masterConnectionId, {
        skus: products.flatMap(({ sku }) => sku ?? []),
        barcodes: products.flatMap(({ barcode }) => (barcode ? barcodeForms(barcode) : [])),
      })
    );
    await this.checks.saveDecisions(
      products.map((product) => ({
        id: product.id,
        decision: compareShopProduct(product, catalogue, this.offerLinking),
      }))
    );
    return check;
  }

  private async linkPage(check: ShopProductLinkCheck): Promise<ShopProductLinkCheck | null> {
    const handled = await this.links.linkNextSuggested(
      check.connectionId,
      LINK_PAGE_SIZE,
      check.approvedByUserId
    );
    return handled === 0 ? this.checks.finishLinking(check) : check;
  }
}

function withComparableCodes(item: ShopProductListItem): ShopProductListItem {
  return { ...item, sku: item.sku?.trim() || null, barcode: toBarcodeKey(item.barcode) };
}
