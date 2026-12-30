/**
 * Firm Tags
 *
 * Whose connection a chip shows: the firm's name and colour. Provided once by
 * the application shell, so a list of chips asks for nothing. Without the
 * provider, and for a contract many firms share, a chip keeps the platform's
 * colour.
 *
 * @module features/connections/lib
 */
import { createContext, useContext, type CSSProperties } from 'react';

export interface FirmTag {
  name: string;
  style: CSSProperties;
}

/** By connection id. */
export const FirmTagsContext = createContext<ReadonlyMap<string, FirmTag>>(new Map());

export const useFirmTag = (connectionId: string): FirmTag | undefined =>
  useContext(FirmTagsContext).get(connectionId);
