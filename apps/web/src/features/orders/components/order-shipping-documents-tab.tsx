/**
 * Order "Shipping and documents" tab (#4380)
 *
 * The label and the sales document of one order side by side: column 1 is the
 * shipment (the label card, `variant="panel"`, mounted by `OrderShipmentPanel`),
 * column 2 the sales document (`SalesDocumentPanel`) with the two document
 * badges. Below them the shipping-notice section, then the buyer emails, full
 * width. One column on a phone, shipment first.
 *
 * Each panel owns its own loading and error states, so one failing never hides
 * the other. The `#shipment` and `#invoicing` anchors stay on the two columns:
 * the orders and shipments lists deep-link to them.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';

export function OrderShippingDocumentsTab({
  shipment,
  document,
  notice,
  buyerEmails,
}: {
  /** The shipment column body (the label card). */
  shipment: ReactNode;
  /** The sales-document column body (the document card and its badges). */
  document: ReactNode;
  /** The shipping-notice section, or `null` when it is hidden. */
  notice: ReactNode;
  buyerEmails: ReactNode;
}): ReactElement {
  const copy = useMessages('orders').orderShippingDocuments;
  return (
    <>
      <div className="order-ship-docs">
        <section id="shipment" tabIndex={-1} className="order-ship-docs__col" aria-label={copy.shipment}>
          <h2 className="order-ship-docs__h">{copy.shipment}</h2>
          {shipment}
        </section>
        <section id="invoicing" tabIndex={-1} className="order-ship-docs__col" aria-label={copy.document}>
          <h2 className="order-ship-docs__h">{copy.document}</h2>
          {document}
        </section>
      </div>
      {notice}
      {buyerEmails}
    </>
  );
}
