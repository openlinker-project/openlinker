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
import { Link } from 'react-router-dom';
import { Alert, SegmentedControl } from '@openlinker/ui';
import { renderRich, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useShopProductLinksQuery } from '../hooks/use-shop-product-links-query';
import type { CatalogueStreamSetting } from '../lib/catalogue-stream';
import type { EditConnectionFormValues } from './edit-connection.schema';

export interface CatalogueStreamSectionProps {
  connectionId: string;
  form: UseFormReturn<EditConnectionFormValues>;
  /** When false, raw JSON is unparseable - the controls are disabled (divergence gate). */
  configIsParseable: boolean;
  /** Host whole-object serializer; called AFTER setValue. */
  syncCatalogueStreamToJson: () => void;
}

export function CatalogueStreamSection({
  connectionId,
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
      {setting.enabled ? <UnlinkedProductsWarning connectionId={connectionId} /> : null}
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

/**
 * Products that are in the shop already and not linked would be sent as new ones (#4729).
 * Says so before the setting is saved. Silent while the answer is not known.
 */
function UnlinkedProductsWarning({ connectionId }: { connectionId: string }): ReactElement | null {
  const copy = useMessages('connections').catalogueStreamSection;
  const format = useFormat();
  const plural = usePlural();
  const { data } = useShopProductLinksQuery(connectionId);

  if (!data || data.blocker === 'shop-not-supported') {
    return null;
  }
  const waiting = data.counts.suggested;
  const isKnown = data.check?.phase === 'linking' || data.check?.phase === 'ready';
  if (isKnown && waiting === 0) {
    return null;
  }
  const text = isKnown
    ? plural(waiting, copy.pairsWaiting, { n: format.number(waiting) })
    : copy.notChecked;
  return (
    <Alert tone="warning">
      {renderRich(text, {
        link: (label) => <Link to={`/connections/${connectionId}?tab=products`}>{label}</Link>,
      })}
    </Alert>
  );
}
