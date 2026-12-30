/**
 * @openlinker/ui - the design system catalog
 *
 * The catalog is the contract: anything exported here is public, anything
 * not exported is internal and may change. Styles ship separately
 * (`@openlinker/ui/styles.css`), so importing a component does not pull CSS
 * by itself.
 *
 * @module ui
 */

// ── Labels: where the components get their text ─────────────────────
export * from './labels';

// ── Feedback / status ──────────────────────────────────────────────
export { AbsentValue } from './components/absent-value/absent-value';
export { Alert } from './components/alert/alert';
export type { AlertDensity, AlertTone } from './components/alert/alert';
export { StatusBadge } from './components/status-badge/status-badge';
export type { StatusBadgeTone } from './components/status-badge/status-badge';
export { WordBadge, WordBadgeInfo } from './components/word-badge/word-badge';
export type { WordBadgeFact, WordBadgeInfoProps, WordBadgeKind, WordBadgeProps } from './components/word-badge/word-badge';
export { AccessDeniedState, EmptyState, ErrorState, LoadingState } from './components/feedback-state/feedback-state';
export { StructuredErrorList } from './components/structured-error-list/structured-error-list';

// ── Controls ───────────────────────────────────────────────────────
export { Button } from './components/button/button';
export type { ButtonProps, ButtonTone } from './components/button/button';
export { BareIconButton } from './components/bare-icon-button/bare-icon-button';
export type { BareIconButtonProps, BareIconButtonSize } from './components/bare-icon-button/bare-icon-button';
export { Input } from './components/input/input';
export { Textarea } from './components/textarea/textarea';
export { Select } from './components/select/select';
export { Switch } from './components/switch/switch';
export type { SwitchProps } from './components/switch/switch';
export { Combobox } from './components/combobox/combobox';
export type { ComboboxOption, ComboboxValue } from './components/combobox/combobox';
export { SegmentedControl } from './components/segmented-control/segmented-control';
export type { SegmentedControlOption, SegmentedControlProps, SegmentedControlTone } from './components/segmented-control/segmented-control';

// ── Filters (#3507 — the style guide's FilterBar, as composable parts) ──
export { Chip } from './components/chip/chip';
export type { ChipProps, ChipTone } from './components/chip/chip';
export { FilterToggleButton } from './components/filter-toggle-button/filter-toggle-button';
export type { FilterToggleButtonProps } from './components/filter-toggle-button/filter-toggle-button';
export type { FilterPanelProps, FilterGroupProps, FilterFieldProps } from './components/filter-panel/filter-panel';
export { FilterCheck, FilterChecks } from './components/filter-check/filter-check';
export type { FilterCheckProps, FilterCheckTone } from './components/filter-check/filter-check';
export { ActiveFilterChips } from './components/active-filter-chips/active-filter-chips';
export type { ActiveFilterChip, ActiveFilterChipsProps } from './components/active-filter-chips/active-filter-chips';
export { FilterSheet, FilterSection } from './components/filter-sheet/filter-sheet';
export { SidePanel } from './components/side-panel/side-panel';
export type { SidePanelProps } from './components/side-panel/side-panel';
export type { FilterSheetProps, FilterSectionProps } from './components/filter-sheet/filter-sheet';
export { QuickFilters, QuickFiltersLabel, QuickFiltersSeparator } from './components/quick-filters/quick-filters';
export type { QuickFiltersProps } from './components/quick-filters/quick-filters';
export { ListToolbar } from './components/list-toolbar/list-toolbar';
export type { ListToolbarProps } from './components/list-toolbar/list-toolbar';

// ── Form composition ───────────────────────────────────────────────
export { FormField, useFormFieldControl, type FormFieldControlProps } from './components/form-field/form-field';
export { FieldError } from './components/field-error/field-error';
export { FormErrorSummary } from './components/form-error-summary/form-error-summary';

// ── Layout / navigation ────────────────────────────────────────────
export { PageLayout } from './components/page-layout/page-layout';
export { BackLink } from './components/back-link/back-link';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './components/tabs/tabs';
export { SetupStepper } from './components/setup-stepper/setup-stepper';

// ── Overlays / popovers (Radix-wrapped) ────────────────────────────
export { CommandPalette, CommandPaletteTrigger } from './components/command-palette/command-palette';
export type { CommandPaletteProps, PaletteItem, PaletteGroup } from './components/command-palette/command-palette';
export { Dialog } from './components/dialog/dialog';
export { ConfirmDialog } from './components/confirm-dialog/confirm-dialog';
export { DropdownMenu } from './components/dropdown-menu/dropdown-menu';
export { Popover, PopoverTrigger, PopoverContent } from './components/popover/popover';
export type { PopoverProps } from './components/popover/popover';
export { Infotip } from './components/infotip/infotip';
export type { InfotipProps, InfotipDefinition } from './components/infotip/infotip';
export { Tooltip } from './components/tooltip/tooltip';

// ── Data surfaces ──────────────────────────────────────────────────
export { DataTable } from './components/data-table/data-table';
export type { DataTableColumn, DataTableCardView, DataTableHideBreakpoint } from './components/data-table/data-table';
export { KeyValueList } from './components/key-value-list/key-value-list';
export { RawPayloadPanel } from './components/raw-payload-panel/raw-payload-panel';
export { TimeDisplay } from './components/time-display/time-display';
export { MetricCard } from './components/metric-card/metric-card';
export { KpiCard, KpiGrid } from './components/kpi-card/kpi-card';
export type { KpiCardDensity, KpiGridProps } from './components/kpi-card/kpi-card';
export { DetailSection } from './components/detail-section/detail-section';
export type { DetailSectionProps, DetailSectionTone } from './components/detail-section/detail-section';

// ── Sales documents (#2535) ────────────────────────────────────────
export type { DocumentKind, DocumentKindGlyphProps } from './components/document-kind-glyph/document-kind-glyph';
export { DocumentHeadline } from './components/document-headline/document-headline';
export type { DocumentHeadlineProps, DocumentHeadlineTone } from './components/document-headline/document-headline';
export { DocumentLifecycle } from './components/document-lifecycle/document-lifecycle';

// ── Identity / labels ──────────────────────────────────────────────
export { EntityLabel, shortenId } from './components/entity-label/entity-label';
export { ProductThumbnail } from './components/product-thumbnail/product-thumbnail';
export { CopyableId } from './components/copyable-id/copyable-id';
export { CopyCode } from './components/copy-code/copy-code';
export { CopyButton, type CopyButtonProps } from './components/copy-button/copy-button';
export { DensityToggle, useDensity } from './components/density-toggle/density-toggle';
export type { Density } from './components/density-toggle/density-toggle';
export { FontSizeToggle, useFontSize } from './components/font-size-toggle/font-size-toggle';
export type { FontSize } from './components/font-size-toggle/font-size-toggle';

// ── Bulk-selection (#739, #1109) ────────────────────────────────────
export { BulkActionBar } from './components/bulk-action-bar/bulk-action-bar';
export type { BulkActionBarProps } from './components/bulk-action-bar/bulk-action-bar';
export { CheckboxCell } from './components/checkbox-cell/checkbox-cell';
export type { CheckboxCellProps } from './components/checkbox-cell/checkbox-cell';

// ── Disclosure (#1303) ───────────────────────────────────────────────
export { InlineDisclosure } from './components/inline-disclosure/inline-disclosure';
export type { InlineDisclosureProps } from './components/inline-disclosure/inline-disclosure';

// ── Access (#1993) ───────────────────────────────────────────────────
export { RichTextEditor } from './components/rich-text-editor/rich-text-editor';
export type { RichTextEditorHandle, RichTextEditorProps } from './components/rich-text-editor/rich-text-editor';
export { RichTextView } from './components/rich-text-view/rich-text-view';
export type { RichTextViewProps } from './components/rich-text-view/rich-text-view';
export { deriveRichTextProfile, byteLength, exceedsDescriptionCap } from './components/rich-text-profiles/rich-text-profiles';
export type { RichTextProfile } from './components/rich-text-profiles/rich-text-profiles';
export type { DescriptionFormat, DescriptionRewrite, RichTextMark } from './components/rich-text-types/rich-text.types';
export { MASTER_DESCRIPTION_FORMAT } from './components/rich-text-types/rich-text.types';

// ── QR verification code (#1579) ────────────────────────────
export { QrCode } from './components/qr-code/qr-code';
export type { QrCodeErrorCorrectionLevel } from './components/qr-code/qr-code';
export { LanguageFlag } from './components/language-flag/language-flag';
export { MotionProvider } from './components/motion-provider/motion-provider';

// ── Switch primitives (#4029) ───────────────────────────────
export { PeekButton } from './components/peek-button/peek-button';
export type { PeekButtonProps } from './components/peek-button/peek-button';
export { MotionPopover, useAnchoredPopover, anchoredPosition } from './components/motion-popover/motion-popover';
export { PopoverOnHover } from './components/popover-on-hover/popover-on-hover';
export type { PopoverOnHoverPanelApi, PopoverOnHoverProps, PopoverOnHoverTriggerProps } from './components/popover-on-hover/popover-on-hover';
export { IconWithOnHoverPopoverTooltip } from './components/icon-with-popover-tooltip/icon-with-popover-tooltip';
export { WarningPopoverTooltip } from './components/warning-popover-tooltip/warning-popover-tooltip';
export { NoteChip } from './components/note-chip/note-chip';
export type { NoteChipProps } from './components/note-chip/note-chip';
export type { WarningPopoverTooltipProps } from './components/warning-popover-tooltip/warning-popover-tooltip';
export { ErrorPopoverTooltip } from './components/error-popover-tooltip/error-popover-tooltip';
export type { ErrorPopoverTooltipProps } from './components/error-popover-tooltip/error-popover-tooltip';
export { PopoverCard } from './components/popover-card/popover-card';
export type { PopoverCardProps, PopoverCardTone } from './components/popover-card/popover-card';
export { WarningIcon, ErrorIcon, InfoIcon, TestRunIcon, TrashIcon, EnableIcon, RestOfWorldIcon, ChevronRightIcon, MoreIcon, LabelTagIcon, NoteIcon, PrinterIcon, TruckIcon, EditIcon, PlugIcon, SyncIcon, PauseIcon, PlayIcon, ArchiveIcon, SkippedIcon, BoltIcon, KeyIcon, EyeIcon, EyeOffIcon, CheckIcon } from './components/icons/icons';
export type { IconProps } from './components/icons/icons';
export { OptionList } from './components/option-list/option-list';
export type { OptionListItem, OptionListProps } from './components/option-list/option-list';
export { DescribedSelect } from './components/described-select/described-select';
export type { DescribedSelectOption, DescribedSelectProps } from './components/described-select/described-select';
export { SegmentedSwitch, SegmentedSwitchSizeValues } from './components/segmented-switch/segmented-switch';
export { SNAPPY_SPRING, THUMB_SPRING, ENTRANCE_GROUP, ENTRANCE_ITEM } from './components/motion-presets/motion-presets';
export { SettingsPageTemplate } from './components/settings-page-template/settings-page-template';
export type { SettingsPageSection, SettingsPageTemplateProps } from './components/settings-page-template/settings-page-template';
export { SettingsIndexList, SettingsIndexRow } from './components/settings-index-row/settings-index-row';
export { SettingsFactsBar } from './components/settings-facts-bar/settings-facts-bar';
export type { SettingsFact } from './components/settings-facts-bar/settings-facts-bar';
export { SettingsGlyph } from './components/settings-glyph/settings-glyph';
export type { SettingsGlyphName } from './components/settings-glyph/settings-glyph';
export type { SettingsIndexRowProps, SettingsRowAction } from './components/settings-index-row/settings-index-row';
export { SettingsPageFrame } from './components/settings-page-frame/settings-page-frame';
export type { SettingsPageFrameProps } from './components/settings-page-frame/settings-page-frame';
export { StatusCard, StatusCardBadge } from './components/status-card/status-card';
export type { StatusCardBadgeProps, StatusCardProps, StatusCardTone } from './components/status-card/status-card';
export { StageRail } from './components/stage-rail/stage-rail';
export type { StageRailProps, StageRailStep } from './components/stage-rail/stage-rail';
export { FactList } from './components/fact-list/fact-list';
export type { FactListProps, FactRow } from './components/fact-list/fact-list';
export { Accordion } from './components/accordion/accordion';
export type { AccordionProps } from './components/accordion/accordion';
export { Fold } from './components/fold/fold';
export type { FoldProps } from './components/fold/fold';
export { Callout } from './components/callout/callout';
export type { CalloutProps } from './components/callout/callout';
export { CardActions } from './components/card-actions/card-actions';
export type { CardAction, CardActionsProps, CardOverflowAction } from './components/card-actions/card-actions';
export { ProviderDetails } from './components/provider-details/provider-details';
export type { ProviderDetailsProps } from './components/provider-details/provider-details';
export { PlatformChip } from './components/platform-chip/platform-chip';
export type { PlatformChipProps } from './components/platform-chip/platform-chip';
// ── Pagination ─────────────────────────────────────────────────────
export { formatPaginatedTotal, ListPagination } from './components/list-pagination/list-pagination';
export type { ListPaginationProps, PaginatedTotalState } from './components/list-pagination/list-pagination';

// ── Hooks and shared types ─────────────────────────────────────────
export { COPY_CONFIRM_MS, useCopy } from './hooks/use-copy';
export type { UseCopyResult } from './hooks/use-copy';
export type { StructuredError, StructuredErrorTranslation } from './types/structured-error';

// ── Multi-line catalog entries ──────────────────────────────────────
export {
  FilterPanel,
  FilterPanelFooter,
  FilterGroup,
  FilterField,
  FilterRange,
} from './components/filter-panel/filter-panel';
export {
  DocumentKindGlyph,
  DOCUMENT_KIND_LABEL,
  NO_DOCUMENT_LABEL,
  useDocumentKindLabels,
} from './components/document-kind-glyph/document-kind-glyph';
export type {
  DocumentLifecycleProps,
  DocumentLifecycleStep,
  DocumentLifecycleStepState,
} from './components/document-lifecycle/document-lifecycle';
export type {
  MotionPopoverProps,
  AnchoredPopover,
  PopoverPlacement,
  PopoverAlign,
} from './components/motion-popover/motion-popover';
export type {
  IconWithOnHoverPopoverTooltipProps,
  IconTooltipTone,
} from './components/icon-with-popover-tooltip/icon-with-popover-tooltip';
export type {
  SegmentedSwitchLabels,
  SegmentedSwitchOption,
  SegmentedSwitchProps,
  SegmentedSwitchSize,
} from './components/segmented-switch/segmented-switch';

// ── Also used by the app (outside the curated catalog) ─────────────
export type { DataTableSort } from './components/data-table/data-table';
export { DensityPicker } from './components/density-toggle/density-toggle';
export { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from './components/dialog/dialog';
export { DropdownMenuAnimatedContent, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './components/dropdown-menu/dropdown-menu';
export { EmptyValue } from './components/empty-value/empty-value';
export type { InputProps } from './components/input/input';
export type { KeyValueItem } from './components/key-value-list/key-value-list';
export type { KpiCardTone } from './components/kpi-card/kpi-card';
export type { MetricCardTone } from './components/metric-card/metric-card';
export { MetricCardToneValues } from './components/metric-card/metric-card';
export { DURATION_PANEL, EASE_OUT } from './components/motion-presets/motion-presets';
export { PopoverClose } from './components/popover/popover';
export type { SelectProps } from './components/select/select';
export { SortField, SortStack, StaticSortLabel } from './components/sort-field/sort-field';
export { Sparkline } from './components/sparkline/sparkline';
export type { SparklineTone } from './components/sparkline/sparkline';
export { TooltipAnimatedContent, TooltipContent, TooltipProvider, TooltipTrigger } from './components/tooltip/tooltip';
export { useMediaQuery } from './hooks/use-media-query';
