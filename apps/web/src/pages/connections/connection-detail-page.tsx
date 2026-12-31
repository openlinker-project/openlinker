import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useConnectionQuery } from '../../features/connections/hooks/use-connection-query';
import { hasPricingSyncPage } from '../../features/connections/lib/pricing-destination';
import { useProductMasterConnections } from '../../features/connections/hooks/use-product-master-connections';
import { ConnectionActionsPanel } from '../../features/connections/components/ConnectionActionsPanel';
import { ConnectionPlatformMark } from '../../features/connections/components/connection-platform-mark';
import { EnableConnectionButton } from '../../features/connections/components/EnableConnectionButton';
import { RestoreConnectionButton } from '../../features/connections/components/restore-connection-button';
import { ConnectionCapabilitiesPanel } from '../../features/connections/components/ConnectionCapabilitiesPanel';
import { useOmsRoutingState } from '../../features/fulfillment-authority';
import { ConnectionConfigPanel } from '../../features/connections/components/ConnectionConfigPanel';
import { ConnectionDiagnosticsPanel } from '../../features/connections/components/ConnectionDiagnosticsPanel';
import { CatalogTrustPanel } from '../../features/connections/components/catalog-trust-panel';
import { CatalogueStreamPanel } from '../../features/connections/components/catalogue-stream-panel';
import { ShopProductLinksPanel } from '../../features/connections/components/shop-product-links-panel';
import { OAuthReauthBanner } from '../../features/connections/components/oauth-reauth-banner';
import { OrderSyncPanel } from '../../features/connections/components/order-sync-panel';
import { ConnectionSyncStatusPanel } from '../../features/connections/components/connection-sync-status-panel';
import { ConnectionSyncSummary } from '../../features/connections/components/connection-sync-summary';
import { MissingPermissionBanner } from '../../features/connections/components/missing-permission-banner';
import { useRecentMissingPermission } from '../../features/connections/hooks/use-recent-missing-permission';
import { useConnectionSyncStatusQuery } from '../../features/connections/hooks/use-connection-sync-status-query';
import { RouterReadinessPanel } from '../../features/connections/components/router-readiness-panel';
import {
  CarrierCreatedNotice,
  CarrierShipsForCard,
} from '../../features/connections/components/carrier-ships-for-card';
import { OrderSourceShippingCard } from '../../features/connections/components/order-source-shipping-card';
import { BuyerMailboxCard } from './buyer-mailbox-card';
import {
  CARRIER_CAPABILITY,
  ORDER_SOURCE_CAPABILITY,
} from '../../features/connections/components/connection-shipping-routes';
import { interpolate, renderRich, useMessages } from '../../shared/i18n';
import {
  CONNECTION_CREATED_PARAM,
  OMS_SETUP_RETURN_PATH,
  isFromOmsSetup,
} from '../../features/connections/lib/oms-setup-return';
import type { Connection, ConnectionStatus } from '../../features/connections/api/connections.types';
import { hasMissingCredentials } from '../../features/connections/api/connections.types';
import { CREDENTIALS_FOCUS_STATE } from '../../features/connections/lib/credentials-focus';
import {
  Alert,
  EditIcon,
  EmptyState,
  ErrorState,
  LoadingState,
  MoreIcon,
  PageLayout,
  PlatformChip,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TimeDisplay,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@openlinker/ui';
import type { StatusBadgeTone } from '@openlinker/ui';
import { readConnectionEnvironment } from '../../features/connections/lib/connection-environment';
import { shopUrlOf } from '../../features/connections/lib/connection-shop-url';
import { useGuidedTabTravel } from '../../features/connections/hooks/use-guided-tab-travel';
import { GUIDED_FLAG_FALLBACK_MS, readLiveLocation } from '../../features/connections/lib/guided-jump';
import { isOmsRoutingUiEnabled } from '../../shared/config/oms-routing-ui';
import { CataloguePickerDialog } from '../../features/connections/components/catalogue-picker-dialog';
import { readCatalogueMode } from '../../features/connections/lib/catalogue-mode';
import { usePlatform, usePlatforms } from '../../shared/plugins';
import { resolvePlatformLabel } from '../../features/mappings';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { describeConnectionStatus, OMS_PLATFORM_TYPE } from '../oms/oms-connection';
import { PageGuide } from '../../shared/ui/guide-drawer';
import {
  GiftsOnDocumentsPanel,
  useGiftDocumentsGuide,
  type OverridingGift,
} from '../../features/gift-documents';
import { usePromotionsQuery } from '../../features/promotions';
import { describeApiError } from '../../shared/api/describe-api-error';

function toStatusTone(status: ConnectionStatus): StatusBadgeTone {
  switch (status) {
    case 'active':
      return 'success';
    case 'disabled':
      return 'neutral';
    case 'error':
      return 'error';
    case 'needs_reauth':
      return 'warning';
    case 'archived':
      return 'neutral';
  }
}

/**
 * Re-authentication banner (#819).
 *
 * Shown when a connection has been auto-flagged `needs_reauth` after a terminal
 * credential rejection (the scheduler has paused syncing against it). A platform
 * with `oauthReauth` starts its provider login in one click (#4569); another OAuth
 * platform links to the setup wizard in re-auth mode (`?reauth={id}`),
 * which rotates credentials in place and clears the flag. Non-OAuth platforms
 * fall back to editing the connection's credentials: the link opens the
 * plugin's credentials panel with the caret in it (#4447), under the plugin's
 * own label when it gives one ("Paste a new token").
 */
function ReauthRequiredBanner({ connection }: { connection: Connection }): ReactElement | null {
  const platform = usePlatform(connection.platformType);
  const platforms = usePlatforms();
  const copy = useMessages('connections').connectionDetailPage;

  if (connection.status !== 'needs_reauth') return null;
  // One click to the provider login, no wizard (#4569).
  if (platform?.oauthReauth) return <OAuthReauthBanner connection={connection} />;

  const platformLabel = resolvePlatformLabel(platforms, connection);
  const oauthReauthTo =
    platform?.requiresExternalAuthRedirect && platform.setupCard?.to
      ? `${platform.setupCard.to}?reauth=${connection.id}`
      : null;

  return (
    <Alert
      tone="warning"
      title={copy.reauthBanner.title}
      action={
        oauthReauthTo ? (
          <Link className="button button--primary" to={oauthReauthTo}>
            {copy.reauthenticate}
          </Link>
        ) : (
          <Link
            className="button button--primary"
            to={`/connections/${connection.id}/edit`}
            state={CREDENTIALS_FOCUS_STATE}
          >
            {platform?.reauthActionLabel ?? copy.reauthBanner.updateCredentials}
          </Link>
        )
      }
    >
      {interpolate(copy.reauthBanner.body, { platform: platformLabel })}
    </Alert>
  );
}

/**
 * Sync-paused banner (#1940).
 *
 * Shown when an operator has disabled the connection. Mirrors
 * {@link ReauthRequiredBanner} — one status, one explanation, one recovery
 * control — so the pause is visible and reversible from the page itself rather
 * than only from the Actions tab.
 *
 * Info tone, not warning: a disabled connection is a deliberate operator choice,
 * not a fault. The warning tone stays reserved for states nobody asked for.
 */
function SyncPausedBanner({ connection }: { connection: Connection }): ReactElement | null {
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const copy = useMessages('connections').connectionDetailPage;

  if (connection.status !== 'disabled') return null;
  // A restored archived connection is disabled too, but "enable it to resume"
  // would be false there: it has no credentials. CredentialsMissingBanner
  // says what to do instead (#3657).
  if (hasMissingCredentials(connection)) return null;

  return (
    <Alert
      tone="info"
      title={copy.pausedBanner.title}
      action={
        write.visible ? (
          <EnableConnectionButton connection={connection} label={copy.pausedBanner.enable} />
        ) : undefined
      }
    >
      {copy.pausedBanner.body}
    </Alert>
  );
}

/**
 * #3657 — a restored archived connection comes back disabled with its
 * credential deleted. It cannot be enabled until credentials are entered again,
 * so the banner offers that step, not Enable. Same recovery targets as
 * {@link ReauthRequiredBanner}: an OAuth platform re-authenticates through its
 * setup wizard, any other platform through the edit page.
 */
function CredentialsMissingBanner({ connection }: { connection: Connection }): ReactElement | null {
  const platform = usePlatform(connection.platformType);
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const copy = useMessages('connections').connectionDetailPage;

  if (connection.status !== 'disabled' || !hasMissingCredentials(connection)) return null;
  // Nothing is stored after an archive, so the button asks for the app credentials straight away (#4569).
  if (platform?.oauthReauth) {
    return (
      <OAuthReauthBanner
        connection={connection}
        tone="info"
        title={copy.credentialsBanner.title}
        body={copy.credentialsBanner.body}
        startMode="enter-credentials"
      />
    );
  }

  const oauthReauthTo =
    platform?.requiresExternalAuthRedirect && platform.setupCard?.to
      ? `${platform.setupCard.to}?reauth=${connection.id}`
      : null;

  return (
    <Alert
      tone="info"
      title={copy.credentialsBanner.title}
      action={
        write.visible ? (
          oauthReauthTo ? (
            <Link className="button button--primary" to={oauthReauthTo}>
              {copy.reauthenticate}
            </Link>
          ) : (
            <Link
              className="button button--primary"
              to={`/connections/${connection.id}/edit`}
              state={CREDENTIALS_FOCUS_STATE}
            >
              {copy.credentialsBanner.enter}
            </Link>
          )
        ) : undefined
      }
    >
      {copy.credentialsBanner.body}
    </Alert>
  );
}

/**
 * #3657 — an archived connection is reachable only by its URL (a history link,
 * or the Archived filter on the list). Say what it is and offer the way back.
 */
function ArchivedBanner({ connection }: { connection: Connection }): ReactElement | null {
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const copy = useMessages('connections').connectionDetailPage;

  if (connection.status !== 'archived') return null;

  return (
    <Alert
      tone="info"
      title={copy.archivedBanner.title}
      action={write.visible ? <RestoreConnectionButton connection={connection} /> : undefined}
    >
      {copy.archivedBanner.body}
    </Alert>
  );
}

const TAB_VALUES = ['overview', 'orders', 'products', 'health', 'actions', 'config', 'gifts'] as const;
type TabValue = (typeof TAB_VALUES)[number];


function isTabValue(value: string | null): value is TabValue {
  return value !== null && (TAB_VALUES as readonly string[]).includes(value);
}

interface ProductCatalogLinkBannerProps {
  /** Every connection, to show which ones already read from each catalogue. */
  allConnections: Connection[];
  connection: Connection;
  candidates: Connection[];
  isLoading: boolean;
  hasError: boolean;
}

function ProductCatalogLinkBanner({
  allConnections,
  connection,
  candidates,
  isLoading,
  hasError,
}: ProductCatalogLinkBannerProps): ReactElement | null {
  const copy = useMessages('connections').connectionDetailPage.catalogBanner;
  if (
    !connection.enabledCapabilities.includes('OfferManager') &&
    !connection.enabledCapabilities.includes('ProductPublisher')
  ) {
    return null;
  }

  // #4281: a connection that declares it has no catalog has nothing to link, so
  // the "link a catalog" nudge would be asking for the opposite of what was chosen.
  if (readCatalogueMode(connection.config) === 'none') {
    return null;
  }

  const rawMaster = connection.config.masterCatalogConnectionId;
  const explicitMaster = typeof rawMaster === 'string' ? rawMaster : null;
  const editHref = `/connections/${connection.id}/edit`;
  const editLink = (text: string): ReactElement => <Link to={editHref}>{text}</Link>;

  if (explicitMaster !== null && explicitMaster.length > 0) {
    // Linked — no banner.
    return null;
  }

  if (explicitMaster === '') {
    return (
      <Alert tone="warning" title={copy.disabledTitle}>
        {renderRich(copy.disabledBody, { link: editLink })}
      </Alert>
    );
  }

  // From here: explicitMaster === null (server never stored the key).
  // Defer banner render until candidates query settles, and stay silent on
  // candidate-query errors (advisory banner, not blocking; avoids double
  // noise when the user already sees global query errors elsewhere).
  if (isLoading) return null;
  if (hasError) return null;

  if (candidates.length === 0) {
    return (
      <Alert tone="warning" title={copy.notLinkedTitle}>
        {renderRich(copy.noCandidatesBody, {
          link: (text) => <Link to="/connections/new?platform=prestashop">{text}</Link>,
        })}
      </Alert>
    );
  }

  return (
    <CatalogueChoiceAlert
      connection={connection}
      candidates={candidates}
      allConnections={allConnections}
    />
  );
}

interface CatalogueChoiceAlertProps {
  connection: Connection;
  candidates: Connection[];
  allConnections: Connection[];
}

/**
 * #4457: the key is unset, so every offer this connection creates fails. Say
 * that plainly and let the operator pick the catalogue in place. A picker,
 * not a one-click "use X": an install can run several marketplace
 * connections and several catalogues at once, and which one feeds which is
 * the operator's call. The only candidate is preselected, never saved unasked.
 */
function CatalogueChoiceAlert({
  connection,
  candidates,
  allConnections,
}: CatalogueChoiceAlertProps): ReactElement {
  const copy = useMessages('connections').connectionDetailPage.catalogBanner;
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const [open, setOpen] = useState(false);

  return (
    <>
      <Alert
        tone="warning"
        title={copy.unlinkedTitle}
        action={write.canWrite ? <Button onClick={() => setOpen(true)}>{copy.choose}</Button> : undefined}
      >
        {candidates.length === 1
          ? renderRich(
              copy.singleCandidateBody,
              { strong: (text) => <strong>{text}</strong> },
              { name: candidates[0].name },
            )
          : copy.multipleCandidatesBody}
      </Alert>
      <CataloguePickerDialog
        open={open}
        onOpenChange={setOpen}
        connection={connection}
        candidates={candidates}
        allConnections={allConnections}
      />
    </>
  );
}


function ConnectionStatusBadge({ connection }: { connection: Connection }): ReactElement {
  const view = describeConnectionStatus(connection, toStatusTone(connection.status));
  return (
    <StatusBadge tone={view.tone} withDot>
      {view.label}
    </StatusBadge>
  );
}

/** The OMS connection is configured by the packing setup, never by the generic edit form. */
const PACKING_SETTINGS_PATH = '/settings/packing';

/**
 * The promotions that set their own gift form for this channel, i.e. the ones
 * above the connection in the order of settings. A promotion with no channel
 * condition applies to every channel.
 */
function overridingGiftsFor(
  promotions: ReturnType<typeof usePromotionsQuery>['data'],
  connectionId: string,
): OverridingGift[] {
  return (promotions ?? []).flatMap((rule) => {
    const form = rule.benefit.documentForm;
    if (!rule.isActive || form === undefined) return [];
    const channels = rule.conditions.flatMap((c) =>
      c.field === 'sourceConnection' ? [[c.value]] : c.field === 'sourceConnectionIn' ? [c.values] : [],
    );
    if (channels.length > 0 && !channels.every((ids) => ids.includes(connectionId))) return [];
    const unitPrice = rule.benefit.documentUnitPrice;
    return [
      {
        id: rule.id,
        name: rule.name,
        form,
        ...(unitPrice === undefined ? {} : { unitPrice }),
      },
    ];
  });
}

export function ConnectionDetailPage(): ReactElement {
  const shippingCopy = useMessages('connections').shipping;
  const { connectionId = '' } = useParams();
  const guideCopy = useGiftDocumentsGuide();
  const promotions = usePromotionsQuery();
  const connectionQuery = useConnectionQuery(connectionId);
  // #4452 - the own-shop packing question is shown only while OpenLinker routes orders.
  const omsRouting = useOmsRoutingState();
  // The plugin registry is what turns a `platformType` slug into the product
  // name an operator recognises. Rendering the raw slug was tolerable while
  // one slug meant one product; it stopped being so when two products can
  // share a prefix (`subiekt-gt` vs `subiekt-nexo`), where the slug is
  // exactly the part a reader has to squint at.
  const platforms = usePlatforms();
  const {
    productMasterConnections,
    connectionsQuery: productMasterConnectionsQuery,
  } = useProductMasterConnections();
  const [searchParams, setSearchParams] = useSearchParams();
  const copy = useMessages('connections').connectionDetailPage;
  const chipCopy = useMessages('connections').connectionChip;
  const common = useMessages('ui').common;

  const tabParam = searchParams.get('tab');
  const activeTab: TabValue = isTabValue(tabParam) ? tabParam : 'overview';

  // Arrived from a guided jump (e.g. "Get orders from a period…" on the Sync tab): the tab
  // underline travels from the origin tab, the panel slides in, then the flag is dropped so a
  // reload or a later tab click does not replay it. The flag is dropped when the underline has
  // landed (useGuidedTabTravel), with a timeout as the fallback if the sequence stalls.
  const location = useLocation();
  const navigate = useNavigate();
  const guidedState = location.state as { guided?: boolean; fromTab?: string } | null;
  const guided = guidedState?.guided === true;
  const locationRef = useRef(location);
  locationRef.current = location;
  const clearGuided = useCallback((): void => {
    // The search is read live: the Actions panel drops its sync params in the same tick, and
    // navigating to the render's copy would put them back.
    const current = locationRef.current;
    const live = readLiveLocation(current);
    void navigate(`${current.pathname}${live.search}`, { replace: true, state: null });
  }, [navigate]);
  useEffect(() => {
    if (!guided) return undefined;
    const timer = window.setTimeout(clearGuided, GUIDED_FLAG_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [guided, clearGuided]);
  const travel = useGuidedTabTravel({
    guided,
    fromTab: guidedState?.fromTab,
    toTab: activeTab,
    onSettled: clearGuided,
  });

  const handleTabChange = (value: string): void => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (value === 'overview') {
          params.delete('tab');
        } else {
          params.set('tab', value);
        }
        return params;
      },
      { replace: true },
    );
  };

  const connection = connectionQuery.data;
  // Same query the health panel and the summary read, so the dot costs no request.
  const syncStatus = useConnectionSyncStatusQuery(connectionId, { enabled: connection !== undefined });
  // The OMS connection is a by-product of the packing setup: no credentials, no
  // adapter choice, no config to edit. It is managed from /settings/packing.
  const isOms = connection?.platformType === OMS_PLATFORM_TYPE;
  // A job refused for a named permission also flags the connection (#4459). The
  // banner and badge sit above the tabs, so this one read serves every tab and
  // shares its cache with the Health tab; it waits for the connection and skips OMS.
  const missingPermission = useRecentMissingPermission(connection && !isOms ? connectionId : undefined);
  const healthAttention =
    (syncStatus.data?.deadInWindow ?? 0) > 0 || syncStatus.data?.alerting === true || missingPermission !== null;
  const supportsGifts = connection?.enabledCapabilities.includes('OrderSource') === true;
  const isCarrier = connection?.enabledCapabilities.includes(CARRIER_CAPABILITY) ?? false;
  const isOrderSource = connection?.enabledCapabilities.includes(ORDER_SOURCE_CAPABILITY) ?? false;
  // A shop that is the catalogue itself has nothing to link (#4729).
  const takesProducts =
    connection?.enabledCapabilities.includes('ProductPublisher') === true &&
    !connection.enabledCapabilities.includes('ProductMaster');
  // Set by a carrier wizard on the page it lands on (#3958). Compared with a
  // literal only, like `from` below.
  const justCreated = searchParams.get(CONNECTION_CREATED_PARAM) === '1';
  // An operator who left the OMS setup to connect a carrier gets the way back
  // to that step. The param is never used as a URL; the target is fixed.
  const backTo = isFromOmsSetup(searchParams)
    ? { to: OMS_SETUP_RETURN_PATH, label: shippingCopy.backToOmsSetup }
    : { to: '/connections', label: copy.backLabel };

  return (
    <PageLayout
      media={
        connection ? (
          <ConnectionPlatformMark
            platformType={connection.platformType}
            label={resolvePlatformLabel(platforms, connection)}
            size="lg"
          />
        ) : undefined
      }
      title={
        connection ? (
          <span className="connection-title">
            <span>{connection.name}</span>
            <ConnectionStatusBadge connection={connection} />
            {missingPermission ? (
              <StatusBadge tone="warning" withDot>
                {copy.missingPermissionBanner.badge}
              </StatusBadge>
            ) : null}
          </span>
        ) : (
          interpolate(copy.fallbackTitle, { id: connectionId })
        )
      }
      description={
        connection ? (
          <span className="connection-meta">
            {/* The title above already names the connection, so the pill carries only what it runs on. */}
            <PlatformChip
              platform={connection.platformType}
              name={
                readConnectionEnvironment(connection.config) === 'sandbox'
                  ? interpolate(chipCopy.sandboxLabel, { platform: resolvePlatformLabel(platforms, connection) })
                  : resolvePlatformLabel(platforms, connection)
              }
            />
            <span>
              {renderRich(copy.created, {
                date: () => <TimeDisplay iso={connection.createdAt} format="date" />,
              })}
            </span>
          </span>
        ) : isOms ? (
          copy.descriptionOms
        ) : (
          copy.description
        )
      }
      backTo={backTo}
      actions={
        connection ? (
          connection.platformType === OMS_PLATFORM_TYPE ? (
            <div className="button-group connection-actions">
              <Link className="button button--primary" to={PACKING_SETTINGS_PATH}>
                {copy.packingSettings}
              </Link>
            </div>
          ) : (
          <div className="button-group connection-actions">
            <Link className="button button--primary" to={`/connections/${connectionId}/edit`}>
              <EditIcon size={15} />
              {copy.actions.edit}
            </Link>
            <Link className="button button--secondary" to={`/connections/${connectionId}/mappings`}>
              {copy.actions.mappings}
            </Link>
            {connection.enabledCapabilities.includes('ProductMaster') || hasPricingSyncPage(connection) ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="button button--secondary button--icon connection-actions__more"
                    aria-label={copy.actions.more}
                    title={copy.actions.more}
                  >
                    <MoreIcon size={18} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {connection.enabledCapabilities.includes('ProductMaster') ? (
                    <DropdownMenuItem asChild>
                      <Link to={`/connections/${connectionId}/mappings/categories`}>
                        {copy.actions.categoryMappings}
                      </Link>
                    </DropdownMenuItem>
                  ) : null}
                  {/* Wider than the destination predicate: the page also carries a
                      SOURCE connection's read-only pricing rollup, so a
                      ProductMaster-only connection must be able to reach it from
                      here too (#3167 review). One definition, in
                      features/connections/lib. */}
                  {hasPricingSyncPage(connection) ? (
                    <DropdownMenuItem asChild>
                      <Link to={`/connections/${connectionId}/pricing-sync`}>
                        {copy.actions.pricingSync}
                      </Link>
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
          )
        ) : undefined
      }
    >
      {connectionQuery.isLoading ? (
        <LoadingState
          title={copy.loading.title}
          message={copy.loading.message}
        />
      ) : null}
      {connectionQuery.error ? (
        <ErrorState
          title={copy.error.title}
          message={describeApiError(connectionQuery.error, 'connections')}
          action={
            <button type="button" className="button button--secondary" onClick={() => void connectionQuery.refetch()}>
              {common.retry}
            </button>
          }
        />
      ) : null}
      {!connectionQuery.isLoading && !connectionQuery.error && !connection ? (
        <EmptyState
          title={copy.notFound.title}
          message={copy.notFound.message}
        />
      ) : null}
      {connection ? <ReauthRequiredBanner connection={connection} /> : null}
      {connection ? <SyncPausedBanner connection={connection} /> : null}
      {connection ? <CredentialsMissingBanner connection={connection} /> : null}
      {connection ? <ArchivedBanner connection={connection} /> : null}
      {connection && isCarrier && !isOms && justCreated ? (
        <CarrierCreatedNotice connection={connection} />
      ) : null}
      {connection && !isOms ? (
        <MissingPermissionBanner
          missing={missingPermission}
          platformName={resolvePlatformLabel(platforms, connection)}
          onCheck={() => handleTabChange('actions')}
        />
      ) : null}
      {connection && !isOms ? (
        <ConnectionSyncSummary connection={connection} onOpenActions={() => handleTabChange('actions')} />
      ) : null}
      {connection ? (
        <ProductCatalogLinkBanner
          allConnections={productMasterConnectionsQuery.data ?? []}
          connection={connection}
          candidates={productMasterConnections.filter((c) => c.id !== connection.id)}
          isLoading={productMasterConnectionsQuery.isLoading}
          hasError={Boolean(productMasterConnectionsQuery.error)}
        />
      ) : null}
      {connection ? (
        <Tabs
          value={activeTab}
          onValueChange={handleTabChange}
          className={
            guided ? (travel.ink ? 'tabs--guided tabs--guided-travel' : 'tabs--guided') : 'tabs--fade'
          }
          style={guided ? ({ '--guided-dir': travel.direction } as CSSProperties) : undefined}
        >
          <TabsList ref={travel.listRef} className="tabs__list--scroll">
            <TabsTrigger value="overview">{copy.tabs.overview}</TabsTrigger>
            {isOrderSource && !isOms ? (
              <TabsTrigger value="orders">{copy.tabs.orders}</TabsTrigger>
            ) : null}
            {takesProducts ? (
              <TabsTrigger value="products">{copy.tabs.products}</TabsTrigger>
            ) : null}
            <TabsTrigger value="health">
              {copy.tabs.health}
              {healthAttention ? (
                <span className="tabs__dot" role="img" aria-label={copy.tabs.healthAttention} />
              ) : null}
            </TabsTrigger>
            {isOms ? null : <TabsTrigger value="actions">{copy.tabs.actions}</TabsTrigger>}
            {isOms ? null : <TabsTrigger value="config">{copy.tabs.config}</TabsTrigger>}
            {supportsGifts ? <TabsTrigger value="gifts">{copy.tabs.gifts}</TabsTrigger> : null}
            {travel.ink ? (
              <span
                ref={travel.inkRef}
                className="tabs__ink"
                aria-hidden="true"
                style={{
                  transform: `translateX(${travel.ink.from.left}px) scaleX(${travel.ink.from.width})`,
                }}
              />
            ) : null}
          </TabsList>

          <TabsContent value="overview">
            {/* Roles first, where the decisions are; the facts sit beside them (#4451). */}
            <div className="connection-overview">
              <div className="connection-overview__main">
                <ConnectionCapabilitiesPanel
                  connection={connection}
                  readOnly={isOms}
                  omsRoutingOn={omsRouting === 'on'}
                />
              </div>
              <div className="connection-overview__side">
                <section className="connection-card">
                  <header className="connection-card__head">
                    <h3>{copy.overview.details}</h3>
                  </header>
                  <dl className="connection-facts">
                    {[
                      { id: 'name', label: copy.overview.name, value: connection.name },
                      {
                        id: 'platform',
                        label: copy.overview.platform,
                        // The raw slug stays reachable on hover, for a support ticket or an API call.
                        value: (
                          <span title={connection.platformType}>
                            {resolvePlatformLabel(platforms, connection)}
                          </span>
                        ),
                      },
                      ...(shopUrlOf(connection)
                        ? [
                            {
                              id: 'shop',
                              label: copy.overview.shop,
                              value: (
                                <a href={shopUrlOf(connection)} target="_blank" rel="noreferrer">
                                  {shopUrlOf(connection)?.replace(/\/+$/, '')}
                                </a>
                              ),
                            },
                          ]
                        : []),
                      ...(isOms
                        ? []
                        : [
                            {
                              id: 'credentials',
                              label: copy.overview.credentials,
                              value: hasMissingCredentials(connection)
                                ? copy.overview.credentialsNotSet
                                : connection.credentialsBacked
                                  ? copy.overview.credentialsStored
                                  : copy.overview.credentialsServer,
                            },
                            {
                              id: 'adapter',
                              label: copy.overview.adapter,
                              value: connection.adapterKey ? (
                                <span className="mono-text">{connection.adapterKey}</span>
                              ) : (
                                interpolate(copy.overview.defaultAdapter, {
                                  platform: resolvePlatformLabel(platforms, connection),
                                })
                              ),
                            },
                          ]),
                      {
                        id: 'id',
                        label: copy.overview.connectionId,
                        value: <code className="mono-text">{connection.id}</code>,
                      },
                      {
                        id: 'updatedAt',
                        label: copy.overview.lastUpdated,
                        value: <TimeDisplay iso={connection.updatedAt} />,
                      },
                    ].map((fact) => (
                      <div key={fact.id}>
                        <dt>{fact.label}</dt>
                        <dd>{fact.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>

                {isCarrier && !isOms ? <CarrierShipsForCard connection={connection} /> : null}
                {isOrderSource && !isOms ? <OrderSourceShippingCard connection={connection} /> : null}
                {isOrderSource && !isOms ? <BuyerMailboxCard connection={connection} /> : null}
              </div>
            </div>
          </TabsContent>

          {/* How orders come in: where the import started, how it is doing, and moving
              the start. The queue and catalogue stay on Health, and "Trigger sync"
              stays on Actions because it also runs product and inventory syncs. */}
          {isOrderSource && !isOms ? (
            <TabsContent value="orders">
              <OrderSyncPanel connection={connection} />
            </TabsContent>
          ) : null}

          {takesProducts ? (
            <TabsContent value="products">
              <ShopProductLinksPanel connectionId={connection.id} />
            </TabsContent>
          ) : null}

          <TabsContent value="health">
            <div className="connection-health">
              <ConnectionDiagnosticsPanel connectionId={connection.id} />
              <div
                className={
                  connection.enabledCapabilities.includes('ProductMaster')
                    ? 'connection-cols connection-cols--even'
                    : 'connection-cols connection-cols--one'
                }
              >
                <ConnectionSyncStatusPanel connectionId={connection.id} />
                {connection.enabledCapabilities.includes('ProductMaster') ? (
                  <CatalogTrustPanel connectionId={connection.id} />
                ) : null}
              </div>
              {connection.enabledCapabilities.includes('ProductPublisher') ? (
                <CatalogueStreamPanel connectionId={connection.id} />
              ) : null}
            {/* #2407 — install-wide precondition, rendered here because this is
                where routing gets switched on. Deliberately not capability-gated:
                the claim lives in config, and `enabledCapabilities` is stamped at
                create and never retro-filled (#2085), so gating on it would hide
                the panel from exactly the connections that need it. Withheld
                entirely unless the build opts into the OMS routing UI (#3634). */}
            {isOmsRoutingUiEnabled() ? <RouterReadinessPanel /> : null}
            </div>
          </TabsContent>

          <TabsContent value="actions">
            <ConnectionActionsPanel
              connection={connection}
              settingsLink={
                isOms
                  ? { to: PACKING_SETTINGS_PATH, label: copy.packingSettings }
                  : undefined
              }
            />
          </TabsContent>

          <TabsContent value="config">
            <ConnectionConfigPanel
              config={connection.config}
              editPath={`/connections/${connectionId}/edit`}
            />
          </TabsContent>

          {supportsGifts ? (
            <TabsContent value="gifts">
              <PageGuide
                title={guideCopy.title}
                lede={guideCopy.lede}
                sections={guideCopy.sections}
                defaultOpen={guideCopy.defaultOpen}
              >
                <GiftsOnDocumentsPanel
                  connectionId={connection.id}
                  overridingGifts={overridingGiftsFor(promotions.data, connection.id)}
                />
              </PageGuide>
            </TabsContent>
          ) : null}
        </Tabs>
      ) : null}
    </PageLayout>
  );
}
