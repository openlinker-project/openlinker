/**
 * New Connection Page
 *
 * A connection is added on the connections page, so this address leads there.
 * Only the packing setup still gets the platform picker: its Shipping step
 * needs the way back that the picker and the carrier wizards carry (#3958).
 */
import type { ReactElement } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { PlatformPicker } from '../../features/connections/components/platform-picker';
import { useMessages } from '../../shared/i18n';
import {
  OMS_SETUP_RETURN_PATH,
  isFromOmsSetup,
} from '../../features/connections/lib/oms-setup-return';
import { PageLayout } from '@openlinker/ui';

export function NewConnectionPage(): ReactElement {
  const copy = useMessages('connections');
  const page = copy.newConnectionPage;
  const [searchParams] = useSearchParams();
  const shippingCopy = copy.shipping;
  if (!isFromOmsSetup(searchParams)) return <Navigate to="/connections?add=all" replace />;
  return (
    <PageLayout
      backTo={{ to: OMS_SETUP_RETURN_PATH, label: shippingCopy.backToOmsSetup }}
      eyebrow={copy.setup.eyebrow}
      title={page.title}
      description={page.description}
      summary={
        <div className="toolbar__group">
          <span className="toolbar-chip">{copy.setup.guidedSetup}</span>
          <span className="toolbar-chip">{page.wizardsChip}</span>
        </div>
      }
    >
      <PlatformPicker />
    </PageLayout>
  );
}
