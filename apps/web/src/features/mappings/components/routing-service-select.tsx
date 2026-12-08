/**
 * RoutingServiceSelect (#4501)
 *
 * The carrier-service picker under a routing rule whose processor is a
 * shipping broker. A broker connection sells several carrier services, so the
 * rule can name the one its labels are bought for (`providerServiceId`, #4497);
 * leaving it empty means the connection's own default service.
 *
 * Gated by the catalog itself: a connection without one answers 422 and the
 * picker renders nothing. Any other failure says so, because the rule's saved
 * choice is still sent back on save and the operator should know why it is
 * not shown.
 *
 * @module apps/web/src/features/mappings/components
 */
import type { ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import { Select } from '../../../shared/ui/select';
import {
  getCarrierDisplayName,
  isShippingServiceCatalogUnsupported,
  useShippingServicesQuery,
} from '../../shipments';

interface RoutingServiceSelectProps {
  connectionId: string;
  methodLabel: string;
  /** The chosen service id; `''` for the connection's default service. */
  value: string;
  onChange: (serviceId: string) => void;
}

export function RoutingServiceSelect({
  connectionId,
  methodLabel,
  value,
  onChange,
}: RoutingServiceSelectProps): ReactElement | null {
  const copy = useMessages('mappings').routingRulesPanel.service;
  const servicesQuery = useShippingServicesQuery(connectionId);

  if (servicesQuery.isError) {
    if (isShippingServiceCatalogUnsupported(servicesQuery.error)) return null;
    return <span className="muted-text routing-route-cell__service-note">{copy.loadFailed}</span>;
  }
  const services = servicesQuery.data;
  if (services === undefined || services.length === 0) return null;

  const stale = value !== '' && !services.some((s) => s.id === value);

  return (
    <Select
      aria-label={interpolate(copy.selectLabel, { method: methodLabel })}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      <option value="">{copy.connectionDefault}</option>
      {services.map((service) => {
        const carrier = getCarrierDisplayName(service.carrier);
        const label =
          carrier !== null && !service.name.includes(carrier)
            ? interpolate(copy.option, { carrier, name: service.name })
            : service.name;
        return (
          <option key={service.id} value={service.id}>
            {label}
          </option>
        );
      })}
      {stale ? <option value={value}>{interpolate(copy.unavailable, { id: value })}</option> : null}
    </Select>
  );
}
