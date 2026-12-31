/**
 * Sales space Tags
 *
 * Whose connection a chip shows: the sales space's name and colour. Provided once by
 * the application shell, so a list of chips asks for nothing. Without the
 * provider, and for a contract many sales spaces share, a chip keeps the platform's
 * colour.
 *
 * @module features/connections/lib
 */
import { createContext, useContext, type CSSProperties } from 'react';

export interface SalesSpaceTag {
  name: string;
  style: CSSProperties;
}

/** By connection id. */
export const SalesSpaceTagsContext = createContext<ReadonlyMap<string, SalesSpaceTag>>(new Map());

export const useSalesSpaceTag = (connectionId: string): SalesSpaceTag | undefined =>
  useContext(SalesSpaceTagsContext).get(connectionId);
