/**
 * UnmappedAttributesSection (#4711)
 *
 * The one checkbox behind `config.sendUnmappedAttributes`: whether this shop gets
 * the product attributes that have no mapping and no rule, under their own names.
 * Rendered only for a connection products are published to (`ProductPublisher`),
 * because nothing else reads the setting.
 *
 * It lives on the edit page and not on the Mappings page, which has no tabs for a
 * shop that is not paired with a marketplace.
 *
 * Follows the `FulfilmentOwnershipSection` ordering rule: `form.setValue` FIRST,
 * then the host's whole-object serializer, which reads the form state.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { useMessages } from '../../../shared/i18n';
import type { EditConnectionFormValues } from './edit-connection.schema';

export interface UnmappedAttributesSectionProps {
  form: UseFormReturn<EditConnectionFormValues>;
  /** When false, raw JSON is unparseable - the checkbox is disabled (divergence gate). */
  configIsParseable: boolean;
  /** Host whole-object serializer; called AFTER setValue. */
  syncUnmappedAttributesToJson: () => void;
}

export function UnmappedAttributesSection({
  form,
  configIsParseable,
  syncUnmappedAttributesToJson,
}: UnmappedAttributesSectionProps): ReactElement {
  const copy = useMessages('connections').unmappedAttributesSection;

  return (
    <section className="rate-limit-section" data-testid="unmapped-attributes-section">
      <h3 className="rate-limit-section__title">{copy.heading}</h3>
      <p className="muted-text">{copy.description}</p>
      <label className="rate-limit-section__toggle">
        <input
          type="checkbox"
          checked={form.watch('sendUnmappedAttributes') === true}
          disabled={!configIsParseable}
          onChange={(event) => {
            form.setValue('sendUnmappedAttributes', event.target.checked, { shouldDirty: true });
            syncUnmappedAttributesToJson();
          }}
        />
        <span>{copy.toggle}</span>
      </label>
      <p className="rate-limit-section__help">{copy.help}</p>
    </section>
  );
}
