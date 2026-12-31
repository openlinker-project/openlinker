/**
 * Connections — public surface
 *
 * Public barrel for the connections feature. Anything other features or
 * plugins consume must be re-exported here; deep imports into
 * `features/connections/api|hooks|components|...` are banned by ESLint
 * for cross-feature consumers (#609).
 *
 * Same-feature internals continue to use relative imports as before.
 */
export type {
  BankAccount,
  SubiektBankAccount,
  SubiektCashRegister,
  Connection,
  ConnectionStatus,
  ConnectionFilters,
  ConnectionTestResult,
  ConnectionDiagnostics,
  RecentJobSummary,
  InstallWebhooksResult,
  RotateWebhookSecretResult,
  WebhookStatus,
  WebhookActivation,
  WebhookSignatureState,
  RateLimitStatus,
  CreateConnectionInput,
  OrderSyncStart,
  OrderSyncStartMode,
  UpdateConnectionInput,
  PlatformType,
  CoreCapability,
  VariantGroupingModel,
  ConnectionRateLimit,
  ObservedPaymentMethod,
  ConnectionObservedPaymentMethods,
  AllObservedPaymentMethods,
} from './api/connections.types';
export {
  CORE_PLATFORM_TYPES,
  CORE_CAPABILITY_VALUES,
  VARIANT_GROUPING_MODEL_VALUES,
  resolveVariantGroupingModel,
  SYSTEM_CONNECTION_ID,
  canArchive,
} from './api/connections.types';

// #3457 — the packing onboarding wizard writes connections through its own
// orchestrating mutation and invalidates this family afterwards.
export { connectionsQueryKeys } from './api/connections.query-keys';

// #3775 - payment kinds: the Orders > Payment kinds page and the order detail
// "Set the payment kind" action read and write the map through these.
export { useAllObservedPaymentMethodsQuery } from './hooks/use-all-observed-payment-methods-query';
export { usePaymentMapSupportQuery } from './hooks/use-payment-map-support-query';
export { useClassifyPayment } from './hooks/use-classify-payment';
export { ClassifyPaymentPopover } from './components/classify-payment-popover';
export { PaymentKindChoices } from './components/payment-kind-choices';
export {
  MAPPABLE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL_KEY,
  type MappablePaymentMethod,
} from './lib/payment-method-map';
export {
  AfterSetup,
  EmbeddedSetupContext,
  clearSetupReturn,
  salesSpaceTarget,
  fitToRoles,
  readSetupReturn,
  rememberSetupReturn,
  useEmbeddedSetup,
  useSetupDefaults,
  type EmbeddedSetup,
  type SetupReturnState,
} from './lib/embedded-setup';
export { useSetupReturn } from './hooks/use-setup-return';
export { ArchiveConnectionButton } from './components/archive-connection-button';
export { RestoreConnectionButton } from './components/restore-connection-button';
export { useConnectionsQuery } from './hooks/use-connections-query';
export { useCatalogueStreamAttentionQuery } from './hooks/use-catalogue-stream-query';
export { useShopProductLinksAttentionQuery } from './hooks/use-shop-product-links-query';
export { useConnectionQuery } from './hooks/use-connection-query';
export { useCreateConnectionMutation } from './hooks/use-create-connection-mutation';
// #4228 - the order-history choice, shared with the Allegro wizard (its flow leaves for OAuth).
export { ConnectionPlatformMark } from './components/connection-platform-mark';
export { OrderSyncStartField } from './components/order-sync-start-field';
export { OrderSyncStartSection } from './components/order-sync-start-section';
export { collectFormErrorMessages } from './lib/collect-form-error-messages';
export {
  ORDER_SYNC_START_DEFAULT_MODES,
  ORDER_SYNC_START_DEFAULT_VALUE,
  describeOrderSyncStart,
  addOrderSyncStartIssues,
  orderSyncStartSchema,
  orderSyncStartShape,
  readsOrders,
  toOrderSyncStart,
  type OrderSyncStartValue,
} from './lib/order-sync-start';
export { useProductMasterConnections } from './hooks/use-product-master-connections';
export { useConfigureWebhooksMutation } from './hooks/use-configure-webhooks-mutation';
export { useRotateWebhookSecretMutation } from './hooks/use-rotate-webhook-secret-mutation';
export { useSetWebhookSecretMutation } from './hooks/use-set-webhook-secret-mutation';
export { useWebhookStatusQuery } from './hooks/use-webhook-status-query';
export { useRateLimitStatusQuery } from './hooks/use-rate-limit-status-query';
// #2118 - which connections the operator declared as packing and shipping by themselves.
export { readFulfilmentOwnedByDestination } from './lib/fulfilment-ownership';
export { OWN_SHOP_PACKING_ANCHOR, readOwnShopOrdersBypassRouting } from './lib/own-shop-packing';
export { readTrackingNoticeMoment } from './lib/shipping-notice-moment';
export type { TrackingNoticeMoment } from './lib/shipping-notice-moment';
export { useOAuthReauth } from './hooks/use-oauth-reauth';
export { readOAuthReauthReturn, type OAuthReauthReturnState } from './lib/oauth-reauth-return';
export { useUpdateConnectionCredentialsMutation } from './hooks/use-update-connection-credentials-mutation';
export {
  useUpdateConnectionMutation,
  UPDATE_CONNECTION_MUTATION_KEY,
} from './hooks/use-update-connection-mutation';
export {
  ConnectionTestResultLine,
  type ConnectionTestLineState,
} from './components/connection-test-result-line';
export { useTestConnectionMutation } from './hooks/use-test-connection-mutation';
// Carrier wizards that live in a plugin end the same way as the in-feature ones.
export { WizardCreatedScreen } from './components/wizard-created-screen';
export { CarrierNextStep } from './components/carrier-next-step';
export {
  OMS_SETUP_RETURN_PATH,
  isFromOmsSetup,
  createdConnectionLandingPath,
} from './lib/oms-setup-return';
export { describeConnectionTestFailure } from './lib/describe-connection-test-failure';
export { CREDENTIALS_FOCUS_STATE, isCredentialsFocusRequested } from './lib/credentials-focus';
export { hasMissingCredentials } from './api/connections.types';
export { useBankAccountsQuery } from './hooks/use-bank-accounts-query';
export { useSetDefaultBankAccountMutation } from './hooks/use-set-default-bank-account-mutation';
export { usePickBankAccount } from './hooks/use-pick-bank-account';
export { useSubiektBankAccountsQuery } from './hooks/use-subiekt-bank-accounts-query';
export { useSubiektCashRegistersQuery } from './hooks/use-subiekt-cash-registers-query';

export {
  INVOICE_TRIGGER_MODEL_VALUES,
  INVOICE_TRIGGER_MODEL_LABELS,
} from './types/invoice-trigger-model.types';
export type { InvoiceTriggerModel } from './types/invoice-trigger-model.types';
export {
  resolveTriggerModelForKind,
  writeTriggerModelForKind,
} from './lib/resolve-trigger-model-for-kind';
export type {
  ResolvedTriggerModel,
  TriggerModelSource,
} from './lib/resolve-trigger-model-for-kind';

// Edit-connection schema seam (#1330) — composed by the host with a platform's
// `ConnectionConfigContribution`; exported so plugin-local tests can exercise
// their contribution through the same composition path the form uses.
export {
  buildEditConnectionSchema,
  mergeStructuredIntoConfig,
} from './components/edit-connection.schema';
export type {
  EditConnectionStructuredPatch,
  EditConnectionFormValues,
} from './components/edit-connection.schema';

// Subiekt product identity (#3464) — the two guided-setup routes live in
// `plugins/subiekt-gt` and `plugins/subiekt-nexo` and each passes its OWN
// identity into the shared wizard page, so the constants have to cross the
// feature boundary. They are re-exported here rather than deep-imported
// because a plugin reaching into `components/` is banned (#609), and the
// distinction they carry is load-bearing: a connection created under the
// wrong identity points at an adapter that cannot talk to its bridge.
export { SUBIEKT_GT_IDENTITY, SUBIEKT_NEXO_IDENTITY } from './components/subiekt-setup.schema';
export type { SubiektProductIdentity } from './components/subiekt-setup.schema';

export { ConnectionEntityLabel } from './components/ConnectionEntityLabel';
export { ConnectionCell } from './components/ConnectionCell';
export { ConnectionFold } from './components/ConnectionFold';
export {
  SalesSpaceTagsContext,
  useSalesSpaceTag,
  type SalesSpaceTag,
} from './lib/sales-space-tags';
export {
  SALES_SPACE_PRESETS,
  salesSpaceColorVars,
  fromHsv,
  inkOn,
  looksAlike,
  readHex,
  toHsv,
} from './lib/sales-space-color';
export { ConnectionChip } from './components/ConnectionChip';
export type { ConnectionChipChannel, ConnectionChipProps } from './components/ConnectionChip';
export { readConnectionEnvironment } from './lib/connection-environment';
export { toConnectionChipChannel } from './lib/connection-chip-channel';
export type { ConnectionEnvironment } from './lib/connection-environment';
export type { ConnectionFoldProps } from './components/ConnectionFold';
export type { ConnectionCellProps, ConnectionCellFacts } from './components/ConnectionCell';
export { PrestashopRateLimitReadout } from './components/prestashop-rate-limit-readout';
export { AllegroSellerDefaultsSection } from './components/allegro-seller-defaults-section';
export { CapabilityTogglesSection } from './components/CapabilityTogglesSection';
// #4281 - the setup wizards of marketplace plugins ask the same catalogue question as the edit page.
export { CatalogueModeFieldset } from './components/catalogue-mode-fieldset';
export { CatalogueModeValues, readCatalogueMode } from './lib/catalogue-mode';
export type { CatalogueMode } from './lib/catalogue-mode';
export type { CapabilityTogglesSectionProps } from './components/CapabilityTogglesSection';
export {
  hasPricingSyncPage,
  isPricingDestination,
  PRICING_DESTINATION_CAPABILITIES,
} from './lib/pricing-destination';

// #3567 - the stock correction dialog previews what each channel will publish
// with the same browser-side mirror of the publish policy the connection form
// uses, rather than keeping a second copy of the arithmetic.
export { applyStockSafetyBuffer } from './lib/stock-and-pricing-preview';
