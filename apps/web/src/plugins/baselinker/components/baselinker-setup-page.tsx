/**
 * Base Setup Page
 *
 * Page wrapper for the guided Base (BaseLinker) connection wizard.
 *
 * @module plugins/baselinker/components
 */
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageLayout } from '@openlinker/ui';
import { OMS_SETUP_RETURN_PATH, isFromOmsSetup } from '../../../features/connections';
import { useBaselinkerMessages } from '../messages';
import { BaselinkerSetupForm } from './baselinker-setup-form';

export function BaselinkerSetupPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const page = useBaselinkerMessages().setupPage;
  return (
    <PageLayout
      backTo={
        isFromOmsSetup(searchParams)
          ? { to: OMS_SETUP_RETURN_PATH, label: page.backToOmsSetup }
          : undefined
      }
      eyebrow={page.eyebrow}
      title={page.title}
      description={page.description}
      summary={
        <div className="toolbar__group">
          <span className="toolbar-chip">{page.chip}</span>
          <span className="toolbar-chip">{page.guidedSetup}</span>
        </div>
      }
    >
      <BaselinkerSetupForm />
    </PageLayout>
  );
}
