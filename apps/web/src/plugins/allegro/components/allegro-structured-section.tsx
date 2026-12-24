/**
 * Allegro Structured Section (#4624 E2)
 *
 * The one plugin-owned structured input on an Allegro connection: whether a
 * refund confirmed in OpenLinker is sent to Allegro (`config.refundsEnabled`).
 *
 * @module plugins/allegro/components
 */
import type { ReactElement } from 'react';
import { Alert } from '@openlinker/ui';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { useAllegroMessages } from '../messages';

export function AllegroStructuredSection({
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const copy = useAllegroMessages().allegroStructuredSection;
  const refundsOn = form.watch('allegroRefundsEnabled') === 'true';
  return (
    <>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={refundsOn}
          disabled={!configIsParseable}
          onChange={(event) =>
            syncStructuredToJson('allegroRefundsEnabled', event.target.checked ? 'true' : '')
          }
        />
        <span>
          {copy.refunds.label}
          <small className="text-muted" style={{ display: 'block' }}>
            {copy.refunds.description}
          </small>
        </span>
      </label>
      {refundsOn ? (
        <Alert tone="warning" density="compact">
          {copy.refunds.warning}
        </Alert>
      ) : null}
    </>
  );
}
