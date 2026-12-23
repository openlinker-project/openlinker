/**
 * An `<img>` that needs a bearer token (#3340 follow-up)
 *
 * `GET /products/:id/images/:index` is behind the ordinary route guard, and
 * the access token lives in memory and travels as an `Authorization` header
 * (`shared/auth/jwt-bearer-session-adapter.ts` — it is deliberately NOT in
 * `localStorage` and deliberately NOT a cookie the browser would attach on
 * its own). An `<img src>` cannot carry a header, so the browser's own image
 * load would arrive unauthenticated and be refused.
 *
 * So the bytes are fetched the same way every other authenticated read is,
 * and handed to the `<img>` as an object url.
 *
 * ## The alternatives, and why not
 *
 * Making the route public would put the operator's catalogue imagery behind
 * nothing but an unguessable id, which is not authorization — and the
 * deny-by-default route rule (#2079) exists precisely to stop that reasoning.
 * A signed short-lived url would work and is what a high-volume image service
 * would do; it is more machinery than this needs while the images are
 * thumbnails on screens a handful of people have open.
 *
 * ## What it costs, stated
 *
 * One request and one object url per image, revoked when the path changes or
 * the component unmounts — a leaked object url holds its bytes for the life
 * of the document. The browser's HTTP cache still applies (the route sends
 * `Cache-Control: private, max-age=3600`), so a re-render inside the hour
 * costs no network.
 *
 * ## Waiting for the shop
 *
 * The API fetches a product picture from the shop at a limited pace and answers
 * `PRODUCT_IMAGE_NOT_READY` when its turn has not come yet. The hook then asks
 * again after a growing delay and stays `loading`. At most three pictures are
 * asked for at a time, see `createRequestGate`.
 *
 * A picture that OpenLinker stores itself (a return photo) has no shop to wait
 * for. Its caller passes `source: 'openlinker'`, and it is asked for at once.
 *
 * @module apps/web/src/shared/hooks
 */
import { useEffect, useState } from 'react';

import { ApiError } from '../api/api-error';
import { createRequestGate } from '../lib/request-gate';

const pictureGate = createRequestGate(3);

/** Waits before asking again. After the last one the picture counts as failed. */
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 30_000];

/** Where the API gets the bytes: from the shop at a limited pace, or from its own store. */
export type AuthenticatedImageSource = 'shop' | 'openlinker';

export type AuthenticatedImageState =
  /** No path was given — the thing has no picture. Not a failure. */
  | { readonly status: 'absent' }
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly objectUrl: string }
  | { readonly status: 'failed' };

/**
 * Fetches the bytes. Supplied by the CALLER rather than resolved here, because
 * `shared` may not import `app` — the dependency direction is
 * `app -> pages -> features -> shared`, and a shared hook reaching for the api
 * client inverts it. `usePaginatedTotal` takes its `queryFn` the same way, for
 * the same reason. A feature passes `apiClient.requestBlob`.
 */
export type AuthenticatedImageFetcher = (path: string) => Promise<Blob>;

export function useAuthenticatedImage(
  path: string | null | undefined,
  fetchImage: AuthenticatedImageFetcher,
  source: AuthenticatedImageSource = 'shop'
): AuthenticatedImageState {
  const [state, setState] = useState<AuthenticatedImageState>({ status: 'absent' });

  useEffect(() => {
    if (path === null || path === undefined || path === '') {
      setState({ status: 'absent' });
      return;
    }

    // Guards against a late response for a path the component has moved on
    // from — the bench hero swaps its item as the packer scans, so an
    // in-flight request for the previous item must not paint over the new one.
    let live = true;
    let created: string | null = null;
    let leaveGate: () => void = () => undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setState({ status: 'loading' });

    const load = (attempt: number): void => {
      void fetchImage(path).then(
        (blob) => {
          leaveGate();
          if (!live) return;
          created = URL.createObjectURL(blob);
          setState({ status: 'ready', objectUrl: created });
        },
        (error: unknown) => {
          leaveGate();
          if (!live) return;
          if (
            error instanceof ApiError &&
            error.code === 'PRODUCT_IMAGE_NOT_READY' &&
            attempt < RETRY_DELAYS_MS.length
          ) {
            retryTimer = setTimeout(() => {
              ask(attempt + 1);
            }, RETRY_DELAYS_MS[attempt]);
            return;
          }
          // A 404 (no such image, or the shop did not answer) and a network
          // failure are one state to a caller painting a picture: there is
          // nothing to show. The API log distinguishes them for an operator.
          setState({ status: 'failed' });
        }
      );
    };
    const ask = (attempt: number): void => {
      leaveGate = pictureGate.enter(() => {
        load(attempt);
      });
    };
    if (source === 'shop') ask(0);
    else load(0);

    return () => {
      live = false;
      clearTimeout(retryTimer);
      leaveGate();
      if (created !== null) URL.revokeObjectURL(created);
    };
  }, [fetchImage, path, source]);

  return state;
}
