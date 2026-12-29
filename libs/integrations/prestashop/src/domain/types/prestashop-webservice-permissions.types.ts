/**
 * PrestaShop Webservice Permission Types
 *
 * What `GET /api` reports about the calling key (#4459): one entry per
 * resource the key may use, with the HTTP methods it may use on it. A resource
 * absent from the map is not granted at all.
 *
 * @module libs/integrations/prestashop/src/domain/types
 */

export const PrestashopWebserviceMethodValues = [
  'get',
  'put',
  'post',
  'patch',
  'delete',
  'head',
] as const;
export type PrestashopWebserviceMethod = (typeof PrestashopWebserviceMethodValues)[number];

export type PrestashopResourcePermissions = Record<
  string,
  Partial<Record<PrestashopWebserviceMethod, boolean>>
>;
