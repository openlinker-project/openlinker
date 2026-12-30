/**
 * Mirakl Card Refusal Policy
 *
 * Turns the reason a P41 card import gave for a refused card into errors an
 * operator can read. The import reports come in two shapes, both seen on
 * Empik staging (2026-12-21):
 *
 * - `MCM-04000|422:["Optyka: Podanie wartości jest wymagane" "..."]`: a list
 *   of messages, a required attribute named by its label.
 * - `MCM-05000|The 'ZDJECIE_OKLADKI_PRZOD_DUZY' attribute is required.`: one
 *   message, a required attribute named by its code.
 *
 * PM11 can report an attribute OPTIONAL that the import then requires, so this
 * refusal is the only place such a requirement shows. Each required attribute
 * becomes its own error naming it; any other message is kept without the
 * error code. A reason in neither shape is returned as it is.
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import type { CreateOfferValidationError } from '@openlinker/core/listings';

const ERROR_CODE_PREFIX = /^[A-Z]+-\d+\|(?:\d{3}:)?/;
const REQUIRED_BY_LABEL = /^(.+?):\s*Podanie wartości jest wymagane\.?$/;
const REQUIRED_BY_CODE = /^The '(.+)' attribute is required\.?$/;

export function describeMiraklCardRefusal(
  reason: string,
  brand: string
): CreateOfferValidationError[] {
  const body = reason.trim().replace(ERROR_CODE_PREFIX, '').trim();
  const messages = splitMessages(body);
  if (messages.length === 0) {
    return [{ code: 'MIRAKL_CARD_REFUSED', message: reason.trim() }];
  }
  return messages.map((message) => {
    const attribute = REQUIRED_BY_LABEL.exec(message)?.[1] ?? REQUIRED_BY_CODE.exec(message)?.[1];
    return attribute
      ? {
          code: 'MIRAKL_CARD_ATTRIBUTE_REQUIRED',
          message: `${brand} needs "${attribute.trim()}" to create the product card.`,
        }
      : { code: 'MIRAKL_CARD_REFUSED', message };
  });
}

/** The quoted messages of a `[...]` list, or the body as one message. */
function splitMessages(body: string): string[] {
  if (body.startsWith('[') && body.endsWith(']')) {
    const quoted = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1].trim());
    return quoted.filter((message) => message !== '');
  }
  return body === '' ? [] : [body];
}
