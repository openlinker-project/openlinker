/**
 * Serving a product's picture to a browser (#3340 follow-up)
 *
 * `products.images[]` holds the url the CATALOGUE SYNC used to reach the
 * shop. That is not the same thing as a url a browser can open, and on a
 * whole class of deployments it is not even close: anywhere the shop is
 * reachable only from the backend's own network — every Docker-compose
 * install, the bundled demo among them — the stored value is a host name the
 * browser cannot resolve at all. Measured on the demo database: 71 of 71
 * products with images carried one (`http://prestashop/img/...`,
 * `http://host.docker.internal:5056/...`). Every product picture in the
 * product list, the listings wizard and the pack bench was a silent blank.
 *
 * Two further reasons the answer is a proxy rather than "store a better url":
 *
 *   1. **Mixed content.** An https deployment loading an http shop image is
 *      blocked by the browser, with no error a user can act on.
 *   2. **The shop's address is the operator's business.** Handing the browser
 *      the internal host name publishes a piece of their topology to anyone
 *      who opens dev tools.
 *
 * ## The caller never names a url
 *
 * `index` selects from the product's OWN stored array. A route that accepted
 * a url would be a server-side request forgery primitive pointed at whatever
 * the caller liked; this one can only fetch what the operator's own catalogue
 * sync already wrote. That containment is the whole security argument, so it
 * must not be relaxed into a `?url=` parameter for convenience.
 *
 * ## The stored url is NOT uniformly operator-authored
 *
 * Index-not-url bounds the reachable set to what the catalogue sync wrote -
 * and the WooCommerce product mapper writes `i.src` VERBATIM from the shop's
 * own response, as the Allegro one does. So a hostile or compromised shop
 * chooses part of that set, and this service reaches it from inside the
 * backend's network. `isProductImageUrlAllowed` is the second bound that
 * follows from that: link-local and the metadata hostnames are refused, on
 * every hop, while the private ranges the feature exists to reach stay
 * allowed. Its own module docblock explains why it is not `isUrlSsrfSafe`.
 *
 * Redirects are followed BY HAND for the same reason. `redirect: 'follow'`
 * checks the first url and then goes wherever the shop points, which makes
 * the check a formality - a 302 to `169.254.169.254` would have sailed
 * through it.
 *
 * ## The load on the shop is bounded
 *
 * A product list asks for a page of pictures at once, and a shop that counts
 * requests per IP blocks the whole host, synchronisation included. So every
 * request, redirect hops too, goes through the shared outbound transport on a
 * bucket of its own per host (`OL_PRODUCT_IMAGE_FETCH_PER_MINUTE`). The bucket
 * is not the connection's: opening a list must not delay orders and stock, and
 * a stored picture url does not name a connection. A fetched picture is then
 * served from memory (`ProductImageCache`), and concurrent requests for one
 * picture share one fetch. A request that got no slot in time, or met a shop
 * that is throttling, answers `not-ready`, which a client may retry.
 *
 * Everything else here is a bound rather than a policy: a timeout, a byte
 * cap, http/https only, and a refusal to pass through anything the upstream
 * did not label as an image.
 *
 * @module apps/api/src/products/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { HTTP_TRANSPORT_FACTORY_TOKEN } from '@openlinker/plugin-sdk';
import { getEnvNumber } from '@openlinker/shared/config';
import { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { Logger } from '@openlinker/shared/logging';
import {
  RateLimitAbortedError,
  RateLimitTimeoutError,
  runWithPriority,
} from '@openlinker/shared/rate-limit';
import { ProductImageCache } from './product-image-cache';
import { isProductImageUrlAllowed } from './product-image-url-safety';
import { resolveVariantImageList } from './variant-image-list';

/** How long one request may wait for its turn in OpenLinker's own queue. */
const QUEUE_WAIT_MS = 8_000;

/**
 * The limit for one picture: every wait for a turn, every redirect hop and the
 * body together. It must stay below the web client's own 30 s request timeout,
 * or the client gives up before the answer arrives.
 */
const PICTURE_TIMEOUT_MS = 16_000;

const DEFAULT_FETCH_PER_MINUTE = 60;

/**
 * Requests to one host waiting for response headers at the same time. The
 * transport frees the slot when the headers arrive, so this does not bound
 * body downloads; those are bounded by `PICTURE_TIMEOUT_MS` and
 * `MAX_IMAGE_BYTES`.
 */
const MAX_CONCURRENT_PER_HOST = 2;

const DEFAULT_CACHE_MB = 64;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * A product photo above this is a mis-stored asset, not a thumbnail. The cap
 * is enforced on the streamed bytes as well as on `content-length`, because a
 * chunked response declares no length at all.
 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// A raster allow-list, not a prefix: `image/svg+xml` is an `image/` type that
// executes script when a browser renders it as a document rather than in an
// `<img>` - navigating directly to this route (a pasted link, a tab opened
// from an `<img>`'s address) renders the upstream's bytes as a DOCUMENT in
// this API's own origin, where the HttpOnly refresh cookie and the CSRF
// pairing live. Every other `image/*` type is inert once served this way.
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);

/**
 * How many redirects to follow before giving up.
 *
 * Followed by hand rather than by `redirect: 'follow'`, so that every hop's
 * host is re-checked - otherwise the check applies to the first url only and
 * a shop can 302 to anywhere. Three is generous for a CDN or an http-to-https
 * upgrade and short enough that a redirect loop ends as a failed thumbnail
 * rather than as a held worker.
 */
const MAX_REDIRECTS = 3;

export interface ProductImage {
  readonly bytes: Buffer;
  readonly contentType: string;
}

export type ProductImageFailure =
  /** No such product, or it carries no image at that index. */
  | 'not-found'
  /**
   * The stored value is not a fetchable http(s) url, or names a host this
   * proxy refuses to reach - see `isProductImageUrlAllowed`.
   */
  | 'unusable-url'
  /** The shop did not answer, answered an error, or answered too slowly. */
  | 'upstream-unavailable'
  /**
   * Not fetched yet: the request got no slot in time, or the shop is
   * throttling (429, or 503 with `Retry-After`). The only failure worth
   * asking about again.
   */
  | 'not-ready'
  /** It answered, but with something that is not an image, or is too large. */
  | 'not-an-image';

export type ProductImageResult =
  | { readonly kind: 'image'; readonly image: ProductImage }
  | { readonly kind: 'failure'; readonly reason: ProductImageFailure };

/**
 * Whether a status is one that carries a `Location` worth following.
 *
 * The set, not `>= 300 && < 400`: 304 and 305 carry no redirect target a
 * fetch should chase, and treating them as one would follow a stale header
 * or, for 305, a proxy instruction.
 */
function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * Releases the socket of a response whose body will not be read. Left alone,
 * undici holds the connection until the response is garbage-collected.
 */
async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

@Injectable()
export class ProductImageProxyService {
  private readonly logger = new Logger(ProductImageProxyService.name);
  private readonly requestsPerMinute = Math.max(
    1,
    getEnvNumber('OL_PRODUCT_IMAGE_FETCH_PER_MINUTE', DEFAULT_FETCH_PER_MINUTE)
  );
  private readonly cache = new ProductImageCache(
    Math.max(0, getEnvNumber('OL_PRODUCT_IMAGE_CACHE_MB', DEFAULT_CACHE_MB)) * 1024 * 1024,
    CACHE_TTL_MS
  );
  /** Fetches under way, by url. */
  private readonly pending = new Map<string, Promise<ProductImageResult>>();

  constructor(
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(HTTP_TRANSPORT_FACTORY_TOKEN)
    private readonly http: HttpTransportFactoryPort
  ) {}

  async getImage(productId: string, index: number): Promise<ProductImageResult> {
    const product = await this.products.getProduct(productId);
    return this.serveStoredUrl(product?.images?.[index], productId, index);
  }

  /**
   * One picture of a variant's RESOLVED list: its own, or the product's when it
   * has none (`resolveVariantImageList`). Same containment as `getImage`: the
   * caller names an index, never a url.
   */
  async getVariantImage(variantId: string, index: number): Promise<ProductImageResult> {
    const variant = await this.products.getVariant(variantId);
    if (!variant) return { kind: 'failure', reason: 'not-found' };
    const product =
      (variant.images?.length ?? 0) > 0 ? null : await this.products.getProduct(variant.productId);
    const { urls } = resolveVariantImageList(variant, product?.images);
    return this.serveStoredUrl(urls[index], variantId, index);
  }

  private async serveStoredUrl(
    url: string | null | undefined,
    productId: string,
    index: number
  ): Promise<ProductImageResult> {
    if (url === undefined || url === null || url === '') {
      return { kind: 'failure', reason: 'not-found' };
    }

    let target: URL;
    try {
      target = new URL(url);
    } catch {
      // A stored value that is not a url at all. Reported rather than thrown:
      // it is a catalogue-data problem, not a request problem.
      this.logger.warn(`product_image_unusable_url productId=${productId} index=${String(index)}`);
      return { kind: 'failure', reason: 'unusable-url' };
    }

    // Protocol AND host, in one predicate, so the two cannot be checked in
    // two places and drift. Logged distinctly from a malformed url: a refused
    // HOST is the interesting line in an incident, and reading it as "the
    // catalogue holds a broken value" would send an operator looking at the
    // wrong thing entirely.
    if (!isProductImageUrlAllowed(target)) {
      this.logger.warn(
        `product_image_refused_host productId=${productId} index=${String(index)} ` +
          `protocol=${target.protocol} host=${target.hostname}`
      );
      return { kind: 'failure', reason: 'unusable-url' };
    }

    const cached = this.cache.get(target.href);
    if (cached) return { kind: 'image', image: cached };

    const underWay = this.pending.get(target.href);
    if (underWay) return underWay;

    const fetching = this.fetchImage(target, productId, index)
      .then((result) => {
        if (result.kind === 'image') this.cache.set(target.href, result.image);
        return result;
      })
      .finally(() => this.pending.delete(target.href));
    this.pending.set(target.href, fetching);
    return fetching;
  }

  /**
   * One paced request. `deadline` is the whole picture's limit, shared by its
   * redirect hops. The priority context is set here instead of inherited: one
   * fetch can serve several callers, so one client that disconnects must not
   * cancel it.
   */
  private request(url: URL, deadline: AbortSignal): Promise<Response> {
    const send = this.http.forConnection(
      { id: `product-images:${url.host}` },
      { requestsPerMinute: this.requestsPerMinute, maxConcurrent: MAX_CONCURRENT_PER_HOST }
    );
    return runWithPriority(
      { priority: 'interactive', signal: AbortSignal.timeout(QUEUE_WAIT_MS) },
      () => send(url, { signal: deadline, redirect: 'manual' })
    );
  }

  private async fetchImage(
    target: URL,
    productId: string,
    index: number
  ): Promise<ProductImageResult> {
    const deadline = AbortSignal.timeout(PICTURE_TIMEOUT_MS);
    try {
      let current = target;
      let response = await this.request(current, deadline);

      // Every hop re-checked, never `redirect: 'follow'`: that checks the url
      // the catalogue holds and then goes wherever the shop sends it, so a
      // 302 to the metadata service would bypass the gate above entirely.
      for (let hop = 0; hop < MAX_REDIRECTS && isRedirect(response.status); hop += 1) {
        const location = response.headers.get('location');
        await discardBody(response);
        if (location === null || location === '') break;

        let next: URL;
        try {
          // Resolved against the CURRENT url, so a relative `Location` works
          // and an absolute one still names its own host.
          next = new URL(location, current);
        } catch {
          this.logger.warn(
            `product_image_refused_host productId=${productId} index=${String(index)} ` +
              `reason=unparseable-redirect`
          );
          return { kind: 'failure', reason: 'unusable-url' };
        }

        if (!isProductImageUrlAllowed(next)) {
          this.logger.warn(
            `product_image_refused_host productId=${productId} index=${String(index)} ` +
              `hop=${String(hop + 1)} protocol=${next.protocol} host=${next.hostname}`
          );
          return { kind: 'failure', reason: 'unusable-url' };
        }

        current = next;
        response = await this.request(current, deadline);
      }

      // Still redirecting past the cap: a loop, or a chain longer than any
      // real image needs. Reported as the shop being unreachable, which is
      // what it amounts to from here.
      if (isRedirect(response.status)) {
        await discardBody(response);
        this.logger.warn(
          `product_image_upstream_status productId=${productId} index=${String(index)} ` +
            `reason=too-many-redirects`
        );
        return { kind: 'failure', reason: 'upstream-unavailable' };
      }

      if (!response.ok) {
        await discardBody(response);
        this.logger.warn(
          `product_image_upstream_status productId=${productId} index=${String(index)} status=${String(response.status)}`
        );
        // A 503 with no `Retry-After` is usually a shop that is down, not one
        // that is pacing us; retrying it for minutes only delays the failure.
        // The transport pauses this host after such a 503 (#4608), so the
        // pictures behind it wait without sending more requests.
        const throttled =
          response.status === 429 ||
          (response.status === 503 && response.headers.get('retry-after') !== null);
        return { kind: 'failure', reason: throttled ? 'not-ready' : 'upstream-unavailable' };
      }

      const contentType = response.headers.get('content-type') ?? '';
      // Normalised (stripped of `; charset=...`, lowercased) BEFORE the
      // allow-list check, or a legitimate `image/jpeg; charset=binary`
      // response would fail an exact `Set` lookup that a `startsWith` never
      // had to worry about.
      const normalizedContentType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
      if (!ALLOWED_TYPES.has(normalizedContentType)) {
        // A shop that 200s an HTML error page is the common shape here. Passing
        // it through would put the shop's markup on our origin. `image/svg+xml`
        // is refused here too - see the allow-list's own comment.
        await discardBody(response);
        this.logger.warn(
          `product_image_not_an_image productId=${productId} contentType=${contentType}`
        );
        return { kind: 'failure', reason: 'not-an-image' };
      }

      const declared = Number(response.headers.get('content-length') ?? Number.NaN);
      if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
        await discardBody(response);
        return { kind: 'failure', reason: 'not-an-image' };
      }

      const bytes = Buffer.from(await response.arrayBuffer());
      // Re-checked after the read: a chunked response declares no length, so
      // the header test above cannot be the only bound.
      if (bytes.byteLength > MAX_IMAGE_BYTES) {
        this.logger.warn(
          `product_image_too_large productId=${productId} bytes=${String(bytes.byteLength)}`
        );
        return { kind: 'failure', reason: 'not-an-image' };
      }

      return { kind: 'image', image: { bytes, contentType: contentType.split(';')[0].trim() } };
    } catch (error) {
      if (error instanceof RateLimitAbortedError || error instanceof RateLimitTimeoutError) {
        this.logger.debug(`product_image_not_sent productId=${productId} index=${String(index)}`);
        return { kind: 'failure', reason: 'not-ready' };
      }
      // A timeout, DNS failure or refused connection. The shop being down must
      // not 500 the page that asked for a thumbnail.
      this.logger.warn(
        `product_image_upstream_unavailable productId=${productId} index=${String(index)} error=${(error as Error).message}`
      );
      return { kind: 'failure', reason: 'upstream-unavailable' };
    }
  }
}
