/**
 * DHL Parcel Polska Setup Page
 *
 * Page wrapper for the guided DHL Parcel Polska connection wizard.
 *
 * @module plugins/dhl/components
 */
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OMS_SETUP_RETURN_PATH, isFromOmsSetup } from '../../../features/connections';
import { interpolate } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import { PageLayout } from '../../../shared/ui/page-layout';
import { DHL_PLATFORM_TYPE } from '../dhl-setup.schema';
import { useDhlMessages } from '../messages';
import { DhlSetupForm } from './dhl-setup-form';

export function DhlSetupPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const page = useDhlMessages().dhlSetupPage;
  const platform = usePlatform(DHL_PLATFORM_TYPE)?.displayName ?? page.fallbackPlatform;
  return (
    <PageLayout
      backTo={
        isFromOmsSetup(searchParams)
          ? { to: OMS_SETUP_RETURN_PATH, label: page.backToOmsSetup }
          : undefined
      }
      eyebrow={page.eyebrow}
      title={interpolate(page.title, { platform })}
      description={interpolate(page.description, { platform })}
      summary={
        <div className="toolbar__group">
          <span className="toolbar-chip">{page.chip}</span>
          <span className="toolbar-chip">{page.guidedSetup}</span>
        </div>
      }
    >
      <DhlSetupForm />
    </PageLayout>
  );
}
