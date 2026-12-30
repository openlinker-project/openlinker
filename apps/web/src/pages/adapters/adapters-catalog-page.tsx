/**
 * Adapters Catalog Page
 *
 * `/adapters`: what each integration can do. Who sells is compared in a table;
 * what only a few do (shipping, documents, packing) is a line with a sentence
 * and their names. A name opens the rest it can do. Everything comes from the adapters'
 * own manifests. A phone has no table: every capability is a sentence and names.
 *
 * @module pages/adapters
 */
import { useEffect, useRef, type ReactElement } from 'react';
import { useAdaptersQuery } from '../../features/adapters/hooks/use-adapters-query';
import type { AdapterSummary } from '../../features/adapters/api/adapters.types';
import {
  Button,
  CheckIcon,
  EmptyState,
  ErrorState,
  LoadingState,
  PageLayout,
  PopoverOnHover,
  useMediaQuery,
} from '@openlinker/ui';
import { bucketCount, captureDemoEvent } from '../../features/demo';
import { PlatformMark } from '../../features/sales-spaces/components/bits';
import { interpolate, useMessages, type Messages, type ResolvedCopy } from '../../shared/i18n';
import { describeApiError } from '../../shared/api/describe-api-error';
import { usePlatforms } from '../../shared/plugins';

type PageCopy = ResolvedCopy<Messages['adapters']>['adaptersCatalogPage'];

/** Compared in a table: many integrations do them, in many mixes. */
const GROUPS = [
  { id: 'catalogue', capabilities: ['ProductMaster', 'InventoryMaster'] },
  { id: 'selling', capabilities: ['OfferManager', 'ProductPublisher', 'CategoryProvisioner'] },
  { id: 'orders', capabilities: ['OrderSource', 'OrderProcessorManager'] },
] as const;
/** Few do them, so a sentence and a list of names say more than a column. */
const SERVICES = [
  'ShippingProviderManager',
  'Invoicing',
  'Fiscalization',
  'FulfillmentExecutor',
] as const;
type Column = (typeof GROUPS)[number]['capabilities'][number];
type Capability = Column | (typeof SERVICES)[number];
const COLUMNS: readonly Column[] = GROUPS.flatMap((group): readonly Column[] => group.capabilities);
const KNOWN: readonly Capability[] = [...COLUMNS, ...SERVICES];

const can = (adapter: AdapterSummary, capability: Capability): boolean =>
  adapter.supportedCapabilities.includes(capability);
const extrasOf = (adapter: AdapterSummary): string[] =>
  adapter.supportedCapabilities.filter((c) => !(KNOWN as readonly string[]).includes(c));

/** Shops first, then who can do more. */
function byColumns(a: AdapterSummary, b: AdapterSummary): number {
  const column = (['ProductPublisher', ...COLUMNS] as const).find((c) => can(a, c) !== can(b, c));
  return column ? Number(can(b, column)) - Number(can(a, column)) : 0;
}

/** The first column of a group carries the line between the groups. */
const startOf = (column: Column): string | undefined =>
  GROUPS.some((group) => group.capabilities[0] === column) ? 'ad-start' : undefined;

export function AdaptersCatalogPage(): ReactElement {
  const query = useAdaptersQuery();
  const copy = useMessages('adapters').adaptersCatalogPage;
  const common = useMessages('ui').common;
  const phone = useMediaQuery('(max-width: 767px)');

  // Fire once per successful load, not on every refetch — demo-mode
  // analytics only (#1789), no-op elsewhere.
  const hasFiredViewedRef = useRef(false);
  useEffect(() => {
    if (query.data && !hasFiredViewedRef.current) {
      hasFiredViewedRef.current = true;
      captureDemoEvent('demo_adapters_catalog_viewed', {
        adapterCountBucket: bucketCount(query.data.length),
      });
    }
  }, [query.data]);

  const adapters = [...(query.data ?? [])].sort(byColumns);
  return (
    <div className="c-page">
      <PageLayout title={copy.title} description={copy.description}>
        {query.isLoading ? (
          <LoadingState title={copy.loading.title} message={copy.loading.message} />
        ) : query.error ? (
          <ErrorState
            title={copy.error.title}
            message={describeApiError(query.error, 'adapters')}
            action={<Button onClick={() => void query.refetch()}>{common.retry}</Button>}
          />
        ) : adapters.length === 0 ? (
          // No action: adapters are system-registered at build time; operators cannot add them from the UI.
          <EmptyState title={copy.empty.title} message={copy.empty.message} />
        ) : (
          <>
            {!phone && <Matrix adapters={adapters} copy={copy} />}
            <section className="ad-panel">
              {!phone && <h3>{copy.sections.services}</h3>}
              {(phone ? KNOWN : SERVICES).map((capability) => (
                <WhoCan key={capability} capability={capability} adapters={adapters} copy={copy} />
              ))}
            </section>
          </>
        )}
      </PageLayout>
    </div>
  );
}

interface CatalogProps {
  adapters: readonly AdapterSummary[];
  copy: PageCopy;
}

function Matrix({ adapters, copy }: CatalogProps): ReactElement {
  // Whoever only serves stands below; an integration that does none of it is still named here.
  const rows = adapters.filter(
    (adapter) => COLUMNS.some((c) => can(adapter, c)) || !SERVICES.some((c) => can(adapter, c))
  );
  return (
    <section className="ad-panel">
      <h3>{copy.sections.trade}</h3>
      <div className="ad-wrap" role="region" aria-label={copy.caption} tabIndex={0}>
        <table className="ad-table">
          <caption className="sr-only">{copy.caption}</caption>
          <thead>
            <tr>
              <td rowSpan={2} className="ad-name" />
              {GROUPS.map((group) => (
                <th key={group.id} scope="colgroup" colSpan={group.capabilities.length}>
                  {copy.groups[group.id]}
                </th>
              ))}
            </tr>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" className={startOf(column)}>
                  <ColumnName column={column} copy={copy} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((adapter) => (
              <tr key={adapter.adapterKey}>
                <th scope="row" className="ad-name">
                  <AdapterName adapter={adapter} copy={copy} />
                </th>
                {COLUMNS.map((column) => (
                  <td key={column} className={startOf(column)}>
                    {can(adapter, column) && <CheckIcon />}
                    <span className="sr-only">{can(adapter, column) ? copy.yes : copy.no}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One capability in words, and everybody who has it. */
function WhoCan({
  capability,
  adapters,
  copy,
}: CatalogProps & { capability: Capability }): ReactElement | null {
  const label = useMessages('connections').capabilityLabel[capability];
  const { what, worksWith } = copy.capabilities[capability];
  const members = adapters.filter((adapter) => can(adapter, capability));
  if (members.length === 0) return null;
  return (
    <div className="ad-service">
      <div>
        <h4>{label}</h4>
        <p>
          {what} {worksWith}
        </p>
      </div>
      <ul>
        {members.map((adapter) => (
          <li key={adapter.adapterKey}>
            <AdapterName adapter={adapter} copy={copy} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The name opens what the page has no other place for: the rest it can do, its code and version. */
function AdapterName({ adapter, copy }: { adapter: AdapterSummary; copy: PageCopy }): ReactElement {
  const platform = usePlatforms().find((p) => p.platformType === adapter.platformType);
  const name =
    platform?.setupCard?.title ??
    platform?.displayName ??
    adapter.displayName ??
    adapter.adapterKey;
  // A plugin may bring a capability this build has no words for; its own name is shown then.
  const words: Record<string, string | undefined> = copy.extras;
  const extras = extrasOf(adapter);
  return (
    <PopoverOnHover
      title={name}
      ariaLabel={interpolate(copy.moreOf, { name })}
      width={320}
      align="start"
      trigger={(props) => (
        <button type="button" className="button--bare ad-who" {...props}>
          <PlatformMark platformType={adapter.platformType} />
          <span>{name}</span>
        </button>
      )}
    >
      <div className="ad-help">
        {extras.length > 0 && (
          <>
            <p>{copy.also}</p>
            <ul>
              {extras.map((extra) => (
                <li key={extra}>{words[extra] ?? extra}</li>
              ))}
            </ul>
          </>
        )}
        <p className="ad-code">
          {adapter.adapterKey}
          {adapter.version && `, ${interpolate(copy.version, { version: adapter.version })}`}
        </p>
      </div>
    </PopoverOnHover>
  );
}

function ColumnName({ column, copy }: { column: Column; copy: PageCopy }): ReactElement {
  const label = useMessages('connections').capabilityLabel[column];
  const { what, worksWith } = copy.capabilities[column];
  return (
    <PopoverOnHover
      title={label}
      ariaLabel={interpolate(copy.explain, { capability: label })}
      width={300}
      align="center"
      trigger={(props) => (
        <button type="button" className="button--bare ad-term" {...props}>
          <span>{label}</span>
        </button>
      )}
    >
      <div className="ad-help">
        <p>{what}</p>
        <p>{worksWith}</p>
        <p className="ad-code">{column}</p>
      </div>
    </PopoverOnHover>
  );
}
