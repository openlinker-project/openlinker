/**
 * Adapters Catalog Page
 *
 * `/adapters`: what each integration can do. One row per adapter, one column per
 * capability with a "?" that says what it does and what it works with. The rows
 * come from the adapters' own manifests; a phone gets the same as cards.
 *
 * @module pages/adapters
 */
import { Fragment, useEffect, useRef, type ReactElement } from 'react';
import { useAdaptersQuery } from '../../features/adapters/hooks/use-adapters-query';
import type { AdapterSummary } from '../../features/adapters/api/adapters.types';
import {
  Button,
  CheckIcon,
  EmptyState,
  ErrorState,
  IconWithOnHoverPopoverTooltip,
  LoadingState,
  PageLayout,
  useMediaQuery,
} from '@openlinker/ui';
import { bucketCount, captureDemoEvent } from '../../features/demo';
import { PlatformMark } from '../../features/firms/components/bits';
import { interpolate, useMessages, type Messages, type ResolvedCopy } from '../../shared/i18n';
import { describeApiError } from '../../shared/api/describe-api-error';
import { usePlatforms } from '../../shared/plugins';

type PageCopy = ResolvedCopy<Messages['adapters']>['adaptersCatalogPage'];

/** The columns, by group. A capability that is not here is listed as an extra one. */
const GROUPS = [
  { id: 'catalogue', capabilities: ['ProductMaster', 'InventoryMaster'] },
  { id: 'selling', capabilities: ['OfferManager', 'ProductPublisher', 'CategoryProvisioner'] },
  { id: 'orders', capabilities: ['OrderSource', 'OrderProcessorManager', 'FulfillmentExecutor'] },
  { id: 'delivery', capabilities: ['ShippingProviderManager'] },
  { id: 'documents', capabilities: ['Invoicing', 'Fiscalization'] },
] as const;
type Column = (typeof GROUPS)[number]['capabilities'][number];
const COLUMNS: readonly Column[] = GROUPS.flatMap((group): readonly Column[] => group.capabilities);

const can = (adapter: AdapterSummary, column: string): boolean =>
  adapter.supportedCapabilities.includes(column);
const extrasOf = (adapter: AdapterSummary): string[] =>
  adapter.supportedCapabilities.filter((c) => !(COLUMNS as readonly string[]).includes(c));

/** Shops first, then who sells, delivers and issues documents: the order of the columns. */
function byColumns(a: AdapterSummary, b: AdapterSummary): number {
  const column = COLUMNS.find((c) => can(a, c) !== can(b, c));
  return column ? Number(can(b, column)) - Number(can(a, column)) : 0;
}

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
        ) : phone ? (
          <Cards adapters={adapters} copy={copy} />
        ) : (
          <Matrix adapters={adapters} copy={copy} />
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
  return (
    <div className="ad-wrap" role="region" aria-label={copy.caption} tabIndex={0}>
      <table className="ad-table">
        <caption className="sr-only">{copy.caption}</caption>
        <thead>
          <tr className="ad-groups">
            <th scope="col" rowSpan={2} className="ad-name">
              {copy.columns.adapter}
            </th>
            {GROUPS.map((group) => (
              <th key={group.id} scope="colgroup" colSpan={group.capabilities.length}>
                {copy.groups[group.id]}
              </th>
            ))}
          </tr>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column} scope="col" className="ad-cap">
                <ColumnName column={column} copy={copy} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {adapters.map((adapter) => (
            <tr key={adapter.adapterKey}>
              <th scope="row" className="ad-name">
                <AdapterName adapter={adapter} copy={copy} />
              </th>
              {COLUMNS.map((column) => (
                <td key={column}>
                  {can(adapter, column) ? (
                    <span className="ad-yes" role="img" aria-label={copy.yes}>
                      <CheckIcon />
                    </span>
                  ) : (
                    <span className="ad-no" role="img" aria-label={copy.no} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cards({ adapters, copy }: CatalogProps): ReactElement {
  return (
    <ul className="ad-cards">
      {adapters.map((adapter) => (
        <li key={adapter.adapterKey}>
          <AdapterName adapter={adapter} copy={copy} />
          <ul>
            {COLUMNS.filter((column) => can(adapter, column)).map((column) => (
              <li key={column}>
                <ColumnName column={column} copy={copy} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

interface AdapterProps {
  adapter: AdapterSummary;
  copy: PageCopy;
}

function AdapterName({ adapter, copy }: AdapterProps): ReactElement {
  const platform = usePlatforms().find((p) => p.platformType === adapter.platformType);
  return (
    <span className="ad-who">
      <PlatformMark platformType={adapter.platformType} />
      <span>
        <strong>
          {platform?.setupCard?.title ??
            platform?.displayName ??
            adapter.displayName ??
            adapter.adapterKey}
        </strong>
        <small className="mono-text">{adapter.adapterKey}</small>
        <span className="ad-foot">
          {adapter.version && <small className="mono-text">{adapter.version}</small>}
          <Extras adapter={adapter} copy={copy} />
        </span>
      </span>
    </span>
  );
}

/** The capability in words, and a "?" that explains it. */
function ColumnName({ column, copy }: { column: Column; copy: PageCopy }): ReactElement {
  const label = useMessages('connections').capabilityLabel[column];
  const { what, worksWith } = copy.capabilities[column];
  return (
    <span className="ad-label">
      <span>{label}</span>
      <IconWithOnHoverPopoverTooltip
        icon={
          <span className="ad-q" aria-hidden="true">
            ?
          </span>
        }
        label={interpolate(copy.explain, { capability: label })}
        title={label}
        tone="info"
        width={300}
        align="center"
      >
        <div className="ad-help">
          <p>{what}</p>
          <p>{worksWith}</p>
          <code className="mono-text">{column}</code>
        </div>
      </IconWithOnHoverPopoverTooltip>
    </span>
  );
}

function Extras({ adapter, copy }: AdapterProps): ReactElement | null {
  const extras = extrasOf(adapter);
  // A plugin may bring a capability this build has no words for; its own name is shown then.
  const names: Record<string, string | undefined> = copy.extras;
  if (extras.length === 0) return null;
  const label = interpolate(copy.moreOf, { name: adapter.displayName ?? adapter.adapterKey });
  return (
    <IconWithOnHoverPopoverTooltip
      className="ad-tip"
      icon={<span className="ad-more">{interpolate(copy.extraCount, { n: extras.length })}</span>}
      label={label}
      title={label}
      width={320}
      align="start"
    >
      <dl className="ad-help ad-extras">
        {extras.map((extra) => (
          <Fragment key={extra}>
            <dt>{names[extra] ?? extra}</dt>
            {names[extra] && <dd className="mono-text">{extra}</dd>}
          </Fragment>
        ))}
      </dl>
    </IconWithOnHoverPopoverTooltip>
  );
}
