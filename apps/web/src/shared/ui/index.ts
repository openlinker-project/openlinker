/**
 * shared/ui — public catalog (#611)
 *
 * Curated barrel of the primitives plugin authors and host code can
 * compose against. The catalog is the contract: anything not re-exported
 * here is internal — moving / renaming / deleting internal modules
 * shouldn't break consumers.
 *
 * Scope is deliberately narrow in v1 (~25 primitives covering the cockpit
 * vocabulary documented in `docs/frontend-ui-style-guide.md`). Adding a
 * primitive is a one-line edit — keep the list scannable and add only
 * what real consumers need.
 *
 * Components that wrap headless libraries (Radix, TanStack) live here on
 * the same footing as native-HTML wrappers — the wrapper is the public
 * surface, the underlying library is an implementation detail.
 *
 * @module shared/ui
 */

// ── Feedback / status ──────────────────────────────────────────────
export { AbsentValue } from './absent-value';
export { Alert } from './alert';
export type { AlertDensity, AlertTone } from './alert';
export { StatusBadge } from './status-badge';
export type { StatusBadgeTone } from './status-badge';
export { AccessDeniedState, EmptyState, ErrorState, LoadingState } from './feedback-state';
export { QueryErrorState } from './query-error-state';
export type { QueryErrorStateCopy, QueryErrorStateProps } from './query-error-state';
export { StructuredErrorList } from './structured-error-list';

// ── Controls ───────────────────────────────────────────────────────
export { Button } from './button';
export type { ButtonProps, ButtonTone } from './button';
export { BareIconButton } from './bare-icon-button';
export type { BareIconButtonProps, BareIconButtonSize } from './bare-icon-button';
export { Input } from './input';
export { Textarea } from './textarea';
export { Select } from './select';
export { Switch } from './switch';
export type { SwitchProps } from './switch';
export { Combobox } from './combobox';
export type { ComboboxOption, ComboboxValue } from './combobox';
export { SegmentedControl } from './segmented-control';
export type { SegmentedControlOption, SegmentedControlProps } from './segmented-control';

// ── Filters (#3507 — the style guide's FilterBar, as composable parts) ──
export { Chip } from './chip';
export type { ChipProps, ChipTone } from './chip';
export { FilterToggleButton } from './filter-toggle-button';
export type { FilterToggleButtonProps } from './filter-toggle-button';
export {
  FilterPanel,
  FilterPanelFooter,
  FilterGroup,
  FilterField,
  FilterRange,
} from './filter-panel';
export type { FilterPanelProps, FilterGroupProps, FilterFieldProps } from './filter-panel';
export { FilterCheck, FilterChecks } from './filter-check';
export type { FilterCheckProps, FilterCheckTone } from './filter-check';
export { ActiveFilterChips } from './active-filter-chips';
export type { ActiveFilterChip, ActiveFilterChipsProps } from './active-filter-chips';
export { FilterSheet, FilterSection } from './filter-sheet';
export { SidePanel } from './side-panel';
export type { SidePanelProps } from './side-panel';
export type { FilterSheetProps, FilterSectionProps } from './filter-sheet';
export { QuickFilters, QuickFiltersLabel, QuickFiltersSeparator } from './quick-filters';
export type { QuickFiltersProps } from './quick-filters';

// ── Form composition ───────────────────────────────────────────────
export { FormField, useFormFieldControl, type FormFieldControlProps } from './form-field';
export { FieldError } from './field-error';
export { FormErrorSummary } from './form-error-summary';

// ── Layout / navigation ────────────────────────────────────────────
export { PageLayout } from './page-layout';
export { BackLink } from './back-link';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './tabs';
export { SetupStepper } from './setup-stepper';

// ── Overlays / popovers (Radix-wrapped) ────────────────────────────
export { CommandPalette, CommandPaletteTrigger } from './command-palette';
export type { CommandPaletteProps, PaletteItem, PaletteGroup } from './command-palette';
export { Dialog } from './dialog';
export { ConfirmDialog } from './confirm-dialog';
export { DropdownMenu } from './dropdown-menu';
export { Popover, PopoverTrigger, PopoverContent } from './popover';
export type { PopoverProps } from './popover';
export { Infotip } from './infotip';
export type { InfotipProps, InfotipDefinition } from './infotip';
export { Tooltip } from './tooltip';

// ── Data surfaces ──────────────────────────────────────────────────
export { DataTable } from './data-table';
export type { DataTableColumn, DataTableCardView, DataTableHideBreakpoint } from './data-table';
export { KeyValueList } from './key-value-list';
export { ListPagination } from './list-pagination';
export type { ListPaginationProps } from './list-pagination';
export { RawPayloadPanel } from './raw-payload-panel';
export { TimeDisplay } from './time-display';
export { MetricCard } from './metric-card';
export { KpiCard, KpiGrid } from './kpi-card';
export type { KpiCardDensity, KpiGridProps } from './kpi-card';
export { DetailSection } from './detail-section';
export type { DetailSectionProps, DetailSectionTone } from './detail-section';

// ── Sales documents (#2535) ────────────────────────────────────────
export {
  DocumentKindGlyph,
  DOCUMENT_KIND_LABEL,
  NO_DOCUMENT_LABEL,
  useDocumentKindLabels,
} from './document-kind-glyph';
export type { DocumentKind, DocumentKindGlyphProps } from './document-kind-glyph';
export { DocumentHeadline } from './document-headline';
export type { DocumentHeadlineProps, DocumentHeadlineTone } from './document-headline';
export { DocumentLifecycle } from './document-lifecycle';
export type {
  DocumentLifecycleProps,
  DocumentLifecycleStep,
  DocumentLifecycleStepState,
} from './document-lifecycle';

// ── Identity / labels ──────────────────────────────────────────────
export { EntityLabel, shortenId } from './entity-label';
export { ProductThumbnail } from './product-thumbnail';
export { CopyableId } from './copyable-id';
export { CopyCode } from './copy-code';
export { CopyButton, type CopyButtonProps } from './copy-button';
export { DensityToggle, useDensity } from './density-toggle';
export type { Density } from './density-toggle';
export { FontSizeToggle, useFontSize } from './font-size-toggle';
export type { FontSize } from './font-size-toggle';

// ── Bulk-selection (#739, #1109) ────────────────────────────────────
export { BulkActionBar } from './bulk-action-bar';
export type { BulkActionBarProps } from './bulk-action-bar';
export { CheckboxCell } from './checkbox-cell';
export type { CheckboxCellProps } from './checkbox-cell';

// ── Disclosure (#1303) ───────────────────────────────────────────────
export { InlineDisclosure } from './inline-disclosure';
export type { InlineDisclosureProps } from './inline-disclosure';

// ── Access (#1993) ───────────────────────────────────────────────────
// Content gate. For a *write affordance* reach for `useWriteAccess` +
// `ReadOnlyLock` instead — demo mode inverts the policy between the two.
export { AccessGate } from './access-gate';
export type { AccessGateProps } from './access-gate';
export { RichTextEditor } from './rich-text-editor';
export type { RichTextEditorProps } from './rich-text-editor';
export { RichTextView } from './rich-text-view';
export type { RichTextViewProps } from './rich-text-view';
export { deriveRichTextProfile, byteLength, exceedsDescriptionCap } from './rich-text-profiles';
export type { RichTextProfile } from './rich-text-profiles';
export type { DescriptionFormat, DescriptionRewrite, RichTextMark } from './rich-text.types';
export { MASTER_DESCRIPTION_FORMAT } from './rich-text.types';

// ── QR verification code (#1579) ────────────────────────────
export { QrCode } from './qr-code';
export type { QrCodeErrorCorrectionLevel } from './qr-code';
export { LanguageFlag } from './language-flag';
export { MotionProvider } from './motion-provider';

// ── Switch primitives (#4029) ───────────────────────────────
export { PeekButton } from './peek-button';
export type { PeekButtonProps } from './peek-button';
export { MotionPopover, useAnchoredPopover, anchoredPosition } from './motion-popover';
export type {
  MotionPopoverProps,
  AnchoredPopover,
  PopoverPlacement,
  PopoverAlign,
} from './motion-popover';
export { PopoverOnHover } from './popover-on-hover';
export type {
  PopoverOnHoverPanelApi,
  PopoverOnHoverProps,
  PopoverOnHoverTriggerProps,
} from './popover-on-hover';
export { IconWithOnHoverPopoverTooltip } from './icon-with-popover-tooltip';
export type {
  IconWithOnHoverPopoverTooltipProps,
  IconTooltipTone,
} from './icon-with-popover-tooltip';
export { WarningPopoverTooltip } from './warning-popover-tooltip';
export type { WarningPopoverTooltipProps } from './warning-popover-tooltip';
export { ActionIcon } from './action-icon';
export type { ActionIconProps, ActionIconTone } from './action-icon';
export { ErrorPopoverTooltip } from './error-popover-tooltip';
export type { ErrorPopoverTooltipProps } from './error-popover-tooltip';
export { PopoverCard } from './popover-card';
export type { PopoverCardProps, PopoverCardTone } from './popover-card';
export { WarningIcon, ErrorIcon, InfoIcon, TestRunIcon, TrashIcon, EnableIcon, RestOfWorldIcon, ChevronRightIcon, MoreIcon, LabelTagIcon, NoteIcon, PrinterIcon, TruckIcon, EditIcon } from './icons';
export type { IconProps } from './icons';
export { OptionList } from './option-list';
export type { OptionListItem, OptionListProps } from './option-list';
export { DescribedSelect } from './described-select';
export type { DescribedSelectOption, DescribedSelectProps } from './described-select';
export { SegmentedSwitch, SegmentedSwitchSizeValues } from './segmented-switch';
export type {
  SegmentedSwitchLabels,
  SegmentedSwitchOption,
  SegmentedSwitchProps,
  SegmentedSwitchSize,
} from './segmented-switch';
export { SNAPPY_SPRING, THUMB_SPRING, ENTRANCE_GROUP, ENTRANCE_ITEM } from './motion-presets';

export { SettingsPageTemplate } from './settings-page-template';
export type { SettingsPageSection, SettingsPageTemplateProps } from './settings-page-template';
export { SettingsIndexList, SettingsIndexRow } from './settings-index-row';
export { SettingsFactsBar } from './settings-facts-bar';
export type { SettingsFact } from './settings-facts-bar';
export { SettingsGlyph } from './settings-glyph';
export type { SettingsGlyphName } from './settings-glyph';
export type { SettingsIndexRowProps, SettingsRowAction } from './settings-index-row';
export { SettingsPageFrame } from './settings-page-frame';
export type { SettingsPageFrameProps } from './settings-page-frame';

// Status cards (#4322): the shell, rail, facts, callout, actions and provider
// details the label card and the sales document card are built from.
export { StatusCard, StatusCardBadge } from './status-card';
export type { StatusCardBadgeProps, StatusCardProps, StatusCardTone } from './status-card';
export { StageRail } from './stage-rail';
export type { StageRailProps, StageRailStep } from './stage-rail';
export { FactList } from './fact-list';
export type { FactListProps, FactRow } from './fact-list';
export { Fold } from './fold';
export type { FoldProps } from './fold';
export { Callout } from './callout';
export type { CalloutProps } from './callout';
export { CardActions } from './card-actions';
export type { CardAction, CardActionsProps, CardOverflowAction } from './card-actions';
export { ProviderDetails } from './provider-details';
export type { ProviderDetailsProps } from './provider-details';
export { PlatformChip } from './platform-chip';
export type { PlatformChipProps } from './platform-chip';
