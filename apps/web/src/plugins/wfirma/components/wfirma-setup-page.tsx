/**
 * wFirma Setup Page
 *
 * @module plugins/wfirma/components
 */
import type { ReactElement } from 'react';
import { PageLayout } from '@openlinker/ui';
import { useWfirmaMessages } from '../messages';
import { WfirmaSetupForm } from './wfirma-setup-form';

export function WfirmaSetupPage(): ReactElement {
  const copy = useWfirmaMessages().setupPage;
  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      summary={
        <div className="toolbar__group">
          <span className="toolbar-chip">{copy.chips.keys}</span>
          <span className="toolbar-chip">{copy.chips.guided}</span>
        </div>
      }
    >
      <WfirmaSetupForm />
    </PageLayout>
  );
}
