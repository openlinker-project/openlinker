/**
 * DocumentEmailSection (#4768)
 *
 * One choice behind `config.documentEmailToBuyer`: when this channel cannot
 * hold an issued sales document, should OpenLinker email it to the buyer?
 * "Automatic" (`null`) lets the channel decide: on when its order email
 * reaches the buyer. A channel that takes uploads never reads the setting, and
 * the copy says so.
 *
 * Follows the `FulfilmentOwnershipSection` ordering rule: `form.setValue` FIRST,
 * then the host's whole-object serializer, which reads the form state.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { Select } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import {
  DocumentEmailToBuyerChoiceValues,
  fromDocumentEmailToBuyerChoice,
  toDocumentEmailToBuyerChoice,
  type DocumentEmailToBuyerChoice,
} from '../lib/document-email-to-buyer';
import type { EditConnectionFormValues } from './edit-connection.schema';

export interface DocumentEmailSectionProps {
  connectionId: string;
  form: UseFormReturn<EditConnectionFormValues>;
  /** When false, raw JSON is unparseable - the control is disabled (divergence gate). */
  configIsParseable: boolean;
  /** Host whole-object serializer; called AFTER setValue. */
  syncDocumentEmailToJson: () => void;
}

export function DocumentEmailSection({
  connectionId,
  form,
  configIsParseable,
  syncDocumentEmailToJson,
}: DocumentEmailSectionProps): ReactElement {
  const copy = useMessages('connections').documentEmailSection;
  const choice = toDocumentEmailToBuyerChoice(form.watch('documentEmailToBuyer'));
  const selectId = `document-email-to-buyer-${connectionId}`;

  const handleChange = (next: DocumentEmailToBuyerChoice): void => {
    form.setValue('documentEmailToBuyer', fromDocumentEmailToBuyerChoice(next), {
      shouldDirty: true,
    });
    syncDocumentEmailToJson();
  };

  return (
    <section className="rate-limit-section" data-testid="document-email-section">
      <h3 className="rate-limit-section__title">{copy.heading}</h3>
      <p className="muted-text">{copy.description}</p>
      <label htmlFor={selectId}>{copy.label}</label>
      <Select
        id={selectId}
        value={choice}
        disabled={!configIsParseable}
        data-testid="document-email-select"
        onChange={(event) => handleChange(event.target.value as DocumentEmailToBuyerChoice)}
      >
        {DocumentEmailToBuyerChoiceValues.map((value) => (
          <option key={value} value={value}>
            {copy.options[value]}
          </option>
        ))}
      </Select>
      <p className="rate-limit-section__help">{copy.uploads}</p>
      <p className="rate-limit-section__help">{copy.once}</p>
    </section>
  );
}
