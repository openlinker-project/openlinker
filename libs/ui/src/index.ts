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

// ── Controls ───────────────────────────────────────────────────────
export { Button } from './components/button/button';
export type { ButtonProps, ButtonTone } from './components/button/button';

// ── Lists ──────────────────────────────────────────────────────────
export { formatPaginatedTotal, ListPagination } from './components/list-pagination/list-pagination';
export type { ListPaginationProps, PaginatedTotalState } from './components/list-pagination/list-pagination';

// ── Hooks and shared types ─────────────────────────────────────────
export { COPY_CONFIRM_MS, useCopy } from './hooks/use-copy';
export type { UseCopyResult } from './hooks/use-copy';
export type { StructuredError, StructuredErrorTranslation } from './types/structured-error';
