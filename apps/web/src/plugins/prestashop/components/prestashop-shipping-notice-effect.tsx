/**
 * PrestaShop shipping-notice effect (#4465)
 *
 * PrestaShop moves the order to the status chosen in the connection's order
 * status mapping, so the line points there instead of naming a status.
 *
 * @module plugins/prestashop/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import type { ShippingNoticeEffectProps } from '../../../shared/plugins';
import { usePrestashopMessages } from '../messages';

export function PrestashopShippingNoticeEffect({ connection, EffectLine }: ShippingNoticeEffectProps): ReactElement {
  const copy = usePrestashopMessages().plugin;
  return (
    <EffectLine
      effect={copy.shippingNoticeEffect}
      action={<Link to={`/connections/${connection.id}/mappings`}>{copy.shippingNoticeMappingLink}</Link>}
    />
  );
}
