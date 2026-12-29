/**
 * Primitives section (#775)
 *
 * Kitchen-sink gallery of every primitive in `shared/ui/`. For each
 * component the page renders the tone × size × state matrix that
 * matters, so a developer can copy the live example into a feature
 * without spelunking the source.
 *
 * @module pages/dev-ui/sections
 */
import type { ReactElement, ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import {
  AccessDeniedState,
  Alert,
  BackLink,
  Button,
  DetailSection,
  EmptyState,
  EntityLabel,
  ErrorState,
  FormField,
  Input,
  KpiCard,
  KpiGrid,
  KeyValueList,
  LoadingState,
  MetricCard,
  RawPayloadPanel,
  Select,
  DocumentHeadline,
  DocumentKindGlyph,
  DocumentLifecycle,
  StatusBadge,
  Textarea,
  useFormFieldControl,
} from '../../../shared/ui';
import { FilterPrimitivesDemo } from './filter-primitives-demo';
import { SwitchPrimitivesDemo } from './switch-primitives-demo';

interface GroupProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}

/**
 * A control plus an inline action on one row (#2435). `FormField` cannot clone onto a
 * row of two elements, so the Input takes its id and aria-* from `useFormFieldControl()`
 * — which must be called from a child of the field, hence a component of its own.
 */
function ComposedControlRow(): ReactElement {
  const control = useFormFieldControl();
  return (
    <div className="ds-row">
      <Input defaultValue="5" {...control} />
      <Button tone="ghost">Remove</Button>
    </div>
  );
}

function Group({ title, description, children }: GroupProps): ReactElement {
  return (
    <section className="ds-section">
      <h3 className="ds-section__title">{title}</h3>
      {description ? <p className="ds-section__sub">{description}</p> : null}
      <div className="ds-surface ds-stack">{children}</div>
    </section>
  );
}

const SPARKLINE_TREND: readonly number[] = [4, 6, 5, 8, 7, 9, 10, 12, 11, 14, 13, 16, 15, 18];

export function PrimitivesSection(): ReactElement {
  const copy = useMessages('dev-ui').primitivesSection;
  return (
    <div className="ds-stack" style={{ gap: 'var(--space-6)' }}>
      <Group
        title="Button"
        description="Four tones (primary / secondary / ghost / danger), four sizes (xs / sm / md / lg). Default tone is primary."
      >
        <div className="ds-row">
          <Button tone="primary">Save changes</Button>
          <Button tone="secondary">Cancel</Button>
          <Button tone="ghost">View history</Button>
          <Button tone="danger">Delete connection</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="ds-row">
          <Button tone="primary" className="button--xs">
            Approve
          </Button>
          <Button tone="primary" className="button--sm">
            Approve
          </Button>
          <Button tone="primary" className="button--md">
            Approve
          </Button>
          <Button tone="primary" className="button--lg">
            Approve
          </Button>
        </div>
        <div className="ds-row">
          <Button tone="secondary">
            <span aria-hidden="true">＋</span> Add connection
          </Button>
          <Button tone="ghost">
            <span aria-hidden="true">⟳</span> Sync now
          </Button>
        </div>
      </Group>

      <Group
        title="Filters"
        description="FilterToggleButton · FilterPanel + FilterGroup + FilterField · FilterCheck · ActiveFilterChips · QuickFilters · FilterSheet + FilterSection · BareIconButton (#3507). Every control writes immediately — there is no Apply button."
      >
        <FilterPrimitivesDemo />
      </Group>

      <Group
        title="Form controls"
        description="Input, Select, Textarea — 32 px height (controls), shared focus ring, invalid state mirrors danger tone."
      >
        <div className="ds-grid ds-grid--2">
          <FormField
            label="Connection name"
            name="ds-connection-name"
            description="Operator-facing label."
          >
            <Input defaultValue="Main Allegro store" />
          </FormField>
          <FormField label="Adapter" name="ds-adapter">
            <Select defaultValue="allegro.publicapi.v1">
              <option value="allegro.publicapi.v1">allegro.publicapi.v1</option>
              <option value="prestashop.webservice.v1">prestashop.webservice.v1</option>
              <option value="shopify.admin.v2">shopify.admin.v2</option>
            </Select>
          </FormField>
          <FormField label="Buyer email" name="ds-buyer-email" error="Enter a valid email address.">
            <Input defaultValue="not-an-email" invalid />
          </FormField>
          <div>
            {/* Standalone: no FormField, so `aria-invalid` is NOT injected and the
                error border must come from `invalid` alone (#2415). */}
            <label htmlFor="ds-standalone-invalid">Standalone invalid input</label>
            <Input id="ds-standalone-invalid" defaultValue="not-an-email" invalid />
          </div>
          <FormField label="Webhook endpoint" name="ds-webhook" description="Read-only.">
            <Input defaultValue="https://api.openlinker.com/webhooks/allegro/c_4f8a" disabled />
          </FormField>
          <FormField label="Notes" name="ds-notes">
            <Textarea placeholder="Operational notes for the team…" rows={3} />
          </FormField>
          {/* #2435 — a composed row: the control takes the wiring from the hook. */}
          <FormField
            label="Reserve"
            name="ds-reserve"
            description="A control plus an inline action. The Input takes its id and aria-* from useFormFieldControl()."
          >
            {/* A fragment, so nothing is cloned: the hook inside the row does the wiring. */}
            <>
              <ComposedControlRow />
            </>
          </FormField>
        </div>
      </Group>

      <Group
        title="StatusBadge"
        description="Mono + caps treatment so status reads as a label. Dot is the secondary signal (colour is never the only signal). `pulse` animates the dot for live states; `solid` is the high-emphasis variant."
      >
        <div className="ds-row">
          <StatusBadge withDot>Idle</StatusBadge>
          <StatusBadge tone="info" pulse>
            Syncing
          </StatusBadge>
          <StatusBadge tone="success" withDot>
            Live
          </StatusBadge>
          <StatusBadge tone="warning" withDot>
            Stale 14m
          </StatusBadge>
          <StatusBadge tone="error" withDot>
            Failed
          </StatusBadge>
          <StatusBadge tone="review" withDot>
            Needs review
          </StatusBadge>
          <StatusBadge solid>Draft</StatusBadge>
        </div>
      </Group>

      <Group
        title="DocumentKindGlyph and DocumentHeadline"
        description="The kind is a silhouette, not a word: a folded page for an invoice, a till slip for a receipt, a struck circle where routing named neither. The glyph inherits ink and carries no tone, because kind is an entity axis and not health. On the headline colour marks exceptions only, and never alone: a finished document gets a tick, an in-flight one a live dot."
      >
        <div className="ds-row">
          <DocumentKindGlyph kind="invoice" />
          <DocumentKindGlyph kind="fiscal-receipt" />
          <DocumentKindGlyph kind={null} />
        </div>
        <div className="ds-stack">
          <DocumentHeadline
            kind="invoice"
            state="Issued"
            tone="done"
            identity="FA/2026/08/0144 · KSeF Demo"
          />
          <DocumentHeadline
            kind="fiscal-receipt"
            state="Registering"
            tone="progress"
            identity="e-paragony Sandbox"
          />
          <DocumentHeadline kind="fiscal-receipt" state="Unconfirmed" tone="warning" />
          <DocumentHeadline kind="invoice" state="KSeF rejected" tone="error" />
          <DocumentHeadline kind="fiscal-receipt" state="Not registered" tone="idle" />
          <DocumentHeadline kind={null} state="No routing" tone="error" />
        </div>
      </Group>

      <Group
        title="DocumentLifecycle"
        description="An invoice has two persisted axes, the document and the authority answer, so the trail walks them. One step per stage the system stores, with the time it stores for it and an explicit marker where it stores none. A fiscal receipt has no authority axis and gets no trail at all, which the component enforces rather than trusting each caller. State is carried by the marker's shape and an announced word, not by tint alone."
      >
        <DocumentLifecycle
          kind="invoice"
          label="Invoice lifecycle, issued and awaiting the authority"
          steps={[
            { id: 'issued', label: 'Issued', state: 'done', at: '2026-08-26T09:12:00.000Z' },
            {
              id: 'sent',
              label: 'Sent to the authority',
              state: 'done',
              at: '2026-08-26T09:12:00.000Z',
            },
            { id: 'answer', label: 'Authority answer', state: 'active', at: null },
          ]}
        />
        <DocumentLifecycle
          kind="invoice"
          label="Invoice lifecycle, refused by the authority"
          steps={[
            { id: 'issued', label: 'Issued', state: 'done', at: '2026-08-25T16:04:00.000Z' },
            {
              id: 'sent',
              label: 'Sent to the authority',
              state: 'done',
              at: '2026-08-25T16:04:00.000Z',
            },
            { id: 'answer', label: 'Refused', state: 'error', at: '2026-08-25T16:07:00.000Z' },
          ]}
        />
      </Group>

      <Group
        title="Alert"
        description="Left-rule accent indicates tone; the body holds the description. Use for inline operator notices, not for transient toasts."
      >
        <Alert tone="success" title="Connection verified">
          Reached <span className="mono">allegro.publicapi.v1</span> in 312 ms.
        </Alert>
        <Alert tone="warning" title="Token expires in 6 days">
          Refresh credentials before <span className="mono">2026-05-23</span> to avoid sync
          failures.
        </Alert>
        <Alert tone="error" title="Offer rejected by Allegro">
          Category 257 requires brand parameter.{' '}
          <a href="#alert-detail">View 3 affected offers →</a>
        </Alert>
        <Alert tone="info" title="Webhook signature rotated">
          All inbound webhooks will use the new HMAC key starting next sync.
        </Alert>
      </Group>

      <Group
        title="Feedback states"
        description="Empty / Loading / Error — the canonical trio every data view must render."
      >
        <div className="ds-grid ds-grid--3">
          <EmptyState
            title="No connections yet"
            message="Connect a marketplace or shop to start syncing orders."
            action={
              <Button tone="primary" className="button--sm">
                Add connection
              </Button>
            }
          />
          <LoadingState
            title="Resolving 1,284 mappings"
            message="Building the offer↔product link table. This usually takes 30–60 seconds."
          />
          <ErrorState
            title="We couldn't reach Allegro"
            message="HTTP 503 from api.allegro.pl. Retry usually clears this."
            action={
              <Button tone="secondary" className="button--sm">
                Retry
              </Button>
            }
          />
          <AccessDeniedState
            title="Fulfilment tasks are for supervisors"
            message="A 403 is a role fact: no Retry, role=status. QueryErrorState picks this for a 403."
          />
        </div>
      </Group>

      <Group
        title="DetailSection"
        description="One card on a detail page: --border-default, --radius-surface, --shadow-xs, 20 × 24 px inset, 12 px / 700 muted title. Tones: hero (22 × 24) and actions (18 × 24). No outer margin — the stack's gap spaces cards."
      >
        <div className="ds-stack" style={{ gap: '1.375rem' }}>
          <DetailSection tone="hero">
            <p className="text-muted">ol_fwork_b204 · OpenLinker OMS</p>
            <p style={{ margin: 0, fontSize: '1.375rem', fontWeight: 700 }}>Open · Accepted</p>
          </DetailSection>
          <DetailSection title="Why it's stuck">
            <Alert tone="warning" density="compact" title="Stock shortfall">
              0 of 1 available at this location
            </Alert>
          </DetailSection>
          <DetailSection tone="actions" aria-label="What you can do">
            <Button tone="secondary">Put on hold</Button>
          </DetailSection>
        </div>
      </Group>

      <Group
        title="KPI & metric cards"
        description="Numbers come first; everything else recedes. Subtle accent rule across the top edge (added by `.kpi-card`)."
      >
        <div className="ds-grid ds-grid--4">
          <KpiCard
            label="Orders · 7d"
            value="2,847"
            tone="success"
            sparkline={SPARKLINE_TREND}
            sparklineAriaLabel="Orders trend over 14 days"
            description="▲ 12.4% vs previous 7d"
          />
          <KpiCard
            label="Revenue · MTD"
            value="€184,902"
            tone="success"
            description="▲ 8.1% vs April"
          />
          <KpiCard
            label="Sync failures · 24h"
            value="14"
            tone="error"
            description="▲ 3 since 02:00"
          />
          <KpiCard
            label="Active offers"
            value="8,412"
            tone="neutral"
            description="Allegro 4,902 · PrestaShop 3,510"
          />
        </div>
        <KpiGrid aria-label="Compact KPI grid">
          <KpiCard density="compact" label="Unassigned right now" value="3" />
          <KpiCard density="compact" label="Packers at their benches" value="3" />
          <KpiCard density="compact" label="Oldest unassigned" value="52m" />
        </KpiGrid>
        <div className="ds-grid ds-grid--4">
          <MetricCard label="Open orders" value="142" />
          <MetricCard label="Avg ingest lag" value="42 s" />
          <MetricCard label="Webhook QPS" value="3.8" />
          <MetricCard label="Channels live" value="4 / 6" tone="info" />
        </div>
      </Group>

      <Group
        title="EntityLabel"
        description="Canonical identity row — human name + internal id with copy-to-clipboard."
      >
        <div className="ds-row">
          <EntityLabel id="ol_order_a4f3b9c" name="ALG-2026-05-17-882414" to="#" />
          <EntityLabel id="ol_order_b18e4d1" name="PS-104822" to="#" />
          <EntityLabel id="ol_order_c0271fa" name="AM-202-9920381" to="#" />
        </div>
      </Group>

      <Group
        title="KeyValueList & RawPayloadPanel"
        description="Detail-view pair: human-readable summary on the left, raw bytes on the right."
      >
        <div className="ds-grid ds-grid--2">
          <KeyValueList
            items={[
              { id: 'internal', label: 'Internal id', mono: true, value: 'ol_order_a4f3b9c' },
              { id: 'external', label: 'External id', mono: true, value: 'ALG-2026-05-17-882414' },
              {
                id: 'channel',
                label: 'Channel',
                value: (
                  <span className="channel-pill" data-channel="allegro">
                    Allegro · Main
                  </span>
                ),
              },
              { id: 'total', label: 'Total', mono: true, value: '€84.20' },
              {
                id: 'status',
                label: 'Status',
                value: (
                  <StatusBadge tone="success" withDot>
                    Paid
                  </StatusBadge>
                ),
              },
              { id: 'created', label: 'Created', mono: true, value: '2026-05-17 14:22 UTC+02' },
            ]}
          />
          <RawPayloadPanel
            defaultOpen
            payload={{
              externalOrderId: 'ALG-2026-05-17-882414',
              status: 'PAID',
              total: { amount: 84.2, currency: 'EUR' },
              lineItems: [
                { sku: 'SKU-9182', qty: 2, price: 29.95 },
                { sku: 'SKU-3310', qty: 1, price: 24.3 },
              ],
              shipping: { method: 'INPOST_LOCKER' },
            }}
          />
        </div>
      </Group>

      <Group
        title="Checkbox & Radio"
        description="Native HTML controls styled via `accent-color` so they pick up the brand orange without rebuilding the indicator."
      >
        <div className="ds-row" style={{ gap: 'var(--space-5)' }}>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
            <input type="checkbox" defaultChecked />
            <span style={{ fontSize: '0.8125rem' }}>Sync inventory automatically</span>
          </label>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
            <input type="checkbox" />
            <span style={{ fontSize: '0.8125rem' }}>Enable webhook signatures</span>
          </label>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'not-allowed' }}>
            <input type="checkbox" disabled />
            <span style={{ fontSize: '0.8125rem', color: 'var(--text-disabled)' }}>
              Locked option
            </span>
          </label>
        </div>
        <div className="ds-row" style={{ gap: 'var(--space-5)' }}>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
            <input type="radio" name="ds-radio" defaultChecked />
            <span style={{ fontSize: '0.8125rem' }}>Hourly</span>
          </label>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
            <input type="radio" name="ds-radio" />
            <span style={{ fontSize: '0.8125rem' }}>Daily</span>
          </label>
          <label className="ds-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
            <input type="radio" name="ds-radio" />
            <span style={{ fontSize: '0.8125rem' }}>Manual only</span>
          </label>
        </div>
      </Group>

      <Group
        title="Switch primitives"
        description={
          <>
            The building blocks of the theme and language switches (#4029): <code>PeekButton</code>,{' '}
            <code>MotionPopover</code> (with <code>useAnchoredPopover</code>
            ), <code>OptionList</code> and <code>SegmentedSwitch</code>.
          </>
        }
      >
        <SwitchPrimitivesDemo />
      </Group>

      <Group title="BackLink">
        <BackLink to="#" label="Back to orders" />
      </Group>

      <Group
        title="AccessGate"
        description={
          <>
            Content gate keyed on a <code>Permission</code>. Renders <code>children</code> when the
            session holds it, <code>fallback</code> (nothing by default) when it does not, and
            neither while the session is still hydrating. Both branches below are{' '}
            <strong>static illustrations</strong> — a real <code>&lt;AccessGate&gt;</code> rendered
            here would always take the <code>children</code> branch, because <code>/dev/ui</code> is
            an admin-only route.{' '}
            <strong>
              For a write affordance reach for <code>useWriteAccess</code> +{' '}
              <code>ReadOnlyLock</code> instead
            </strong>{' '}
            — demo mode shows those disabled rather than hiding them, which is the opposite policy.
          </>
        }
      >
        <div className="ds-stack" style={{ gap: 'var(--space-3)' }}>
          <p className="ds-section__sub">
            Permission held — <code>{'<AccessGate require="connections:write">'}</code>
          </p>
          <Alert tone="info">
            MCP tools follow these capabilities — an already-connected agent must reconnect to see a
            change.
          </Alert>
          <p className="ds-section__sub">
            Permission missing, with a <code>fallback</code>
          </p>
          <ErrorState
            title="Admin role required"
            message={copy.adminRequiredMessage}
          />
          <p className="ds-section__sub">
            Permission missing, no <code>fallback</code> — renders nothing
          </p>
        </div>
      </Group>
    </div>
  );
}
