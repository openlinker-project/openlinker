/**
 * Fix on a warning that names one category parameter (#4636)
 *
 * Drives the real Review step, editor and parameters step together: the target
 * travels from the chip through three components to a field that sits inside a
 * collapsed section, so a stub anywhere would hide the defect.
 */
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import type { OfferBlockerDescriptor } from '../../../../shared/plugins';
import type { Connection } from '../../../connections';
import type { Product, ProductVariant } from '../../../products';
import type { CategoryParameter } from '../../api/listings.types';
import { useCategoryParametersQuery } from '../../hooks/use-category-parameters-query';
import {
  empikOfferValidation,
  EMPIK_CARD_PACK_QUANTITY_NOTICE,
} from '../empik/empik-offer-validation';
import { BulkReviewStep } from './bulk-review-step';
import type { BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';

const PRODUCER = 'Producent(600)';
const PACK_QUANTITY = 'Liczba sztuk w opakowaniu';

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

function parameter(id: string, name: string, required: boolean): CategoryParameter {
  return {
    id,
    name,
    type: 'string',
    required,
    restrictions: {},
    section: 'product',
  } as unknown as CategoryParameter;
}

const producer = parameter('600', PRODUCER, true);
const packQuantity = parameter('2039', PACK_QUANTITY, false);

function variantRow(size: string, ean: string): BulkVariantRow {
  const id = `var_${size}`;
  const attributes = { Rozmiar: size };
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
    blockers: [EMPIK_CARD_PACK_QUANTITY_NOTICE],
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

function renderReview(
  parameters: CategoryParameter[],
  variants: BulkVariantRow[],
  chips: readonly OfferBlockerDescriptor[] = empikOfferValidation.blockers
): void {
  const row: BulkWizardRow = {
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'Zestaw', images: ['a.jpg'] } as unknown as Product,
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
        platformBlockerChips={[...chips]}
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
        listings: { getCategoryParameters: vi.fn().mockResolvedValue({ parameters }) },
      }),
    }
  );
}

async function clickFix(markIndex = 0): Promise<void> {
  fireEvent.focus((await screen.findAllByRole('button', { name: /^1 thing to check/ }))[markIndex]);
  fireEvent.click(await screen.findByRole('button', { name: /^Fix: / }));
}

const simple = [variantRow('S', '5901520000059')];

describe('Fix on a warning that names a category parameter (#4636)', () => {
  it('should open the optional fields and focus the named one', async () => {
    renderReview([producer, packQuantity], simple);

    await clickFix();

    const field = await screen.findByLabelText(PACK_QUANTITY);
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(field.closest('details')).toHaveAttribute('open');
  });

  it('should focus the named field of the variant the warning is on', async () => {
    renderReview(
      [producer, packQuantity],
      [variantRow('S', '5901520000059'), variantRow('M', '5900531001130')]
    );
    fireEvent.click((await screen.findAllByRole('button', { name: 'Expand Zestaw variants' }))[0]);

    await clickFix(1);

    const field = await screen.findByLabelText(`${PACK_QUANTITY} for Rozmiar: M`);
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(field.closest('details')).toHaveAttribute('open');
  });

  it('should fall back to the section when the category does not have the parameter', async () => {
    renderReview([producer], simple);

    await clickFix();

    const field = await screen.findByLabelText(PRODUCER);
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });

  it('should keep focusing the section for a warning that names no parameter', async () => {
    renderReview(
      [producer, packQuantity],
      simple,
      empikOfferValidation.blockers.map(({ id, tone, label, advisory, field, describe: copy }) => ({
        id,
        tone,
        label,
        advisory,
        field,
        describe: copy,
      }))
    );

    await clickFix();

    const field = await screen.findByLabelText(PRODUCER);
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(screen.getByLabelText(PACK_QUANTITY).closest('details')).not.toHaveAttribute('open');
  });
});
