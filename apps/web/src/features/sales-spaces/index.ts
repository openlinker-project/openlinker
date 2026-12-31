/**
 * Sales spaces and their connections (#4667) - public surface.
 *
 * The app shell reads it, so it carries nothing of the connections page: that
 * page takes its parts from their files.
 */
export { SalesSpaceTagsProvider } from './components/sales-space-tags-provider';
export { useSalesSpaceNames } from './hooks/use-sales-space-names';
export { useSalesSpaceName } from './hooks/use-sales-space-name';
export { useSalesSpacesQuery } from './hooks/use-sales-spaces-query';
