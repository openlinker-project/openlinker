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
export { AbsentValue } from '@openlinker/ui';
export { Alert } from '@openlinker/ui';
export type { AlertDensity, AlertTone } from '@openlinker/ui';
export { StatusBadge } from '@openlinker/ui';
export type { StatusBadgeTone } from '@openlinker/ui';
export { AccessDeniedState, EmptyState, ErrorState, LoadingState } from '@openlinker/ui';
export { QueryErrorState } from './query-error-state';
export type { QueryErrorStateCopy, QueryErrorStateProps } from './query-error-state';
export { StructuredErrorList } from '@openlinker/ui';

// ── Controls ───────────────────────────────────────────────────────
export { Button } from '@openlinker/ui';
export type { ButtonProps, ButtonTone } from '@openlinker/ui';
export { BareIconButton } from '@openlinker/ui';
export type { BareIconButtonProps, BareIconButtonSize } from '@openlinker/ui';
export { Input } from '@openlinker/ui';
export { Textarea } from '@openlinker/ui';
export { Select } from '@openlinker/ui';
export { Switch } from '@openlinker/ui';
export type { SwitchProps } from '@openlinker/ui';
export { Combobox } from '@openlinker/ui';
export type { ComboboxOption, ComboboxValue } from '@openlinker/ui';
export { SegmentedControl } from '@openlinker/ui';
export type { SegmentedControlOption, SegmentedControlProps } from '@openlinker/ui';

// ── Filters (#3507 — the style guide's FilterBar, as composable parts) ──
export { Chip } from '@openlinker/ui';
export type { ChipProps, ChipTone } from '@openlinker/ui';
export { FilterToggleButton } from '@openlinker/ui';
export type { FilterToggleButtonProps } from '@openlinker/ui';
export {
  FilterPanel,
  FilterPanelFooter,
  FilterGroup,
  FilterField,
  FilterRange,
} from '@openlinker/ui';
export type { FilterPanelProps, FilterGroupProps, FilterFieldProps } from '@openlinker/ui';
export { FilterCheck, FilterChecks } from '@openlinker/ui';
export type { FilterCheckProps, FilterCheckTone } from '@openlinker/ui';
export { ActiveFilterChips } from '@openlinker/ui';
export type { ActiveFilterChip, ActiveFilterChipsProps } from '@openlinker/ui';
export { FilterSheet, FilterSection } from '@openlinker/ui';
export { SidePanel } from '@openlinker/ui';
export type { SidePanelProps } from '@openlinker/ui';
export type { FilterSheetProps, FilterSectionProps } from '@openlinker/ui';
export { QuickFilters, QuickFiltersLabel, QuickFiltersSeparator } from '@openlinker/ui';
export type { QuickFiltersProps } from '@openlinker/ui';

// ── Form composition ───────────────────────────────────────────────
export { FormField, useFormFieldControl, type FormFieldControlProps } from '@openlinker/ui';
export { FieldError } from '@openlinker/ui';
export { FormErrorSummary } from '@openlinker/ui';

// ── Layout / navigation ────────────────────────────────────────────
export { PageLayout } from '@openlinker/ui';
export { BackLink } from '@openlinker/ui';
export { Tabs, TabsList, TabsTrigger, TabsContent } from '@openlinker/ui';
export { SetupStepper } from '@openlinker/ui';

// ── Overlays / popovers (Radix-wrapped) ────────────────────────────
export { CommandPalette, CommandPaletteTrigger } from '@openlinker/ui';
export type { CommandPaletteProps, PaletteItem, PaletteGroup } from '@openlinker/ui';
export { Dialog } from '@openlinker/ui';
export { ConfirmDialog } from '@openlinker/ui';
export { DropdownMenu } from '@openlinker/ui';
export { Popover, PopoverTrigger, PopoverContent } from '@openlinker/ui';
export type { PopoverProps } from '@openlinker/ui';
export { Infotip } from '@openlinker/ui';
export type { InfotipProps, InfotipDefinition } from '@openlinker/ui';
export { Tooltip } from '@openlinker/ui';

// ── Data surfaces ──────────────────────────────────────────────────
export { DataTable } from '@openlinker/ui';
export type { DataTableColumn, DataTableCardView, DataTableHideBreakpoint } from '@openlinker/ui';
export { KeyValueList } from '@openlinker/ui';
export { ListPagination } from '@openlinker/ui';
export type { ListPaginationProps } from '@openlinker/ui';
export { RawPayloadPanel } from '@openlinker/ui';
export { TimeDisplay } from '@openlinker/ui';
export { MetricCard } from '@openlinker/ui';
export { KpiCard, KpiGrid } from '@openlinker/ui';
export type { KpiCardDensity, KpiGridProps } from '@openlinker/ui';
export { DetailSection } from '@openlinker/ui';
export type { DetailSectionProps, DetailSectionTone } from '@openlinker/ui';

// ── Sales documents (#2535) ────────────────────────────────────────
export {
  DocumentKindGlyph,
  DOCUMENT_KIND_LABEL,
  NO_DOCUMENT_LABEL,
  useDocumentKindLabels,
} from '@openlinker/ui';
export type { DocumentKind, DocumentKindGlyphProps } from '@openlinker/ui';
export { DocumentHeadline } from '@openlinker/ui';
export type { DocumentHeadlineProps, DocumentHeadlineTone } from '@openlinker/ui';
export { DocumentLifecycle } from '@openlinker/ui';
export type {
  DocumentLifecycleProps,
  DocumentLifecycleStep,
  DocumentLifecycleStepState,
} from '@openlinker/ui';

// ── Identity / labels ──────────────────────────────────────────────
export { EntityLabel, shortenId } from '@openlinker/ui';
export { ProductThumbnail } from '@openlinker/ui';
export { CopyableId } from '@openlinker/ui';
export { CopyCode } from '@openlinker/ui';
export { CopyButton, type CopyButtonProps } from '@openlinker/ui';
export { DensityToggle, useDensity } from '@openlinker/ui';
export type { Density } from '@openlinker/ui';
export { FontSizeToggle, useFontSize } from '@openlinker/ui';
export type { FontSize } from '@openlinker/ui';

// ── Bulk-selection (#739, #1109) ────────────────────────────────────
export { BulkActionBar } from '@openlinker/ui';
export type { BulkActionBarProps } from '@openlinker/ui';
export { CheckboxCell } from '@openlinker/ui';
export type { CheckboxCellProps } from '@openlinker/ui';

// ── Disclosure (#1303) ───────────────────────────────────────────────
export { InlineDisclosure } from '@openlinker/ui';
export type { InlineDisclosureProps } from '@openlinker/ui';

// ── Access (#1993) ───────────────────────────────────────────────────
// Content gate. For a *write affordance* reach for `useWriteAccess` +
// `ReadOnlyLock` instead — demo mode inverts the policy between the two.
export { AccessGate } from './access-gate';
export type { AccessGateProps } from './access-gate';
export { RichTextEditor } from '@openlinker/ui';
export type { RichTextEditorProps } from '@openlinker/ui';
export { RichTextView } from '@openlinker/ui';
export type { RichTextViewProps } from '@openlinker/ui';
export { deriveRichTextProfile, byteLength, exceedsDescriptionCap } from '@openlinker/ui';
export type { RichTextProfile } from '@openlinker/ui';
export type { DescriptionFormat, DescriptionRewrite, RichTextMark } from '@openlinker/ui';
export { MASTER_DESCRIPTION_FORMAT } from '@openlinker/ui';

// ── QR verification code (#1579) ────────────────────────────
export { QrCode } from '@openlinker/ui';
export type { QrCodeErrorCorrectionLevel } from '@openlinker/ui';
export { LanguageFlag } from '@openlinker/ui';
export { MotionProvider } from '@openlinker/ui';

// ── Switch primitives (#4029) ───────────────────────────────
export { PeekButton } from '@openlinker/ui';
export type { PeekButtonProps } from '@openlinker/ui';
export { MotionPopover, useAnchoredPopover, anchoredPosition } from '@openlinker/ui';
export type {
  MotionPopoverProps,
  AnchoredPopover,
  PopoverPlacement,
  PopoverAlign,
} from '@openlinker/ui';
export { PopoverOnHover } from '@openlinker/ui';
export type {
  PopoverOnHoverPanelApi,
  PopoverOnHoverProps,
  PopoverOnHoverTriggerProps,
} from '@openlinker/ui';
export { IconWithOnHoverPopoverTooltip } from '@openlinker/ui';
export type {
  IconWithOnHoverPopoverTooltipProps,
  IconTooltipTone,
} from '@openlinker/ui';
export { WarningPopoverTooltip } from '@openlinker/ui';
export type { WarningPopoverTooltipProps } from '@openlinker/ui';
export { ActionIcon } from './action-icon';
export type { ActionIconProps, ActionIconTone } from './action-icon';
export { ErrorPopoverTooltip } from '@openlinker/ui';
export type { ErrorPopoverTooltipProps } from '@openlinker/ui';
export { PopoverCard } from '@openlinker/ui';
export type { PopoverCardProps, PopoverCardTone } from '@openlinker/ui';
export { WarningIcon, ErrorIcon, InfoIcon, TestRunIcon, TrashIcon, EnableIcon, RestOfWorldIcon, ChevronRightIcon, MoreIcon, LabelTagIcon, NoteIcon, PrinterIcon, TruckIcon, EditIcon } from '@openlinker/ui';
export type { IconProps } from '@openlinker/ui';
export { OptionList } from '@openlinker/ui';
export type { OptionListItem, OptionListProps } from '@openlinker/ui';
export { DescribedSelect } from '@openlinker/ui';
export type { DescribedSelectOption, DescribedSelectProps } from '@openlinker/ui';
export { SegmentedSwitch, SegmentedSwitchSizeValues } from '@openlinker/ui';
export type {
  SegmentedSwitchLabels,
  SegmentedSwitchOption,
  SegmentedSwitchProps,
  SegmentedSwitchSize,
} from '@openlinker/ui';
export { SNAPPY_SPRING, THUMB_SPRING, ENTRANCE_GROUP, ENTRANCE_ITEM } from '@openlinker/ui';

export { SettingsPageTemplate } from '@openlinker/ui';
export type { SettingsPageSection, SettingsPageTemplateProps } from '@openlinker/ui';
export { SettingsIndexList, SettingsIndexRow } from '@openlinker/ui';
export { SettingsFactsBar } from '@openlinker/ui';
export type { SettingsFact } from '@openlinker/ui';
export { SettingsGlyph } from '@openlinker/ui';
export type { SettingsGlyphName } from '@openlinker/ui';
export type { SettingsIndexRowProps, SettingsRowAction } from '@openlinker/ui';
export { SettingsPageFrame } from '@openlinker/ui';
export type { SettingsPageFrameProps } from '@openlinker/ui';

// Status cards (#4322): the shell, rail, facts, callout, actions and provider
// details the label card and the sales document card are built from.
export { StatusCard, StatusCardBadge } from '@openlinker/ui';
export type { StatusCardBadgeProps, StatusCardProps, StatusCardTone } from '@openlinker/ui';
export { StageRail } from '@openlinker/ui';
export type { StageRailProps, StageRailStep } from '@openlinker/ui';
export { FactList } from '@openlinker/ui';
export type { FactListProps, FactRow } from '@openlinker/ui';
export { Accordion } from '@openlinker/ui';
export type { AccordionProps } from '@openlinker/ui';
export { Fold } from '@openlinker/ui';
export type { FoldProps } from '@openlinker/ui';
export { Callout } from '@openlinker/ui';
export type { CalloutProps } from '@openlinker/ui';
export { CardActions } from '@openlinker/ui';
export type { CardAction, CardActionsProps, CardOverflowAction } from '@openlinker/ui';
export { ProviderDetails } from '@openlinker/ui';
export type { ProviderDetailsProps } from '@openlinker/ui';
export { PlatformChip } from '@openlinker/ui';
export type { PlatformChipProps } from '@openlinker/ui';
