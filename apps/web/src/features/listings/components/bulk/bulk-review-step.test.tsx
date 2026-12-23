/**
 * BulkReviewStep tests (#1741)
 *
 * Per-variant expandable review: tri-state parent include, per-variant chips,
 * include/exclude gating, and the canApprove ("Create offers") gate.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/test-utils';
import { BulkReviewStep } from './bulk-review-step';
import type { BulkRowBlocker, BulkVariantRow, BulkWizardConfig, BulkWizardRow } from './bulk-wizard.types';
import type { Product, ProductVariant } from '../../../products';
import type { Connection } from '../../../connections';

const connection: Connection = {
  id: 'conn_1',
  name: 'My Allegro',
  platformType: 'allegro',
  status: 'active',
  config: {},
  credentialsBacked: true,
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager', 'EanCategoryMatcher', 'CategoryBrowser'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Connection;

const config: BulkWizardConfig = {
  connectionId: 'conn_1',
  platformParams: {},
  currency: 'PLN',
  pricingPolicy: { mode: 'use-master' },
  stockPolicy: { mode: 'use-master' },
  publishImmediately: true,
  generateDescription: false,
};

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

/**
 * Build a DISTINCT, checksum-valid EAN-13 per variant id.
 *
 * Every variant used to share one hardcoded barcode, which the backend would
 * reject outright (`enforceIdentifierRules` throws `DuplicateBatchEanException`
 * when one identifier covers more than one included variant), and which the
 * batch-wide duplicate gate now blocks client-side too (#1934/F7). Deriving a
 * unique code per id keeps the fixture representative of a submittable batch.
 */
function eanFor(id: string): string {
  let seed = 0;
  for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) % 1_000_000;
  const body = `590${String(seed).padStart(9, '0')}`;
  let sum = 0;
  for (let i = body.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += Number(body[i]) * (pos % 2 === 0 ? 3 : 1);
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

function variantRow(id: string, blockers: BulkRowBlocker[] = [], over: Partial<BulkVariantRow> = {}): BulkVariantRow {
  const variant = {
    id,
    productId: 'prod_1',
    sku: id,
    attributes: { Rozmiar: id },
    ean: eanFor(id),
    gtin: null,
    price: 39,
  } as unknown as ProductVariant;
  return {
    variantId: id,
    variant,
    ean: variant.ean,
    distinguishingAttributes: variant.attributes,
    masterStock: 10,
    masterPrice: 39,
    masterCurrency: 'PLN',
    included: true,
    blockers,
    resolvedCategoryId: 'cat-1',
    resolvedProductCardId: 'card-1',
    resolutionMethod: 'auto_detect',
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: [],
    override: {},
    ...over,
  };
}

function makeRow(productId: string, variants: BulkVariantRow[]): BulkWizardRow {
  return {
    productId,
    product: { id: productId, name: 'Doniczka Terra', images: ['a.jpg'] } as unknown as Product,
    primaryVariant: variants[0]?.variant ?? null,
    variants,
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: 39,
    masterStock: null,
    masterCurrency: 'PLN',
    categoryCandidates: [],
    override: {},
  };
}

function baseProps() {
  return {
    connection,
    config,
    paramsResolving: false,
    platformBlockerChips: [],
    batchIssues: [],
    canBrowseCategories: true,
    demoReadOnly: false,
    alreadyListedVariantIds: new Set<string>(),
    destinationName: 'Test Marketplace',
    onSetVariantIncluded: vi.fn(),
    onSetProductIncluded: vi.fn(),
    onSaveEditor: vi.fn(),
    onApproveAll: vi.fn(),
    onBack: vi.fn(),
  };
}

describe('BulkReviewStep', () => {
  it('enables Create offers when every included variant is ready', () => {
    renderWithProviders(
      <BulkReviewStep rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2')])]} {...baseProps()} />,
    );
    // Rendered three times (desktop top-right + two mobile copies); assert all enabled.
    const create = screen.getAllByRole('button', { name: /Create offers \(2\)/ });
    expect(create.length).toBeGreaterThan(0);
    create.forEach((btn) => expect(btn).not.toBeDisabled());
  });

  it('disables Create offers when an included variant needs attention', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2', ['no-match'])])]}
        {...baseProps()}
      />,
    );
    screen
      .getAllByRole('button', { name: /Create offers \(1\)/ })
      .forEach((btn) => expect(btn).toBeDisabled());
  });

  it('says why Create offers is off while the category parameters load', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1')])]}
        {...baseProps()}
        paramsResolving
      />,
    );
    screen.getAllByRole('button', { name: /Create offers/ }).forEach((btn) => expect(btn).toBeDisabled());
    const banner = screen.getByTestId('bulk-review-readiness-banner');
    expect(banner).toHaveTextContent('Loading the category parameters from Test Marketplace.');
    expect(banner).not.toHaveTextContent('All included variants are ready.');
    expect(banner).not.toHaveClass('cx-note--ok');
    expect(screen.getAllByText('Loading category parameters from Test Marketplace...').length).toBeGreaterThan(0);
  });

  it('says why Create offers is off when no variant is switched on', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1', [], { included: false })])]}
        {...baseProps()}
      />,
    );
    screen.getAllByRole('button', { name: /Create offers/ }).forEach((btn) => expect(btn).toBeDisabled());
    expect(screen.getAllByText('No variant is switched on').length).toBeGreaterThan(0);
  });

  it('shows a checking state and holds Create offers while the bundle composition is unknown', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1', ['no-match'])])]}
        {...baseProps()}
        bundles={{
          bundles: new Map(),
          failedVariantIds: new Set(),
          componentImageCounts: new Map(),
          packQuantities: new Map(),
          isLoading: true,
          retry: vi.fn(),
        }}
      />,
    );
    expect(screen.getByTestId('bundle-checking-banner')).toBeInTheDocument();
    expect(screen.getByTestId('bundle-checking-chip')).toBeInTheDocument();
    expect(screen.queryByText('No catalog match')).not.toBeInTheDocument();
    screen.getAllByRole('button', { name: /Create offers/ }).forEach((btn) => expect(btn).toBeDisabled());
  });

  it('shows a checking state and holds Create offers while the rule preview has not answered (#4629)', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1')])]}
        {...baseProps()}
        projection={{
          byVariant: new Map(),
          failedVariantIds: new Set(),
          pendingVariantIds: new Set(['v1']),
          isLoading: true,
          retry: vi.fn(),
        }}
      />,
    );
    expect(screen.getByTestId('rules-checking-chip')).toBeInTheDocument();
    expect(screen.getAllByText(/Checking what the .* attribute rules fill/).length).toBeGreaterThan(0);
    screen.getAllByRole('button', { name: /Create offers/ }).forEach((btn) => expect(btn).toBeDisabled());
  });

  it('offers a retry when the bundle check failed', () => {
    const retry = vi.fn();
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1')])]}
        {...baseProps()}
        bundles={{
          bundles: new Map(),
          failedVariantIds: new Set(['v1']),
          componentImageCounts: new Map(),
          packQuantities: new Map(),
          isLoading: false,
          retry,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('tri-state parent toggle includes/excludes all variants', () => {
    const onSetProductIncluded = vi.fn();
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2')])]}
        {...baseProps()}
        onSetProductIncluded={onSetProductIncluded}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Include all Doniczka Terra variants/));
    expect(onSetProductIncluded).toHaveBeenCalledWith('prod_1', false);
  });

  it('shows a blocked row as an error mark with its count, not a row of chips (#4456)', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1', ['no-ean', 'no-master-price'])])]}
        {...baseProps()}
      />,
    );
    const mark = screen.getByRole('button', { name: /^2 errors stop this offer: / });
    expect(mark).toHaveTextContent('2');
    expect(screen.queryByText('need attention', { selector: '.bulk-chip' })).not.toBeInTheDocument();
  });

  it('lists every cause behind the mark, with a Fix that names the variant (#4456)', async () => {
    renderWithProviders(
      <BulkReviewStep rows={[makeRow('prod_1', [variantRow('v1', ['no-match'])])]} {...baseProps()} />,
    );
    fireEvent.focus(screen.getByRole('button', { name: /^1 error stops this offer: No catalog match$/i }));
    // The cause is a sentence in the panel, never the raw id, and its Fix names
    // the human variant label (#1741 review), not the ol_variant id.
    expect(await screen.findByText(/isn't in the Test Marketplace catalog/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^Fix: No catalog match - Rozmiar: v1\. / }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Category not set')).not.toBeInTheDocument();
  });

  it('labels the row action Fix while the row is blocked, Edit once it is ready (#4456)', () => {
    const { unmount } = renderWithProviders(
      <BulkReviewStep rows={[makeRow('prod_1', [variantRow('v1', ['no-ean'])])]} {...baseProps()} />,
    );
    expect(screen.getByRole('button', { name: 'Fix' })).toBeInTheDocument();
    unmount();
    renderWithProviders(
      <BulkReviewStep rows={[makeRow('prod_1', [variantRow('v1')])]} {...baseProps()} />,
    );
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('LOCKS the submit while a batch-level precondition is unmet (#2240 review)', () => {
    // Not a soft warning: the precondition is connection-wide and
    // deterministic, so no subset of this batch can succeed and a banner an
    // operator can read past would explain the wasted batch instead of
    // preventing it.
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2')])]}
        {...baseProps()}
        batchIssues={[
          {
            id: 'allegro:missing-seller-details',
            title: 'This connection is missing a responsible producer.',
            detail: 'Allegro requires them on every offer.',
          },
        ]}
      />,
    );

    for (const button of screen.getAllByRole('button', { name: /Create offers/ })) {
      expect(button).toBeDisabled();
    }
    // And the readiness line must not still claim every variant is ready.
    expect(screen.queryByText(/All included variants are ready/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/This connection is not set up to create offers yet/),
    ).toBeInTheDocument();
  });

  it('warns once for the batch when the platform reports an unmet precondition (#2240)', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2')])]}
        {...baseProps()}
        batchIssues={[
          {
            id: 'allegro:missing-seller-details',
            title: 'This connection is missing a responsible producer.',
            detail: 'Allegro requires them on every offer, so each one will be rejected.',
          },
        ]}
      />,
    );
    expect(
      screen.getByText('This connection is missing a responsible producer.'),
    ).toBeInTheDocument();
    // One banner for the batch, not one per variant.
    expect(screen.getAllByText(/Allegro requires them on every offer/)).toHaveLength(1);
  });

  it('opens the shared image lightbox from the product thumbnail (#1741)', () => {
    renderWithProviders(
      <BulkReviewStep rows={[makeRow('prod_1', [variantRow('v1'), variantRow('v2')])]} {...baseProps()} />,
    );
    expect(screen.queryByRole('button', { name: 'Close image' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Zoom image of Doniczka Terra/ }));
    expect(screen.getByRole('button', { name: 'Close image' })).toBeInTheDocument();
  });

  it('renders the "already on {destination}" chip with an aria-hidden decorative dot (#1838)', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1')])]}
        {...baseProps()}
        alreadyListedVariantIds={new Set(['v1'])}
      />,
    );
    const chip = screen.getByText(/already on Test Marketplace/);
    const dot = chip.parentElement?.querySelector('.bulk-chip__dot');
    expect(dot).toHaveAttribute('aria-hidden', 'true');
  });
  it('does not count an already-listed variant as ready, and does not offer to create it (#3935)', () => {
    renderWithProviders(
      <BulkReviewStep
        rows={[makeRow('prod_1', [variantRow('v1')])]}
        {...baseProps()}
        alreadyListedVariantIds={new Set(['v1'])}
      />,
    );

    expect(screen.getByTestId('bulk-summary-ready')).toHaveTextContent('0');
    expect(screen.getByTestId('bulk-summary-excluded')).toHaveTextContent('1');
    expect(screen.queryByText('Ready', { selector: '.bulk-chip' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create offers/ })).toBeDisabled();
  });

  describe('catalogue card vs category mapping (#3994)', () => {
    const card = { allegroCategoryId: 'cat-powerbanki', productCardId: 'card-power' };
    const setAside = (id: string): BulkVariantRow =>
      variantRow(id, ['card-category-differs'], {
        resolvedCategoryId: 'cat-tshirty',
        resolvedProductCardId: null,
        resolutionMethod: 'category_mapping',
        overriddenCard: card,
      });

    it('should show a Category column header', () => {
      renderWithProviders(<BulkReviewStep {...baseProps()} rows={[makeRow('p1', [variantRow('v1')])]} />);
      expect(screen.getByText('Category', { selector: '.bulk-review__head span' })).toBeInTheDocument();
    });

    it('should show the disagreement on the category, not as a status chip', () => {
      renderWithProviders(
        <BulkReviewStep {...baseProps()} rows={[makeRow('p1', [setAside('v1')])]} />,
      );
      expect(screen.queryByText('catalog ≠ mapping')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Compare with your mapping/ })).toBeInTheDocument();
    });

    it('should keep the row ready, since the disagreement is advisory', () => {
      renderWithProviders(
        <BulkReviewStep {...baseProps()} rows={[makeRow('p1', [setAside('v1')])]} />,
      );
      const create = screen.getAllByRole('button', { name: /Create offers \(1\)/ });
      expect(create.length).toBeGreaterThan(0);
      create.forEach((btn) => expect(btn).not.toBeDisabled());
    });

    it('should open the comparison and adopt the card for a single-variant product', async () => {
      const onUseCardCategory = vi.fn();
      renderWithProviders(
        <BulkReviewStep
          {...baseProps()}
          rows={[makeRow('p1', [setAside('v1')])]}
          onUseCardCategory={onUseCardCategory}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Compare with your mapping/ }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Use catalog category' }));

      expect(onUseCardCategory).toHaveBeenCalledWith('p1');
    });

    it('should not offer to adopt a sibling card on a multi-variant product', async () => {
      const onUseCardCategory = vi.fn();
      renderWithProviders(
        <BulkReviewStep
          {...baseProps()}
          rows={[makeRow('p1', [setAside('v1'), variantRow('v2')])]}
          onUseCardCategory={onUseCardCategory}
        />,
      );

      // Collapsed, the product row says a variant disagrees; that line expands it.
      fireEvent.click(screen.getByRole('button', { name: 'Barcode disagrees on 1 variant' }));
      fireEvent.click(screen.getByRole('button', { name: /Compare with your mapping/ }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      expect(screen.queryByRole('button', { name: 'Use catalog category' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit product' })).toBeInTheDocument();
    });
  });
});

describe('BulkReviewStep for a bundle (#3520)', () => {
  const preview = {
    variantId: 'v1',
    status: 'ok' as const,
    suggestedCategoryId: 'cat-1',
    availableSets: 3,
    limitingComponentVariantId: 'c2',
    components: [
      {
        variantId: 'c1',
        productId: 'p-c1',
        name: 'Kawa 250 g',
        sku: 'KAW-250',
        quantity: 1,
        giftSlot: false,
        imageUrl: null,
        mode: 'own-offer' as const,
        externalOfferId: '778',
        problems: [],
      },
      {
        variantId: 'c2',
        productId: 'p-c2',
        name: 'Kubek 350 ml',
        sku: 'KUB-350',
        quantity: 1,
        giftSlot: false,
        imageUrl: null,
        mode: 'catalog-card' as const,
        problems: [],
      },
    ],
  };
  const bundles = {
    bundles: new Map([['v1', preview]]),
    failedVariantIds: new Set<string>(),
    componentImageCounts: new Map<string, number>(),
    packQuantities: new Map<string, number>(),
    isLoading: false,
    retry: vi.fn(),
  };

  it('should mark the row as a set instead of counting variants', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    expect(screen.getByText(/Set · 2 products/)).toBeInTheDocument();
    expect(screen.queryByText(/1 variant/)).not.toBeInTheDocument();
  });

  it('should list at the sets it can make and name the limiting component', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    expect(screen.getByText(/limited by: Kubek 350 ml/)).toBeInTheDocument();
  });

  it('should expand to the composition', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    expect(screen.queryByTestId('bundle-composition')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Show set contents of/ }));
    expect(screen.getByTestId('bundle-composition')).toBeInTheDocument();
    expect(screen.getByText('your offer 778')).toBeInTheDocument();
    expect(screen.getByText('from catalogue')).toBeInTheDocument();
  });

  it('should say how many whole sets fit and what limits them', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    expect(screen.getByText('3 sets')).toBeInTheDocument();
  });

  it('should name the first components under the set instead of a jargon note', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    expect(screen.getByText(/Set of: Kawa 250 g, Kubek 350 ml/)).toBeInTheDocument();
  });

  it('should say "no data" rather than a dash when the sets cannot be counted', () => {
    const unknown = {
      ...bundles,
      bundles: new Map([['v1', { ...preview, availableSets: null }]]),
    };
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={unknown} />,
    );
    expect(screen.getByText('no data')).toBeInTheDocument();
  });

  it('should let the set tag open the composition', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v1')])]} bundles={bundles} />,
    );
    fireEvent.click(screen.getByTestId('bundle-row-tag'));
    expect(screen.getByTestId('bundle-composition')).toBeInTheDocument();
  });

  it('should not show the set marker for an ordinary product', () => {
    renderWithProviders(
      <BulkReviewStep {...baseProps()} rows={[makeRow('prod_1', [variantRow('v9')])]} bundles={bundles} />,
    );
    expect(screen.queryByText(/Set · /)).not.toBeInTheDocument();
  });
});
