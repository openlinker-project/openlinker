/**
 * Printing a document at the bench (#2418)
 *
 * The implementation moved to `shared/lib/print-blob.ts` (#4322) so the order
 * detail can print too; this re-export keeps the bench's imports where they were.
 *
 * @module apps/web/src/features/bench/lib
 */
export { printBlob } from '../../../shared/lib/print-blob';
