/**
 * Furgonetka Constants
 *
 * Identifiers and wire facts shared by the plugin descriptor, the HTTP client,
 * the OAuth adapter and the host controller. Measured on the sandbox
 * (2026-12-07): the API answers 400 "JSON decode error" when a bodiless request
 * carries the vendor `Content-Type`, so the media type is sent as `Accept` on
 * every call and as `Content-Type` only with a body.
 *
 * @module libs/integrations/furgonetka/src
 */
import type { FurgonetkaEnvironment } from './domain/types/furgonetka-config.types';

export const FURGONETKA_ADAPTER_KEY = 'furgonetka.api.v1';
export const FURGONETKA_PLATFORM_TYPE = 'furgonetka';
/** Short brand label for exception prefixes and validator messages. */
export const FURGONETKA_BRAND = 'Furgonetka';

export const FURGONETKA_MEDIA_TYPE = 'application/vnd.furgonetka.v1+json';

export const FURGONETKA_BASE_URLS: Readonly<Record<FurgonetkaEnvironment, string>> = {
  sandbox: 'https://api.sandbox.furgonetka.pl',
  production: 'https://api.furgonetka.pl',
};

/** Returned by the token endpoint today (30 days); used only when a reply omits `expires_in`. */
export const FURGONETKA_DEFAULT_TOKEN_LIFE_SECONDS = 2_592_000;
