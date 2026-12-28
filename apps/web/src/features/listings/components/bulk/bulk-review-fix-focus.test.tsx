/**
 * Where Fix on a Review cause opens the editor
 *
 * Drives the real Review step and editor together: the target travels from the
 * chip through both to a control in the form, so a stub would hide the defect.
 */
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import type { Connection } from '../../../connections';
import type { Product, ProductVariant } from '../../../products';
import type { CategoryParameter } from '../../api/listings.types';
import { useCategoryParametersQuery } from '../../hooks/use-category-parameters-query';
import {
  empikOfferValidation,
  EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER,
  EMPIK_CARD_MISSING_PARAMETERS_BLOCKER,
  EMPIK_CARD_NO_IMAGE_BLOCKER,
} from '../empik/empik-offer-validation';
import { BulkReviewStep } from './bulk-review-step';
import type { BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';

const PRODUCER = 'Producent(600)';

const connection = {
  id: 'conn_empik',
  name: 'My Empik',
  platformType: 'empik',
  status: 'active',
  config: {},
  credentialsBacked: true,
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager', 'EanCategoryMatcher', 'CategoryBrowser'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Connection;

const config: BulkWizardConfig = {
  connectionId: connection.id,
  platformParams: {},
  currency: 'PLN',
  pricingPolicy: { mode: 'use-master' },
  stockPolicy: { mode: 'use-master' },
  publishImmediately: true,
  generateDescription: false,
};

const producer = {
  id: '600',
  name: PRODUCER,
  type: 'string',
  required: true,
  restrictions: {},
  section: 'product',
} as unknown as CategoryParameter;

function variantRow(blocker: string): BulkVariantRow {
  const id = 'var_1';
  const ean = '5901520000059';
  const attributes = {};
  return {
    variantId: id,
    variant: {
      id,
      productId: 'prod_1',
      sku: id,
      attributes,
      ean,
      gtin: null,
      price: 39,
    } as unknown as ProductVariant,
    ean,
    distinguishingAttributes: attributes,
    masterStock: 10,
    masterPrice: 39,
    masterCurrency: 'PLN',
    included: true,
    blockers: [blocker],
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: null,
    resolutionMethod: null,
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: [],
    override: {},
  };
}

/** The wizard reads the category schema to judge the row, so Review opens with it cached. */
function WithCategorySchema({ children }: { children: ReactNode }): ReactElement | null {
  const { data } = useCategoryParametersQuery(connection.id, 'cat-1');
  return data ? <>{children}</> : null;
}

function renderReview(blocker: string, images: string[]): void {
  const variants = [variantRow(blocker)];
  const row: BulkWizardRow = {
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'Zestaw', images } as unknown as Product,
    primaryVariant: variants[0].variant,
    variants,
    blockers: [],
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: 39,
    masterStock: null,
    masterCurrency: 'PLN',
    categoryCandidates: [],
    override: {},
  };
  renderWithProviders(
    <WithCategorySchema>
      <BulkReviewStep
        rows={[row]}
        connection={connection}
        config={config}
        paramsResolving={false}
        platformBlockerChips={[...empikOfferValidation.blockers]}
        batchIssues={[]}
        canBrowseCategories
        demoReadOnly={false}
        alreadyListedVariantIds={new Set<string>()}
        destinationName="Empik"
        onSetVariantIncluded={vi.fn()}
        onSetProductIncluded={vi.fn()}
        onSaveEditor={vi.fn()}
        onApproveAll={vi.fn()}
        onBack={vi.fn()}
      />
    </WithCategorySchema>,
    {
      apiClient: createMockApiClient({
        listings: { getCategoryParameters: vi.fn().mockResolvedValue({ parameters: [producer] }) },
      }),
    }
  );
}

async function clickFix(): Promise<void> {
  fireEvent.focus((await screen.findAllByRole('button', { name: /^1 error stops this offer/ }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: /^Fix: / }));
}

describe('Fix on a Review cause', () => {
  it('should focus the first image, not its remove button that shows only on hover', async () => {
    renderReview(EMPIK_CARD_IMAGE_NOT_PUBLIC_BLOCKER, ['http://localhost:8080/a.jpg']);

    await clickFix();

    const image = await screen.findByRole('button', { name: 'Zoom image' });
    await waitFor(() => {
      expect(image).toHaveFocus();
    });
  });

  it('should focus Add image when the offer has no image', async () => {
    renderReview(EMPIK_CARD_NO_IMAGE_BLOCKER, []);

    await clickFix();

    const add = await screen.findByRole('button', { name: 'Add image' });
    await waitFor(() => {
      expect(add).toHaveFocus();
    });
  });

  it('should focus the first empty parameter when card details are missing', async () => {
    renderReview(EMPIK_CARD_MISSING_PARAMETERS_BLOCKER, ['https://example.com/a.jpg']);

    await clickFix();

    const field = await screen.findByLabelText(PRODUCER);
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });
});
