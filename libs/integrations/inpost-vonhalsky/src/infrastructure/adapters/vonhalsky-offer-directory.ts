/**
 * InPost Von Halsky Offer Directory
 *
 * Finds offers by `externalId`. InPost has no such filter, so this keeps the
 * `externalId` of every offer of one organization in memory.
 *
 * The first look-up reads the whole list. InPost never deletes an offer and the
 * list is read oldest first, so a later look-up reads only its end. When the
 * number of known offers is not the total that InPost reports, the whole list
 * is read again.
 *
 * One directory lives as long as the process and serves every adapter of the
 * organization, one look-up at a time. A failed read throws: the caller must not
 * read it as "there is no such offer".
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import { VONHALSKY_MAX_OFFER_PAGE } from './vonhalsky-offer-reader';

export interface VonHalskyOfferReference {
  readonly id: string;
  readonly externalId: string | null;
}

/** One page of the offer list, oldest offer first. */
export interface VonHalskyOfferReferencePage {
  readonly references: readonly VonHalskyOfferReference[];
  /** Null when InPost sent no usable total. */
  readonly total: number | null;
}

export type ReadVonHalskyOfferReferences = (offset: number) => Promise<VonHalskyOfferReferencePage>;

export class VonHalskyOfferDirectory {
  private readonly externalIds = new Map<string, string | null>();
  private queue: Promise<unknown> = Promise.resolve();

  /** Ids of the offers with this `externalId`, oldest first. */
  find(externalId: string, readPage: ReadVonHalskyOfferReferences): Promise<string[]> {
    const result = this.queue.then(async () => {
      await this.refresh(readPage);
      return [...this.externalIds].filter(([, known]) => known === externalId).map(([id]) => id);
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async refresh(readPage: ReadVonHalskyOfferReferences): Promise<void> {
    const start = Math.max(0, this.externalIds.size - VONHALSKY_MAX_OFFER_PAGE);
    const total = await this.walk(start, readPage);
    if (start > 0 && total !== this.externalIds.size) {
      this.externalIds.clear();
      await this.walk(0, readPage);
    }
  }

  /** Returns the total that InPost reported, or null when it sent none. */
  private async walk(start: number, readPage: ReadVonHalskyOfferReferences): Promise<number | null> {
    let offset = start;
    for (;;) {
      const { references, total } = await readPage(offset);
      references.forEach(({ id, externalId }) => this.externalIds.set(id, externalId));
      offset += references.length;
      const isLast =
        references.length === 0 ||
        (total === null ? references.length < VONHALSKY_MAX_OFFER_PAGE : offset >= total);
      if (isLast) {
        return total;
      }
    }
  }
}

/** The directories of one process, by environment and organization. */
export class VonHalskyOfferDirectories {
  private readonly directories = new Map<string, VonHalskyOfferDirectory>();

  for(environment: string, organizationId: string): VonHalskyOfferDirectory {
    const key = `${environment}:${organizationId}`;
    let directory = this.directories.get(key);
    if (directory === undefined) {
      directory = new VonHalskyOfferDirectory();
      this.directories.set(key, directory);
    }
    return directory;
  }
}
