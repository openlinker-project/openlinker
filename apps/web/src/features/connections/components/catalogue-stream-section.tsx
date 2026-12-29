/**
 * CatalogueStreamSection (#4710)
 *
 * The setting behind `config.catalogueStream`: whether this shop gets the products of its
 * linked catalogue without anybody publishing them, and the state a new product starts in.
 *
 * It can always be turned off. It can be turned on only with a linked catalogue, because
 * the server refuses the setting without one.
 *
 * Follows the `FulfilmentOwnershipSection` ordering rule: `form.setValue` FIRST, then the
 * host's whole-object serializer, which reads the form state.
 *
 * @module features/connections/components
 */
import { useId, type ReactElement } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { SegmentedControl } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import type { CatalogueStreamSetting } from '../lib/catalogue-stream';
import type { EditConnectionFormValues } from './edit-connection.schema';

export interface CatalogueStreamSectionProps {
  form: UseFormReturn<EditConnectionFormValues>;
  /** When false, raw JSON is unparseable - the controls are disabled (divergence gate). */
  configIsParseable: boolean;
  /** Host whole-object serializer; called AFTER setValue. */
  syncCatalogueStreamToJson: () => void;
}

export function CatalogueStreamSection({
  form,
  configIsParseable,
  syncCatalogueStreamToJson,
}: CatalogueStreamSectionProps): ReactElement {
  const copy = useMessages('connections').catalogueStreamSection;
  const labelId = useId();
  const setting = form.watch('catalogueStream') ?? { enabled: false, status: 'published' };
  const hasCatalogue = Boolean(form.watch('masterCatalogConnectionId'));
  const locked = !configIsParseable || (!setting.enabled && !hasCatalogue);

  function change(patch: Partial<CatalogueStreamSetting>): void {
    form.setValue('catalogueStream', { ...setting, ...patch }, { shouldDirty: true });
    syncCatalogueStreamToJson();
  }

  return (
    <section className="rate-limit-section" data-testid="catalogue-stream-section">
      <h3 className="rate-limit-section__title">{copy.heading}</h3>
      <p className="muted-text">{copy.description}</p>
      <label className="rate-limit-section__toggle">
        <input
          type="checkbox"
          checked={setting.enabled}
          disabled={locked}
          onChange={(event) => change({ enabled: event.target.checked })}
        />
        <span>{copy.toggle}</span>
      </label>
      {hasCatalogue ? null : <p className="rate-limit-section__help">{copy.needsCatalog}</p>}
      {setting.enabled ? (
        <div className="catalogue-stream-section__status">
          <span id={labelId}>{copy.newProducts}</span>
          <SegmentedControl
            aria-labelledby={labelId}
            value={setting.status}
            onChange={(status) => change({ status })}
            options={[
              { value: 'published', label: copy.published, disabled: !configIsParseable },
              { value: 'draft', label: copy.draft, disabled: !configIsParseable },
            ]}
          />
        </div>
      ) : null}
      <p className="rate-limit-section__help">{copy.help}</p>
    </section>
  );
}
