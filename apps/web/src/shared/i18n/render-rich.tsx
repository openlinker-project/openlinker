/**
 * Rich-text rendering for translated copy lives in @openlinker/ui, which the
 * shared components use too; the app re-exports it so its own copy keeps one
 * implementation.
 */
export { renderRich, type RichParts } from '@openlinker/ui';
