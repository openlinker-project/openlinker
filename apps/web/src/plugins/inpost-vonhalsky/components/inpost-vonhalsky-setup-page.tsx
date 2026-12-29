/**
 * InPost Von Halsky setup page
 *
 * Page wrapper for the guided setup form.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import type { ReactElement } from 'react';
import { PageLayout } from '@openlinker/ui';
import { useVonHalskyMessages } from '../messages';
import { VonHalskySetupForm } from './inpost-vonhalsky-setup-form';

export function VonHalskySetupPage(): ReactElement {
  const page = useVonHalskyMessages().setupPage;
  return (
    <PageLayout eyebrow={page.eyebrow} title={page.title} description={page.description}>
      <VonHalskySetupForm />
    </PageLayout>
  );
}
