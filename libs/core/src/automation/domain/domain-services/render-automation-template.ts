/**
 * Automation Merge-Field Renderer (#2361, Wave-2 spec §5.3b)
 *
 * The closed list of merge fields an operator may drop into A4's subject
 * and body, and A5/A6's note. Pure — no I/O, no clock, no injected dependency.
 *
 * **Closed, because an open templating surface is a scripting language**, which
 * §6 refuses. Adding a tenth field is an edit here plus the composer's own list,
 * not a new expression syntax.
 *
 * **An unrecognised `{...}` renders VERBATIM, never blanked** (§5.3b). Blanking
 * silently produces an email that reads as broken; a visible `{ordr.reference}`
 * is a typo the operator can see and fix.
 *
 * **Single-brace `{order.reference}`, deliberately NOT `renderTemplate`'s
 * `{{token}}`** (`@openlinker/core/ai`). The two look interchangeable — both
 * leave unknown tokens alone — and are not: this syntax is what §5.3b specifies
 * and what the composer's help text shows an operator. Consolidating them would
 * silently change what every saved template renders, and would add an
 * `automation -> ai` sibling edge for a twelve-line function.
 *
 * @module libs/core/src/automation/domain/domain-services
 * @see docs/specs/product-spec-oms-wave2-operator-experience.md §5.3b
 */

/**
 * The values the fields render from. Every one is optional: the caller
 * assembles what it can, and an absent value renders the spec's stated fallback
 * rather than an empty string — *"not yet"* reads as a fact, `""` reads as a bug.
 */
export interface AutomationTemplateContext {
  readonly orderReference?: string;
  readonly orderTotal?: string;
  readonly orderPlacedAt?: string;
  readonly orderDispatchBy?: string;
  readonly buyerName?: string;
  readonly shipmentTracking?: string;
  readonly holdReason?: string;
  readonly ruleName?: string;
}

/**
 * The merge fields this build can actually RESOLVE, in §5.3b's own order.
 * Exported so the composer offers exactly this list rather than restating it.
 *
 * **Deliberately eight, not the spec's nine.** One of §5.3b's fields still has
 * no resolvable source, and offering a field that can never render anything but
 * its fallback is a promise the composer makes and the backend cannot keep — the
 * same "declare only what the destination DECLARES" rule the bulk-wizard blocker
 * seam states for its own mirrors:
 *
 * - **`{order.source}`** — §5.3b defines it as *the channel name* ("Allegro").
 *   Automation holds only a `sourceConnectionId`, and rendering that UUID would
 *   put an unreadable identifier in a buyer-facing email — worse than omitting
 *   the field, because it looks like a value rather than a gap. Needs a
 *   connection-name read.
 *
 * `{buyer.name}` and `{shipment.tracking}` resolve since #3553. The first reads
 * the order's own `buyerName` getter, which is `undefined` under
 * `OL_STORE_PII=false` (the snapshot's addresses are redacted), so it renders
 * its fallback and never a placeholder or a hash. The second reads the order's
 * newest outbound shipment that carries a tracking number, resolved through the
 * delegate seam so `automation` takes no `shipping` sibling edge.
 *
 * An operator who types `{order.source}` still sees it rendered VERBATIM by the
 * rule below, which is the honest outcome: a visible token reads as "this is not
 * supported", where the fallback text `unknown` would read as a fact.
 */
export const AUTOMATION_MERGE_FIELDS = [
  'order.reference',
  'order.total',
  'order.placedAt',
  'order.dispatchBy',
  'buyer.name',
  'shipment.tracking',
  'hold.reason',
  'rule.name',
] as const;

export type AutomationMergeField = (typeof AUTOMATION_MERGE_FIELDS)[number];

/** Per-field fallback copy, verbatim from §5.3b where the spec states one. */
const FALLBACKS: Record<AutomationMergeField, string> = {
  'order.reference': 'unknown',
  'order.total': 'unknown',
  'order.placedAt': 'unknown',
  'order.dispatchBy': 'no deadline',
  'buyer.name': 'customer',
  'shipment.tracking': 'not yet',
  'hold.reason': 'no hold',
  'rule.name': 'unknown',
};

/** Per-call replacements for {@link FALLBACKS}. */
export type AutomationFallbackOverrides = Readonly<Partial<Record<AutomationMergeField, string>>>;

/**
 * The fallbacks a BUYER email renders with (#3554 / #3555), departing from
 * §5.3b for `shipment.tracking` only.
 *
 * A buyer email is sent once, and the shipped email waits for the number, so it
 * falls back only when the carrier never issued one - exactly when "not yet" is
 * false and promises a number the buyer is never sent. "not available" states
 * what is true at send time.
 *
 * Scoped to the buyer-email path on purpose: an operator rule on, say,
 * `order.received` renders the field BEFORE any parcel exists, where "not yet"
 * is the true statement, so the spec's fallback stays the default.
 */
export const BUYER_EMAIL_FALLBACK_OVERRIDES: AutomationFallbackOverrides = {
  'shipment.tracking': 'not available',
};

function valueOf(
  field: AutomationMergeField,
  context: AutomationTemplateContext,
): string | undefined {
  switch (field) {
    case 'order.reference':
      return context.orderReference;
    case 'order.total':
      return context.orderTotal;
    case 'order.placedAt':
      return context.orderPlacedAt;
    case 'order.dispatchBy':
      return context.orderDispatchBy;
    case 'buyer.name':
      return context.buyerName;
    case 'shipment.tracking':
      return context.shipmentTracking;
    case 'hold.reason':
      return context.holdReason;
    case 'rule.name':
      return context.ruleName;
  }
}

function isMergeField(token: string): token is AutomationMergeField {
  return (AUTOMATION_MERGE_FIELDS as readonly string[]).includes(token);
}

/**
 * Render a date merge field as a plain calendar day in UTC.
 *
 * **Not `toISOString()`**, which put `2026-08-27T10:00:00.000Z` in front of a
 * buyer — a machine timestamp reads as a defect in an email. And deliberately
 * **not** "in the operator's locale" either, which is what the composer's chip
 * used to promise: this runs in a worker with no operator and no locale, so
 * honouring that copy is impossible and the copy is what changed. A calendar day
 * is the largest true statement available here.
 *
 * Lives beside the field list rather than at the call site so the value and the
 * promise cannot drift — the same reason `FALLBACKS` is here.
 */
export function formatMergeDate(value: Date | null | undefined): string | undefined {
  if (value === null || value === undefined || Number.isNaN(value.getTime())) return undefined;
  return value.toISOString().slice(0, 10);
}

/**
 * Render the gross total with its currency, at that currency's own precision.
 *
 * `${totalGross} ${currency}` emitted the raw float — `123.5 PLN` rather than
 * `123.50 PLN` — which reads as a truncated number to the person being asked to
 * pay it. `Intl` is used for the minor-unit count only; a currency OL does not
 * recognise falls back to the bare pairing rather than throwing, since a
 * slightly plain total is a far better outcome than a failed step.
 */
export function formatMergeAmount(
  totalGross: number | undefined,
  currency: string | undefined,
): string | undefined {
  if (totalGross === undefined) return undefined;
  if (currency === undefined) return String(totalGross);
  try {
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'decimal',
      minimumFractionDigits: new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
      }).resolvedOptions().minimumFractionDigits,
      useGrouping: false,
    }).format(totalGross);
    return `${formatted} ${currency}`;
  } catch {
    return `${totalGross} ${currency}`;
  }
}

/**
 * One `{...}` token. Shared by the renderer and {@link templateUsesMergeField}
 * so "would this field be rendered" and "is this field used" cannot disagree.
 * The pattern deliberately matches only `{` + non-brace run + `}` so a stray
 * unclosed brace is left alone rather than swallowing the rest of the body.
 */
const TOKEN_PATTERN = /\{([^{}]*)\}/g;

/**
 * Does the template reference this merge field? Lets a caller skip a read whose
 * only purpose is a field the operator never typed (#3553 review: the tracking
 * lookup ran for every email, on a deadline sweep once per fired rule).
 */
export function templateUsesMergeField(template: string, field: AutomationMergeField): boolean {
  for (const match of template.matchAll(TOKEN_PATTERN)) {
    if (match[1].trim() === field) return true;
  }
  return false;
}

/** Substitute the nine known fields; leave every other `{...}` exactly as typed. */
export function renderAutomationTemplate(
  template: string,
  context: AutomationTemplateContext,
  fallbacks: AutomationFallbackOverrides = {},
  // An HTML body escapes each substituted value (#4472), so a buyer name cannot inject markup.
  encode: (value: string) => string = (value) => value,
): string {
  return template.replace(TOKEN_PATTERN, (whole, rawToken: string) => {
    const token = rawToken.trim();
    if (!isMergeField(token)) {
      return whole;
    }
    const value = valueOf(token, context);
    return encode(value !== undefined && value !== '' ? value : (fallbacks[token] ?? FALLBACKS[token]));
  });
}
