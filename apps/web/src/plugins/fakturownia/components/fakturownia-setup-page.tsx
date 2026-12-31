/**
 * Fakturownia Setup Page
 *
 * @module plugins/fakturownia/components
 */
import type { ReactElement } from 'react';
import { PageLayout } from '@openlinker/ui';
import { useFakturowniaMessages } from '../messages';
import { FakturowniaSetupForm } from './fakturownia-setup-form';

export function FakturowniaSetupPage(): ReactElement {
  const copy = useFakturowniaMessages().setupPage;
  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      summary={
        <div className="toolbar__group">
          <span className="toolbar-chip">{copy.chips.apiToken}</span>
          <span className="toolbar-chip">{copy.chips.guided}</span>
        </div>
      }
    >
      <FakturowniaSetupForm />
    </PageLayout>
  );
}
