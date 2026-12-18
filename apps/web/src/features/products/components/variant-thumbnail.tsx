/**
 * A product or variant picture read through the API image proxy (#3587, #3915)
 *
 * Binds the shared authenticated thumbnail to the api client, so any surface
 * can show an image proxy path: a variant's `imageUrls[0]`, or a product's
 * `productImagePath(product)` on the product list and the peek header.
 *
 * @module apps/web/src/features/products/components
 */
import { useCallback, type ReactElement } from 'react';

import { useApiClient } from '../../../app/api/api-client-provider';
import {
  AuthenticatedThumbnail,
  type AuthenticatedThumbnailSize,
} from '../../../shared/ui/authenticated-thumbnail';

export interface VariantThumbnailProps {
  readonly src: string | null | undefined;
  readonly name: string;
  readonly size?: AuthenticatedThumbnailSize;
  readonly dimmed?: boolean;
  readonly testId?: string;
}

export function VariantThumbnail({
  src,
  name,
  size = 'sm',
  dimmed,
  testId,
}: VariantThumbnailProps): ReactElement {
  const apiClient = useApiClient();
  const fetchImage = useCallback((path: string) => apiClient.requestBlob(path), [apiClient]);
  return (
    <AuthenticatedThumbnail
      src={src}
      name={name}
      size={size}
      dimmed={dimmed}
      fetchImage={fetchImage}
      testId={testId}
    />
  );
}
