/**
 * Return Photos Card (#4624 E7)
 *
 * The photos taken while the parcel was checked, on the return page. Read
 * through the API with the session, so each picture is fetched authenticated.
 * Renders nothing while there are none, so a return checked without photos
 * shows no empty section.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useCallback, type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { useAuthenticatedImage } from '../../../../shared/hooks/use-authenticated-image';
import { useMessages } from '../../../../shared/i18n';

export function ReturnPhotosCard({ returnId }: { returnId: string }): ReactElement | null {
  const copy = useMessages('returns').page2.photos;
  const api = useApiClient().returnReceive;
  const photos = useQuery({ queryKey: ['returns', 'photos', returnId], queryFn: () => api.photos(returnId) });
  if (!photos.data || photos.data.length === 0) return null;
  return (
    <section className="rv-card rv-sec" aria-labelledby="rv-photos-title">
      <h2 id="rv-photos-title">{copy.title}</h2>
      <ul className="rv-photos">
        {photos.data.map((p) => (
          <li key={p.id}>
            <Photo path={`/returns/${encodeURIComponent(returnId)}/photos/${encodeURIComponent(p.id)}`} alt={copy.alt} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Photo({ path, alt }: { path: string; alt: string }): ReactElement {
  const api = useApiClient();
  const fetchImage = useCallback((p: string) => api.requestBlob(p), [api]);
  const image = useAuthenticatedImage(path, fetchImage, 'openlinker');
  return image.status === 'ready' ? <img src={image.objectUrl} alt={alt} /> : <span className="rv-photos__empty" aria-hidden="true" />;
}
