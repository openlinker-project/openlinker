/**
 * PrestaShop Webservice Body Helpers
 *
 * The webservice reads a resource as JSON and takes a write as XML, and the two
 * shapes differ for multi-language fields. These pure helpers translate between
 * them, so a write can start from the values the shop has.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */
import type { PrestashopLangField } from './prestashop-product-publish.types';

/**
 * A multi-language field as the JSON read reports it (`[{ id, value }]`),
 * which is a different shape from the XML the write sends.
 */
function isJsonLangField(value: unknown): value is Array<{ id: string | number; value: unknown }> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry) =>
        entry !== null &&
        typeof entry === 'object' &&
        'id' in entry &&
        'value' in entry &&
        Object.keys(entry as object).length === 2
    )
  );
}

/** A plain column as trimmed text; the JSON read leaves an empty column out. */
export function readColumn(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

export function langField(value: string, languageId = '1'): PrestashopLangField {
  return { language: [{ '@_id': languageId, '#text': value }] };
}

/**
 * One language of a multi-language field, else the first one. The shop answers
 * plain text for one language, and for several a list in JSON (`[{ id, value }]`)
 * or `{ language: ... }` in XML.
 */
export function readLangText(value: unknown, languageId: string): string {
  if (typeof value === 'string') return value;
  const entries: Array<{ id: string; text: string }> = isJsonLangField(value)
    ? value.map((entry) => ({ id: String(entry.id), text: readColumn(entry.value) }))
    : [(value as Partial<PrestashopLangField> | null | undefined)?.language ?? []]
        .flat()
        .map((entry) => ({ id: entry['@_id'], text: entry['#text'] ?? '' }));
  return (entries.find((entry) => entry.id === languageId) ?? entries[0])?.text ?? '';
}

/**
 * The ids of one association, in the order the shop lists them. JSON answers
 * with a list of `{ id }`, XML with `{ <entry>: one | many }`.
 */
export function readAssociationIds(association: unknown): string[] {
  const entries =
    typeof association === 'object' && association !== null && !Array.isArray(association)
      ? Object.values(association).flat()
      : association;
  return Array.isArray(entries)
    ? entries.map((entry) => readColumn((entry as { id?: unknown } | null)?.id)).filter(Boolean)
    : [];
}

/**
 * A read resource as a PUT body: XML language fields, no associations, and none
 * of the `skipped` fields. An association left out keeps the one in the shop.
 */
export function toWritableBody(
  resource: Record<string, unknown>,
  skipped: readonly string[] = []
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resource)) {
    if (key === 'associations' || skipped.includes(key)) continue;
    body[key] = isJsonLangField(value)
      ? {
          language: value.map((entry) => ({
            '@_id': String(entry.id),
            '#text':
              typeof entry.value === 'string' || typeof entry.value === 'number'
                ? String(entry.value)
                : '',
          })),
        }
      : value;
  }
  return body;
}
