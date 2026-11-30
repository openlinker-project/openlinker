/**
 * LabelPreview
 *
 * The picture of a parcel's label that a packer sees before sticking it on the
 * box (#4332). It SHOWS the label and never prints it: the bytes come from the
 * preview route, which does not mark the label printed.
 *
 * One fixed slot serves every state (loading, picture, the carrier's PDF sheet,
 * an error), so nothing moves when the bytes arrive. A picture renders as an
 * `<img>`; a PDF, or any answer this build cannot draw, renders the placeholder
 * sheet with the tracking number, which is also what a failed fetch shows: the
 * sheet is honest ("this is the carrier's label") and never claims a picture it
 * does not have.
 *
 * The component fetches nothing: the host passes the blob (the bench reads it
 * with `useBenchLabelPreviewQuery`). The object URL it creates is revoked when
 * the blob changes or the component unmounts.
 *
 * @module apps/web/src/features/shipments/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import { LabelTagIcon } from '../../../shared/ui';

export interface LabelPreviewProps {
  /** The label bytes; `null` while none are in hand. */
  blob: Blob | null;
  loading: boolean;
  error: boolean;
  /** Carrier name, for the picture's alt text. */
  carrier: string;
  tracking: string;
  className?: string;
}

function isImage(blob: Blob): boolean {
  return blob.type.startsWith('image/');
}

export function LabelPreview(props: LabelPreviewProps): ReactElement {
  const copy = useMessages('shipments').labelCard.preview;
  const { blob } = props;
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (blob === null || !isImage(blob)) {
      setUrl(null);
      return undefined;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
    };
  }, [blob]);

  const className = ['label-preview', props.className].filter(Boolean).join(' ');

  if (props.loading && blob === null) {
    return (
      <div className={className} aria-busy="true" data-testid="label-preview">
        <div className="label-preview__sheet label-preview__sheet--wait">
          <span className="label-preview__skeleton" aria-hidden="true">
            <i className="label-preview__sk-top" />
            <i className="label-preview__sk-bars" />
            <i className="label-preview__sk-lines" />
            <i className="label-preview__sk-foot" />
          </span>
          <small className="label-preview__note">{copy.loading}</small>
        </div>
      </div>
    );
  }

  if (!props.error && url !== null) {
    return (
      <div className={className} data-testid="label-preview">
        <img
          className="label-preview__img"
          src={url}
          alt={interpolate(copy.alt, { carrier: props.carrier, tracking: props.tracking })}
        />
      </div>
    );
  }

  return (
    <div className={className} data-testid="label-preview">
      <div className="label-preview__sheet">
        <span className="label-preview__pdf">
          <span className="label-preview__pdf-sheet">
            <LabelTagIcon size={18} />
            {copy.pdfSheet}
          </span>
          <code>{props.tracking}</code>
        </span>
      </div>
    </div>
  );
}
