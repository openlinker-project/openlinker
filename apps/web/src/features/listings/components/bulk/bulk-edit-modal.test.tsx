/**
 * BulkEditModal tests (#1741)
 *
 * The per-variant two-pane editor: base-scope fields (title snapshot, multi-match
 * candidate chips, category picker vs manual id, category-parameter step, Erli
 * delivery-price-list override) for a single-variant/simple product, plus the
 * multi-variant rail + per-variant EAN override path.
 *
 * The parameters query, parameters step, and AI suggestion dialog are stubbed
 * so the test isolates the modal's own logic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders, createMockApiClient } from '../../../../test/test-utils';
import { BulkEditModal } from './bulk-edit-modal';
import type * as CategoryParametersStepModule from '../category-parameters-step';
import type { BulkVariantRow, BulkWizardRow } from './bulk-wizard.types';
import type { EanMatchCandidate } from '../../api/listings.types';
import type { BundleOfferPreviewOk } from '../../hooks/use-bundle-offer-preview';
import type { Product, ProductVariant } from '../../../products';
import type { Connection } from '../../../connections';

// Mutable so a test can drive the category-parameters query result (#1367).
let mockCategoryParameters: unknown[] = [];
// Set to make that query fail (#4635).
let mockCategoryParametersError: Error | null = null;
const mockRefetchCategoryParameters = vi.fn();
vi.mock('../../hooks/use-category-parameters-query', () => ({
  useCategoryParametersQuery: () => ({
    data: mockCategoryParametersError ? undefined : mockCategoryParameters,
    isLoading: false,
    isError: mockCategoryParametersError !== null,
    error: mockCategoryParametersError,
    refetch: mockRefetchCategoryParameters,
  }),
}));
// Mutable so a test can drive the schema of a category ONE sibling overrode
// (#1946). Keyed by category id, mirroring the hook's own shape.
let mockVariantSchemas = new Map<string, unknown[]>();
// Categories whose schema request FAILED (as opposed to being in flight) - the
// distinction the panel's retry affordance and the blocked-save toast key on.
let mockFailedSchemaCategories = new Set<string>();
const mockRetryCategory = vi.fn();
vi.mock('../../hooks/use-category-parameter-schemas', () => ({
  useCategoryParameterSchemas: () => ({
    schemasByCategory: mockVariantSchemas,
    failedCategoryIds: mockFailedSchemaCategories,
    retryCategory: mockRetryCategory,
  }),
}));
vi.mock('../../../content', () => ({ SuggestionDialog: () => null }));
// Stub only the heavy base-scope step; keep the real value<->combobox helpers
// the per-variant dictionary override reuses.
vi.mock('../category-parameters-step', async (importOriginal) => {
  const actual = await importOriginal<typeof CategoryParametersStepModule>();
  return {
    ...actual,
    // Echo the parameter names it receives so a test can assert which params the
    // bulk base scope passes through (the EAN/GTIN slot is filtered out, #1741).
    CategoryParametersStep: ({ parameters }: { parameters: Array<{ name: string }> }) => (
      <div data-testid="category-parameters-step">{parameters.map((p) => p.name).join(',')}</div>
    ),
  };
});

const DEFAULTS = { publishImmediately: true };

const connection: Connection = {
  id: 'conn_1',
  name: 'My Allegro',
  platformType: 'allegro',
  status: 'active',
  config: {},
  credentialsBacked: true,
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

// Erli connection - advertises DeliveryPriceListReader so the modal renders the
// per-row delivery-price-list override field (#1530).
const erliConnection: Connection = {
  ...connection,
  id: 'conn_erli',
  name: 'My Erli',
  platformType: 'erli',
  enabledCapabilities: ['OfferManager'],
  supportedCapabilities: ['OfferManager', 'DeliveryPriceListReader'],
};

function erliApiClient() {
  return createMockApiClient({
    listings: {
      getDeliveryPriceLists: vi.fn().mockResolvedValue({
        deliveryPriceLists: [
          { id: '1', name: '*' },
          { id: '2', name: 'Kurier' },
        ],
      }),
    },
  });
}

function makeVariant(id: string, opts: { ean?: string | null; attributes?: Record<string, string> | null } = {}): ProductVariant {
  return {
    id,
    productId: 'prod_1',
    sku: `SKU-${id}`,
    attributes: opts.attributes ?? null,
    ean: opts.ean ?? null,
    gtin: null,
    price: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isStale: false,
    staleAt: null,
  };
}

function makeVariantRow(variant: ProductVariant, opts: { candidates?: EanMatchCandidate[]; attributes?: Record<string, string> | null } = {}): BulkVariantRow {
  return {
    variantId: variant.id,
    variant,
    ean: variant.ean,
    distinguishingAttributes: opts.attributes ?? null,
    masterStock: 5,
    masterPrice: 12,
    masterCurrency: 'PLN',
    included: true,
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    overriddenCard: null,
    mappingAgrees: false,
    categoryCandidates: opts.candidates ?? [],
    override: {},
  };
}

// A single-variant (simple) product - flat editor, no rail.
function makeRow(opts: { name?: string; candidates?: EanMatchCandidate[] } = {}): BulkWizardRow {
  const variant = makeVariant('var_1', { ean: '590' });
  const product: Product = {
    id: 'prod_1',
    name: opts.name ?? 'Widget',
    sku: 'SKU',
    price: 12,
    currency: 'PLN',
    description: null,
    images: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    productId: 'prod_1',
    product,
    primaryVariant: variant,
    variants: [makeVariantRow(variant, { candidates: opts.candidates })],
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: 12,
    masterStock: 5,
    masterCurrency: 'PLN',
    categoryCandidates: opts.candidates ?? [],
    override: {},
  };
}

// A multi-variant product - two siblings with distinguishing attributes.
function makeMultiRow(): BulkWizardRow {
  const vS = makeVariant('var_s', { ean: '5901520000059', attributes: { Rozmiar: 'S' } });
  const vM = makeVariant('var_m', { ean: '5900531001130', attributes: { Rozmiar: 'M' } });
  const product: Product = {
    id: 'prod_2',
    name: 'Hoodie',
    sku: 'HOODIE',
    price: 129,
    currency: 'PLN',
    description: 'A hoodie',
    images: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    productId: 'prod_2',
    product,
    primaryVariant: vS,
    variants: [
      makeVariantRow(vS, { attributes: { Rozmiar: 'S' } }),
      makeVariantRow(vM, { attributes: { Rozmiar: 'M' } }),
    ],
    blockers: [],
    resolvedCategoryId: null,
    resolvedProductCardId: null,
    resolutionMethod: null,
    masterPrice: 129,
    masterStock: 10,
    masterCurrency: 'PLN',
    categoryCandidates: [],
    override: {},
  };
}

// A multi-variant product whose second sibling overrode its category (#1930):
// base sits in `cat_men`, `var_m` in `cat_women`.
function makeMultiRowWithVariantCategory(): BulkWizardRow {
  const row = makeMultiRow();
  return {
    ...row,
    override: { overrides: { categoryId: 'cat_men' } },
    variants: row.variants.map((v) =>
      v.variantId === 'var_m'
        ? { ...v, override: { overrides: { categoryId: 'cat_women' } } }
        : v,
    ),
  };
}

/** The EAN/GTIN slot of a category - the parameter `injectEanParameter` fills. */
function eanSlot(id: string): Record<string, unknown> {
  return { id, name: 'EAN (GTIN)', type: 'string', required: false, section: 'product' };
}

function savedVariantParams(
  onSave: ReturnType<typeof vi.fn>,
  variantId: string,
): Array<{ id: string; values?: string[] }> {
  const perVariant = onSave.mock.calls[0][2] as Record<
    string,
    { overrides?: { parameters?: Array<{ id: string; values?: string[] }> } }
  >;
  return perVariant[variantId]?.overrides?.parameters ?? [];
}

describe('BulkEditModal', () => {
  beforeEach(() => {
    mockCategoryParameters = [];
    mockCategoryParametersError = null;
    mockRefetchCategoryParameters.mockClear();
    mockVariantSchemas = new Map();
    mockFailedSchemaCategories = new Set();
    mockRetryCategory.mockClear();
  });

  // #1946: the sibling's fields are rendered from its OWN category's schema, so
  // the save has to serialize against that same schema. Serializing against the
  // base schema silently dropped every value keyed by the overridden category's
  // parameter ids, and never filled that category's GTIN slot.
  it('serializes a sibling with an overridden category against that category schema (#1946)', async () => {
    const onSave = vi.fn();
    mockCategoryParameters = [eanSlot('ean_men')];
    mockVariantSchemas = new Map([['cat_women', [eanSlot('ean_women')]]]);

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeMultiRowWithVariantCategory()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });

    // The overridden sibling carries ITS category's GTIN slot, not the base's.
    expect(savedVariantParams(onSave, 'var_m').map((p) => p.id)).toEqual(['ean_women']);
    expect(savedVariantParams(onSave, 'var_m')[0]?.values).toEqual(['5900531001130']);
  });

  it('keeps serializing a sibling without an overridden category against the base schema (#1946)', async () => {
    const onSave = vi.fn();
    mockCategoryParameters = [eanSlot('ean_men')];
    mockVariantSchemas = new Map([['cat_women', [eanSlot('ean_women')]]]);

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeMultiRowWithVariantCategory()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });

    expect(savedVariantParams(onSave, 'var_s').map((p) => p.id)).toEqual(['ean_men']);
  });

  // Found live (Shoper -> Allegro E2E): with no category the only signal is the
  // chip's warning triangle, so Save all used to do nothing at all on click.
  it('shows the price a blank Price field lists at, not an example value', () => {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    const price = screen.getByLabelText('Price');
    expect(price).toHaveAttribute('placeholder', '12.00');
    expect(screen.getByText('Leave blank to list at 12.00 PLN from the pricing policy.')).toBeInTheDocument();
  });

  it('explains a save blocked by a missing category instead of doing nothing', async () => {
    const onSave = vi.fn();

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    expect(await screen.findByText("Can't save yet - choose a category")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('names the highlighted fields when the category is set but another field is invalid', async () => {
    const onSave = vi.fn();
    const row = makeRow();
    row.resolvedCategoryId = '12345';

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={row}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^Title/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    expect(await screen.findByText("Can't save yet - fix the highlighted fields")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('blocks the save while an overridden category schema has not resolved (#1946)', async () => {
    const onSave = vi.fn();
    mockCategoryParameters = [eanSlot('ean_men')];
    // `cat_women` absent ⇒ still loading. Emitting now would write base ids.
    mockVariantSchemas = new Map();

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeMultiRowWithVariantCategory()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await new Promise((resolve) => { setTimeout(resolve, 50); });

    expect(onSave).not.toHaveBeenCalled();
    // The block must say so - a click that switches scope and does nothing else
    // is the same unexplained dead-end #1946 fixed, one step later.
    expect(
      await screen.findByText("Can't save yet - a variant's category parameters are still loading"),
    ).toBeInTheDocument();
  });

  // A permanently-failed schema query is indistinguishable from a loading one at
  // the map level, but only one of them ever resolves itself: without the split
  // the blocked save loops forever with nothing to act on.
  it('offers a retry when an overridden category schema failed rather than loading (#1946)', async () => {
    const onSave = vi.fn();
    mockCategoryParameters = [eanSlot('ean_men')];
    mockVariantSchemas = new Map();
    mockFailedSchemaCategories = new Set(['cat_women']);

    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeMultiRowWithVariantCategory()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    // The blocked save opens the offending sibling's scope...
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    // ...and the toast names the failure, not a wait.
    expect(
      await screen.findByText("Can't save yet - a variant's category parameters failed to load"),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    // The panel offers the way out.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockRetryCategory).toHaveBeenCalledWith('cat_women');
  });

  it('renders a suggested-category chip per multi-match candidate, falling back to the id', () => {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow({
          candidates: [
            { allegroCategoryId: 'cat-B', productCardId: 'card-B', name: 'Books' },
            { allegroCategoryId: 'cat-C', productCardId: 'card-C' },
          ],
        })}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByRole('button', { name: 'Books' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'cat-C' })).toBeInTheDocument();
  });

  it('does not render the suggestion chip row when there are no candidates', () => {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );
    expect(screen.queryByText(/Suggested categories/)).not.toBeInTheDocument();
  });

  it('pre-fills the title from a snapshot and does not re-bind when the row prop changes mid-edit', () => {
    const { rerender } = renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow({ name: 'Widget' })}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByDisplayValue('Widget')).toBeInTheDocument();

    rerender(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow({ name: 'Changed name' })}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByDisplayValue('Widget')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Changed name')).not.toBeInTheDocument();
  });

  it('threads the picked candidate product card into the saved base override (#810)', async () => {
    const onSave = vi.fn();
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow({
          candidates: [{ allegroCategoryId: 'cat-B', productCardId: 'card-B', name: 'Books' }],
        })}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Books' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
    const baseOverride = onSave.mock.calls[0][1] as {
      overrides?: { categoryId?: string; productCardId?: string };
    };
    expect(baseOverride.overrides?.categoryId).toBe('cat-B');
    expect(baseOverride.overrides?.productCardId).toBe('card-B');
  });

  it('renders a manual category-id input named after the destination when it cannot browse', () => {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    // The label names the platform whose category IDs the field takes - here
    // the destination's own, since the Allegro fixture declares no other source.
    expect(screen.getByLabelText('Allegro category ID')).toBeInTheDocument();
  });

  it('names the borrowed taxonomy in the manual category label, not the destination (#1045)', () => {
    // Erli takes Allegro category IDs (its plugin declares categoryIdSource), so
    // the operator must be told to look up an Allegro ID, not an Erli one.
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={erliConnection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByLabelText('Allegro category ID')).toBeInTheDocument();
    expect(screen.queryByLabelText('Erli category ID')).not.toBeInTheDocument();
  });

  it('omits a blank category from the saved base override so the backend resolves it at submit (#1096)', async () => {
    const onSave = vi.fn();
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
    const baseOverride = onSave.mock.calls[0][1] as { overrides?: { categoryId?: string } };
    expect(baseOverride.overrides?.categoryId).toBeUndefined();
  });

  describe('simple-product stock (#3851)', () => {
    function renderSimple(row: BulkWizardRow, onSave = vi.fn()): ReturnType<typeof vi.fn> {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={row}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );
      return onSave;
    }

    it('does not turn an untouched pre-filled stock into an override', async () => {
      // The field is pre-filled with 0 when OpenLinker has no stock. Saving it
      // untouched used to list the offer at 0 past the stock-unknown blocker.
      const onSave = renderSimple({ ...makeRow(), masterStock: null });
      expect(
        screen.getByText('No stock synced from the master catalog yet. Enter the stock to list this offer now.'),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      expect((onSave.mock.calls[0][1] as { stock?: number }).stock).toBeUndefined();
    });

    it('emits a stock the operator typed', async () => {
      const onSave = renderSimple({ ...makeRow(), masterStock: null });

      fireEvent.change(screen.getByLabelText('Stock'), { target: { value: '7' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      expect((onSave.mock.calls[0][1] as { stock?: number }).stock).toBe(7);
    });

    it('keeps a stock override from an earlier save', async () => {
      const onSave = renderSimple({ ...makeRow(), override: { stock: 3 } });

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      expect((onSave.mock.calls[0][1] as { stock?: number }).stock).toBe(3);
    });
  });

  it('opens the zoom lightbox when an editor image thumbnail is clicked (#1741)', () => {
    const row = makeRow();
    row.product!.images = ['https://example.com/a.jpg'];
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={row}
        connection={connection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Close image' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom image' }));
    expect(screen.getByRole('button', { name: 'Close image' })).toBeInTheDocument();
  });

  it('prefills the offer-EAN field from the master barcode on a simple product (#1741)', () => {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );
    // makeRow's variant carries master EAN '590'.
    expect(screen.getByLabelText('EAN (GTIN)')).toHaveValue('590');
  });

  it('writes a supplied offer EAN into the base override for a barcode-less simple product (#1741)', async () => {
    const onSave = vi.fn();
    const row = makeRow();
    row.variants[0].variant.ean = null;
    row.variants[0].variant.gtin = null;
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={row}
        connection={connection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
    );

    const eanField = screen.getByLabelText('EAN (GTIN)');
    expect(eanField).toHaveValue('');
    fireEvent.change(eanField, { target: { value: '5901234123457' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
    const baseOverride = onSave.mock.calls[0][1] as { overrides?: { ean?: string } };
    expect(baseOverride.overrides?.ean).toBe('5901234123457');
  });

  // #3492 review: the acknowledgement is keyed to the digits it was given for,
  // so no edit path - the RHF base field or a per-variant input - can carry it
  // onto a different EAN.
  describe('EAN checksum override acknowledgement (#3492)', () => {
    // Same body as the valid `5901234123457`, wrong check digit.
    const INVALID_A = '5901234123450';
    const INVALID_B = '5901234123451';
    const ACK_NAME = /I confirm this EAN is correct/;
    const ackBox = (): HTMLElement => screen.getByRole('checkbox', { name: ACK_NAME });

    type SavedOverride = { overrides?: { ean?: string; eanOverrideAcknowledged?: boolean } };

    it('should emit the acknowledgement for a simple product when the box is ticked on an invalid EAN', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );

      fireEvent.change(screen.getByLabelText('EAN (GTIN)'), { target: { value: INVALID_A } });
      fireEvent.click(ackBox());
      expect(ackBox()).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as SavedOverride;
      expect(baseOverride.overrides?.ean).toBe(INVALID_A);
      expect(baseOverride.overrides?.eanOverrideAcknowledged).toBe(true);
    });

    it('should drop a simple-product acknowledgement when the base EAN is edited to different digits', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );

      const eanField = screen.getByLabelText('EAN (GTIN)');
      fireEvent.change(eanField, { target: { value: INVALID_A } });
      fireEvent.click(ackBox());
      fireEvent.change(eanField, { target: { value: INVALID_B } });
      expect(ackBox()).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as SavedOverride;
      expect(baseOverride.overrides?.ean).toBe(INVALID_B);
      expect(baseOverride.overrides?.eanOverrideAcknowledged).toBeUndefined();
    });

    it('should not emit the acknowledgement when the EAN is corrected to a valid one after ticking', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );

      const eanField = screen.getByLabelText('EAN (GTIN)');
      fireEvent.change(eanField, { target: { value: INVALID_A } });
      fireEvent.click(ackBox());
      fireEvent.change(eanField, { target: { value: '5901234123457' } });
      expect(screen.queryByRole('checkbox', { name: ACK_NAME })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as SavedOverride;
      expect(baseOverride.overrides?.eanOverrideAcknowledged).toBeUndefined();
    });

    it('should restore a persisted acknowledgement for an unchanged checksum-invalid master barcode', async () => {
      const onSave = vi.fn();
      const row = makeRow();
      row.variants[0].variant.ean = INVALID_A;
      row.variants[0].override = { overrides: { eanOverrideAcknowledged: true } };
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={row}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );

      expect(ackBox()).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      // The flag applies to the EFFECTIVE EAN - here the master barcode, with no
      // `ean` override emitted at all.
      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as SavedOverride;
      expect(baseOverride.overrides?.ean).toBeUndefined();
      expect(baseOverride.overrides?.eanOverrideAcknowledged).toBe(true);
    });

    it('should drop a per-variant acknowledgement when that variant EAN is edited to different digits', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      const eanField = screen.getByLabelText('EAN for Rozmiar: M');
      fireEvent.change(eanField, { target: { value: INVALID_A } });
      fireEvent.click(ackBox());
      expect(ackBox()).toBeChecked();
      fireEvent.change(eanField, { target: { value: INVALID_B } });
      expect(ackBox()).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<string, SavedOverride>;
      expect(perVariant.var_m?.overrides?.ean).toBe(INVALID_B);
      expect(perVariant.var_m?.overrides?.eanOverrideAcknowledged).toBeUndefined();
    });

    it('should emit a per-variant acknowledgement when the box is ticked on the current invalid EAN', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      fireEvent.change(screen.getByLabelText('EAN for Rozmiar: M'), {
        target: { value: INVALID_B },
      });
      fireEvent.click(ackBox());
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<string, SavedOverride>;
      expect(perVariant.var_m?.overrides?.eanOverrideAcknowledged).toBe(true);
      expect(perVariant.var_s?.overrides?.eanOverrideAcknowledged).toBeUndefined();
    });
  });

  it('opens the Choose-category modal from the chip and Select sets the category (#1741)', async () => {
    const onSave = vi.fn();
    const apiClient = createMockApiClient({
      mappings: {
        getAllegroCategories: vi.fn().mockResolvedValue([
          { id: 'cat-9', name: 'Ladowarki', parentId: null, leaf: true },
        ]),
      },
    });
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={onSave}
      />,
      { apiClient },
    );

    // The chip's change button opens BulkCategoryChooseModal.
    fireEvent.click(screen.getByRole('button', { name: /set category|change/ }));

    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
    const baseOverride = onSave.mock.calls[0][1] as { overrides?: { categoryId?: string } };
    expect(baseOverride.overrides?.categoryId).toBe('cat-9');
  });

  it('renders the category-parameter step for a browsable destination once a category is resolved (#1367)', () => {
    mockCategoryParameters = [{ id: '11323', name: 'Stan', type: 'dictionary', required: true }];
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByText('Category parameters')).toBeInTheDocument();
    expect(screen.getByTestId('category-parameters-step')).toBeInTheDocument();
  });

  // #4494: Allegro's Review does not count missing parameters (its adapter
  // fills Stan itself), so the editor must not mark them either.
  it('offers a retry in place when the category parameters did not load (#4635)', async () => {
    mockCategoryParametersError = new Error('timeout');
    const onOpenChange = vi.fn();
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={onOpenChange}
        row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    const alert = screen.getByText(/^Could not load category parameters/).closest('.alert');
    await userEvent.click(
      within(alert as HTMLElement).getByRole('button', { name: 'Retry' }),
    );

    expect(mockRefetchCategoryParameters).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('marks no missing parameter for a platform whose blocker does not count them (#4494)', () => {
    mockCategoryParameters = [{ id: '11323', name: 'Stan', type: 'dictionary', required: true }];
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    const step = screen.getByTestId('category-parameters-step');
    expect(step.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('hides the category-parameter step for a destination that neither browses nor reads its schema (#1367)', () => {
    mockCategoryParameters = [{ id: '11323', name: 'Stan', type: 'dictionary', required: true }];
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
        connection={{ ...connection, platformType: 'unknown-marketplace' }}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
    );

    expect(screen.queryByText('Category parameters')).not.toBeInTheDocument();
  });

  // #4456: Erli borrows Allegro ids and has no tree to browse, but its Review
  // blocks a row on the category's required parameters, so the editor must show
  // the fields the blocker names - next to the manual category id.
  it('shows the category-parameter step for Erli, which reads the schema without browsing (#4456)', () => {
    mockCategoryParameters = [
      { id: '248811', name: 'Marka', type: 'string', required: true, section: 'product', restrictions: {} },
    ];
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{
          ...makeRow(),
          resolvedCategoryId: 'cat-1',
          override: { overrides: { categoryId: 'cat-1' } },
        }}
        connection={erliConnection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
      { apiClient: erliApiClient() },
    );

    expect(screen.getByLabelText('Allegro category ID')).toBeInTheDocument();
    expect(screen.getByText('Category parameters')).toBeInTheDocument();
  });

  // #4456: Erli has no tree of its own, but the taxonomy read model serves the
  // borrowed Allegro tree for its connection - so the band names the category by
  // its path and offers the same picker, instead of a bare id.
  it('names an Erli category by its borrowed path and offers the picker (#4456)', async () => {
    const getCategoryPath = vi.fn().mockResolvedValue([
      { id: '4', name: 'Elektronika' },
      { id: '252023', name: 'Powerbanki' },
    ]);
    const client = erliApiClient();
    client.mappings.getCategoryPath = getCategoryPath;
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{ ...makeRow(), resolvedCategoryId: '252023' }}
        connection={erliConnection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
      { apiClient: client },
    );

    expect(await screen.findByText('Powerbanki')).toBeInTheDocument();
    expect(getCategoryPath).toHaveBeenCalledWith('conn_erli', '252023');
    expect(screen.getByRole('button', { name: 'Change category' })).toBeInTheDocument();
  });

  it('says the path is not synced instead of leaving a bare id unexplained (#4456)', async () => {
    const client = erliApiClient();
    client.mappings.getCategoryPath = vi.fn().mockResolvedValue([]);
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={{ ...makeRow(), resolvedCategoryId: '252023' }}
        connection={erliConnection}
        canBrowseCategories={false}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={() => undefined}
      />,
      { apiClient: client },
    );

    expect(await screen.findByText('path not synced yet')).toBeInTheDocument();
  });

  describe('multi-variant editor (#1741)', () => {
    it('renders the variant rail labelled by distinguishing attribute and a per-variant EAN field', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // Rail exposes the shared base + one radio per variant, labelled by attr.
      expect(screen.getByRole('radiogroup', { name: 'Variant scope selector' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Shared base/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Rozmiar: M/ })).toBeInTheDocument();
      // Opened focused on var_m → its EAN field is present + prefilled from master.
      expect(screen.getByLabelText('EAN for Rozmiar: M')).toHaveValue('5900531001130');
    });

    // #3851: the chip used to read the resolve-time blockers alone, so it stayed
    // on screen after the operator picked a category, until Save recomputed them.
    it('drops the category not set chip as soon as a product category is entered', () => {
      const row = makeMultiRow();
      const blockedRow: BulkWizardRow = {
        ...row,
        variants: row.variants.map((v) =>
          v.variantId === 'var_m' ? { ...v, blockers: ['no-match'] } : v,
        ),
      };
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={blockedRow}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );
      expect(screen.getByText('Category not set')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('radio', { name: /Shared base/ }));
      fireEvent.change(screen.getByLabelText('Allegro category ID'), {
        target: { value: '12345' },
      });
      fireEvent.click(screen.getByRole('radio', { name: /Rozmiar: M/ }));

      expect(screen.queryByText('Category not set')).not.toBeInTheDocument();
      // The cause is still true - only its consequence went away.
      expect(screen.getByText('No catalog match')).toBeInTheDocument();
    });

    // #4003: a plugin blocker used to fall to the nameless "needs attention".
    it('should name a plugin blocker in the variant panel when the row carries one', () => {
      const row = makeMultiRow();
      const blockedRow: BulkWizardRow = {
        ...row,
        variants: row.variants.map((v) =>
          v.variantId === 'var_m'
            ? { ...v, blockers: ['allegro:needs-product-parameters', 'acme:unknown-check'] }
            : v,
        ),
      };
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={blockedRow}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      expect(screen.getByText('add product params')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Allegro needs product parameters to create a product card for this variant.',
        ),
      ).toBeInTheDocument();
      // An id no descriptor knows still says which check it is.
      expect(screen.getByText('Needs attention: acme:unknown-check')).toBeInTheDocument();
      expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
    });

    it('shows the variant category without expanding the disclosure (#2240)', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // The category is the field a blocked variant is blocked on. It used to sit
      // last inside a collapsed accordion named after title and description.
      const disclosure = screen.getByText('Override base title / description').closest('details');
      expect(disclosure).not.toHaveAttribute('open');
      expect(disclosure?.textContent).not.toContain('Category');
      // …and it is on the panel itself, whatever the destination's grouping model
      // allows (interactive ladder for catalog-implicit, read-only otherwise).
      expect(screen.getByLabelText('EAN for Rozmiar: M')).toBeInTheDocument();
      expect(screen.getAllByText(/Category/).length).toBeGreaterThan(0);
    });

    it('pre-fills the inherited base price as the per-variant Price value, and toggles override on divergence (#1741)', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // Batch policy defaults to use-master; the variant's master price is 12,
      // shown as the actual input VALUE (not a placeholder).
      const priceInput = screen.getByLabelText('Price for Rozmiar: M');
      expect(priceInput).toHaveValue('12.00');
      // Un-overridden -> inherited badge, no reset control.
      expect(screen.queryByText(/reset to base/)).not.toBeInTheDocument();

      // Typing a different value flips to overridden (reset control appears).
      fireEvent.change(priceInput, { target: { value: '15.00' } });
      expect(screen.getByText(/reset to base/)).toBeInTheDocument();
      expect(priceInput).toHaveValue('15.00');

      // Typing the exact base value back reverts to inherited (no reset control).
      fireEvent.change(priceInput, { target: { value: '12.00' } });
      expect(screen.queryByText(/reset to base/)).not.toBeInTheDocument();
    });

    it('renders a dictionary category-param override as an inheritable select showing the base value (#1741)', () => {
      mockCategoryParameters = [
        {
          id: 'p_color',
          name: 'Kolor',
          type: 'dictionary',
          required: false,
          restrictions: {},
          dictionary: [
            { id: 'red', value: 'Czerwony' },
            { id: 'blue', value: 'Niebieski' },
          ],
        },
      ];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeMultiRow(), editFormValues: { parameters: { p_color: 'blue' } } }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // A dictionary param renders as a <select>, not a free-text input.
      const select = screen.getByLabelText('Kolor for Rozmiar: M');
      expect(select.tagName).toBe('SELECT');
      // The inherit sentinel surfaces the concrete base value (id blue -> label).
      expect(
        within(select).getByRole('option', { name: 'Inherit from base (Niebieski)' }),
      ).toBeInTheDocument();
      expect(within(select).getByRole('option', { name: 'Czerwony' })).toBeInTheDocument();
    });

    it('flips a dictionary param to overridden with a reset control when an option is picked (#1741)', () => {
      mockCategoryParameters = [
        {
          id: 'p_color',
          name: 'Kolor',
          type: 'dictionary',
          required: false,
          restrictions: {},
          dictionary: [
            { id: 'red', value: 'Czerwony' },
            { id: 'blue', value: 'Niebieski' },
          ],
        },
      ];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeMultiRow(), editFormValues: { parameters: { p_color: 'blue' } } }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // Inherited -> no reset control yet.
      expect(screen.queryByText(/reset to base/)).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Kolor for Rozmiar: M'), { target: { value: 'red' } });

      // Overriding surfaces a reset-to-base affordance for the field.
      expect(screen.getByText(/reset to base/)).toBeInTheDocument();
      expect(screen.getByLabelText('Kolor for Rozmiar: M')).toHaveValue('red');
    });

    it('collapses optional variant params behind a "Show optional fields" expander (#1741)', () => {
      mockCategoryParameters = [
        { id: 'p_req', name: 'Wymagany', type: 'string', required: true, restrictions: {} },
        { id: 'p_opt', name: 'Opcjonalny', type: 'string', required: false, restrictions: {} },
      ];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );

      // Required param is rendered immediately, outside any expander.
      const required = screen.getByLabelText('Wymagany for Rozmiar: M');
      expect(required.closest('details')).toBeNull();

      // Optional param lives inside a collapsed "Show optional fields (1)" expander.
      expect(screen.getByText('Show optional fields (1)')).toBeInTheDocument();
      const optional = screen.getByLabelText('Opcjonalny for Rozmiar: M');
      const details = optional.closest('details');
      expect(details).not.toBeNull();
      expect(details).not.toHaveAttribute('open');

      // Opening the expander reveals it.
      fireEvent.click(screen.getByText('Show optional fields (1)'));
      expect(optional.closest('details')).toHaveAttribute('open');
    });

    it('hides a dependsOn-gated variant param until its parent qualifies, matching base (#1741)', () => {
      mockCategoryParameters = [
        {
          id: 'p_parent',
          name: 'Rodzaj',
          type: 'dictionary',
          required: true,
          restrictions: {},
          dictionary: [{ id: 'a', value: 'A' }],
        },
        {
          id: 'p_gated',
          name: 'Zalezny',
          type: 'string',
          required: false,
          restrictions: {},
          dependsOn: { parameterId: 'p_parent', valueIds: ['a'] },
        },
      ];

      // Parent unset -> the gated optional param is hidden (no expander at all).
      const { unmount } = renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );
      expect(screen.queryByLabelText('Zalezny for Rozmiar: M')).not.toBeInTheDocument();
      expect(screen.queryByText(/Show optional fields/)).not.toBeInTheDocument();
      unmount();

      // Parent set (via base params) -> the gated param appears in the expander.
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeMultiRow(), editFormValues: { parameters: { p_parent: 'a' } } }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={() => undefined}
        />,
      );
      expect(screen.getByText('Show optional fields (1)')).toBeInTheDocument();
      expect(screen.getByLabelText('Zalezny for Rozmiar: M')).toBeInTheDocument();
    });

    // #4038 - the bulk editor reuses the shared combobox converter, so a
    // dictionary pick on a custom-values parameter must reach the save as the
    // entry id in `valuesIds`, never as the id sent for free text.
    it('saves a dictionary pick on a custom-values parameter as valuesIds (#4038)', async () => {
      const onSave = vi.fn();
      const user = userEvent.setup();
      mockCategoryParameters = [
        {
          id: '201017',
          name: 'Materiał dominujący',
          type: 'dictionary',
          required: true,
          restrictions: { customValuesEnabled: true },
          section: 'product',
          dictionary: [
            { id: '201017_2317', value: 'bawełna' },
            { id: '201017_2318', value: 'len' },
          ],
        },
      ];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeMultiRow(), override: { overrides: { categoryId: 'cat_men' } } }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      await user.click(
        await screen.findByRole('combobox', { name: 'Materiał dominujący for Rozmiar: M' }),
      );
      await user.click(within(screen.getByRole('listbox')).getByText('bawełna'));

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });

      expect(savedVariantParams(onSave, 'var_m')).toContainEqual(
        expect.objectContaining({ id: '201017', valuesIds: ['201017_2317'] }),
      );
    });

    describe('attribute prefill (#3851)', () => {
      // `S` deliberately has no entry: a value with no exact match stays empty.
      const sizeParam = {
        id: 'p_rozmiar',
        name: 'Rozmiar',
        type: 'dictionary',
        required: true,
        restrictions: {},
        section: 'product',
        dictionary: [{ id: 'r_m', value: 'm' }],
      };

      function rowInBaseCategory(): BulkWizardRow {
        return { ...makeMultiRow(), override: { overrides: { categoryId: 'cat_men' } } };
      }

      it('fills a sibling parameter from its matching attribute and leaves a no-match sibling empty', async () => {
        const onSave = vi.fn();
        mockCategoryParameters = [sizeParam];
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={rowInBaseCategory()}
            connection={connection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={onSave}
          />,
        );

        await waitFor(() => {
          expect(screen.getByLabelText('Rozmiar for Rozmiar: M')).toHaveValue('r_m');
        });

        fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
        await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });

        expect(savedVariantParams(onSave, 'var_m')).toContainEqual(
          expect.objectContaining({ id: 'p_rozmiar', valuesIds: ['r_m'] }),
        );
        expect(savedVariantParams(onSave, 'var_s').map((p) => p.id)).not.toContain('p_rozmiar');
        // Per-variant only - the shared base never carries a sibling's attribute.
        const baseOverride = onSave.mock.calls[0][1] as {
          overrides?: { parameters?: Array<{ id: string }> };
        };
        expect((baseOverride.overrides?.parameters ?? []).map((p) => p.id)).not.toContain(
          'p_rozmiar',
        );
      });

      it('never overwrites a value the shared base already carries', async () => {
        mockCategoryParameters = [sizeParam];
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={{ ...rowInBaseCategory(), editFormValues: { parameters: { p_rozmiar: 'r_m' } } }}
            connection={connection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
        );

        // Inherited from the base, not turned into a per-variant override.
        await waitFor(() => {
          expect(screen.getByLabelText('Rozmiar for Rozmiar: M')).toBeInTheDocument();
        });
        expect(screen.queryByText(/reset to base/)).not.toBeInTheDocument();
      });

      it('does not count its own prefill as an unsaved edit', async () => {
        const onOpenChange = vi.fn();
        mockCategoryParameters = [sizeParam];
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={onOpenChange}
            row={rowInBaseCategory()}
            connection={connection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
        );
        await waitFor(() => {
          expect(screen.getByLabelText('Rozmiar for Rozmiar: M')).toHaveValue('r_m');
        });

        fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));

        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
      });

      describe('prefill hint', () => {
        const HINT = "Filled from the variant's attributes - save to keep it.";

        function renderFocused(row: BulkWizardRow): void {
          renderWithProviders(
            <BulkEditModal
              open
              onOpenChange={() => undefined}
              row={row}
              connection={connection}
              canBrowseCategories={true}
              currency="PLN"
              defaults={DEFAULTS}
              focusVariantId="var_m"
              onSave={() => undefined}
            />,
          );
        }

        it('shows the hint beside a prefilled value and drops it once the operator edits it', async () => {
          mockCategoryParameters = [
            { ...sizeParam, dictionary: [...sizeParam.dictionary, { id: 'r_l', value: 'l' }] },
          ];
          renderFocused(rowInBaseCategory());
          const select = await screen.findByLabelText('Rozmiar for Rozmiar: M');
          await waitFor(() => { expect(select).toHaveValue('r_m'); });
          expect(screen.getByText(HINT)).toBeInTheDocument();

          fireEvent.change(select, { target: { value: 'r_l' } });

          await waitFor(() => { expect(screen.queryByText(HINT)).not.toBeInTheDocument(); });
        });

        it('does not show the hint for a value the shared base carries', async () => {
          mockCategoryParameters = [sizeParam];
          renderFocused({
            ...rowInBaseCategory(),
            editFormValues: { parameters: { p_rozmiar: 'r_m' } },
          });
          await screen.findByLabelText('Rozmiar for Rozmiar: M');

          expect(screen.queryByText(HINT)).not.toBeInTheDocument();
        });
      });
    });

    describe('grouping-param per-variant override (#1741)', () => {
      const stanParam = {
        id: 'p_stan',
        name: 'Stan',
        type: 'dictionary',
        required: true,
        restrictions: {},
        dictionary: [
          { id: 'new', value: 'Nowy' },
          { id: 'uzy', value: 'Uzywany' },
        ],
      };
      const colorParam = {
        id: 'p_color',
        name: 'Kolor',
        type: 'dictionary',
        required: true,
        restrictions: {},
        dictionary: [{ id: 'red', value: 'Czerwony' }],
      };

      function renderWithParams(): void {
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={{ ...makeMultiRow(), editFormValues: { parameters: { p_stan: 'new' } } }}
            connection={connection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
        );
      }

      it('locks a base-only grouping param read-only with an override affordance; non-grouping stays editable', () => {
        mockCategoryParameters = [stanParam, colorParam];
        renderWithParams();

        // Grouping param (Stan) is read-only, showing the base label, with the
        // quiet "Override for this variant" affordance.
        expect(screen.getByText('Override for this variant')).toBeInTheDocument();
        const stanField = screen.getByDisplayValue('Nowy');
        expect(stanField).toHaveAttribute('readonly');
        // Non-grouping param (Kolor) renders its normal editable select.
        expect(screen.getByLabelText('Kolor for Rozmiar: M').tagName).toBe('SELECT');
      });

      it('reveals a warning before unlocking, then makes it editable with a "splits listing" badge', () => {
        mockCategoryParameters = [stanParam];
        renderWithParams();

        fireEvent.click(screen.getByText('Override for this variant'));
        expect(screen.getByText(/splits it into its own Allegro listing/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Keep shared' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Override anyway' }));
        const stanSelect = screen.getByLabelText('Stan for Rozmiar: M');
        expect(stanSelect.tagName).toBe('SELECT');
        // Seeded with the base value so it starts equal to base, then editable.
        expect(stanSelect).toHaveValue('new');
        expect(screen.getByText('splits listing')).toBeInTheDocument();
        expect(screen.getByText(/reset to base/)).toBeInTheDocument();
      });

      it('reset-to-base returns the grouping param to inherited and clears the override', () => {
        mockCategoryParameters = [stanParam];
        renderWithParams();

        fireEvent.click(screen.getByText('Override for this variant'));
        fireEvent.click(screen.getByRole('button', { name: 'Override anyway' }));
        expect(screen.getByText('splits listing')).toBeInTheDocument();

        fireEvent.click(screen.getByText(/reset to base/));
        expect(screen.getByText('Override for this variant')).toBeInTheDocument();
        expect(screen.queryByText('splits listing')).not.toBeInTheDocument();
      });

      it('"Keep shared" collapses the warning back to the inherited state', () => {
        mockCategoryParameters = [stanParam];
        renderWithParams();

        fireEvent.click(screen.getByText('Override for this variant'));
        fireEvent.click(screen.getByRole('button', { name: 'Keep shared' }));
        expect(screen.queryByText(/splits it into its own Allegro listing/)).not.toBeInTheDocument();
        expect(screen.getByText('Override for this variant')).toBeInTheDocument();
      });
    });

    describe('per-variant category override (#1924)', () => {
      // A dedicated fixture (not the shared `connection` used everywhere else in
      // this file) so declaring `variantGrouping` here can never make an
      // unrelated grouping-param test's `getByText('Override for this variant')`
      // ambiguous (that button label is intentionally shared between the two
      // ladders).
      const catalogImplicitConnection: Connection = {
        ...connection,
        variantGrouping: 'catalog-implicit',
      };
      const parentChildConnection: Connection = {
        ...connection,
        id: 'conn_woo',
        platformType: 'woocommerce',
        variantGrouping: 'parent-child',
      };

      it('renders an interactive ladder for a catalog-implicit destination (Allegro-like)', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getAllegroCategories: vi.fn().mockResolvedValue([
              { id: 'cat-tester', name: 'Testery perfum', parentId: null, leaf: true },
            ]),
          },
        });
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={makeMultiRow()}
            connection={catalogImplicitConnection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
          { apiClient },
        );

        // Category lives inside the collapsed per-variant accordion (#1924).
        fireEvent.click(screen.getByText('Override base title / description'));

        fireEvent.click(screen.getByRole('button', { name: 'Override for this variant' }));
        expect(screen.getByText(/splits it into its own Allegro listing/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Override anyway' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Select' }));

        expect(screen.getByText('splits listing')).toBeInTheDocument();
        expect(screen.getByText('Testery perfum')).toBeInTheDocument();
      });

      it('emits the per-variant categoryId override on save (#1924)', async () => {
        const onSave = vi.fn();
        const apiClient = createMockApiClient({
          mappings: {
            getAllegroCategories: vi.fn().mockResolvedValue([
              { id: 'cat-tester', name: 'Testery perfum', parentId: null, leaf: true },
            ]),
          },
        });
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            // Base carries its own resolved category so the base form's
            // required-categoryId validation doesn't block "Save all" - this
            // test is only about the variant-tier override layering on top.
            row={{ ...makeMultiRow(), resolvedCategoryId: 'cat-base' }}
            connection={catalogImplicitConnection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={onSave}
          />,
          { apiClient },
        );

        fireEvent.click(screen.getByText('Override base title / description'));
        fireEvent.click(screen.getByRole('button', { name: 'Override for this variant' }));
        fireEvent.click(screen.getByRole('button', { name: 'Override anyway' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

        await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
        const perVariantOverrides = onSave.mock.calls[0][2] as Record<string, { overrides?: { categoryId?: string } }>;
        expect(perVariantOverrides.var_m?.overrides?.categoryId).toBe('cat-tester');
      });

      it('reset-to-shared clears the per-variant category and re-locks it to inherited', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getAllegroCategories: vi.fn().mockResolvedValue([
              { id: 'cat-tester', name: 'Testery perfum', parentId: null, leaf: true },
            ]),
          },
        });
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={makeMultiRow()}
            connection={catalogImplicitConnection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
          { apiClient },
        );

        fireEvent.click(screen.getByText('Override base title / description'));
        fireEvent.click(screen.getByRole('button', { name: 'Override for this variant' }));
        fireEvent.click(screen.getByRole('button', { name: 'Override anyway' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
        expect(screen.getByText('splits listing')).toBeInTheDocument();

        fireEvent.click(screen.getByText(/reset to shared/));
        expect(screen.queryByText('splits listing')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Override for this variant' })).toBeInTheDocument();
      });

      it('renders read-only with no override affordance for a parent-child destination (WooCommerce-like)', () => {
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={makeMultiRow()}
            connection={parentChildConnection}
            canBrowseCategories={false}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
        );

        fireEvent.click(screen.getByText('Override base title / description'));
        expect(screen.queryByRole('button', { name: 'Override for this variant' })).not.toBeInTheDocument();
        expect(screen.getByText(/cannot be overridden per variant here/)).toBeInTheDocument();
      });

      it('renders read-only with no override affordance when the adapter declares no variantGrouping (locked default)', () => {
        renderWithProviders(
          <BulkEditModal
            open
            onOpenChange={() => undefined}
            row={makeMultiRow()}
            connection={connection}
            canBrowseCategories={true}
            currency="PLN"
            defaults={DEFAULTS}
            focusVariantId="var_m"
            onSave={() => undefined}
          />,
        );

        fireEvent.click(screen.getByText('Override base title / description'));
        expect(screen.queryByRole('button', { name: 'Override for this variant' })).not.toBeInTheDocument();
      });
    });

    it('emits a per-variant EAN override when the operator edits a sibling EAN', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      // Replace var_m's EAN with a different valid GTIN-13.
      fireEvent.change(screen.getByLabelText('EAN for Rozmiar: M'), {
        target: { value: '5901234567897' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<string, { overrides?: { ean?: string } }>;
      expect(perVariant.var_m?.overrides?.ean).toBe('5901234567897');
      // The untouched sibling writes no EAN override.
      expect(perVariant.var_s?.overrides?.ean).toBeUndefined();
      // Inclusion map covers both siblings.
      const included = onSave.mock.calls[0][3] as Record<string, boolean>;
      expect(included).toEqual({ var_s: true, var_m: true });
    });

    it('should inherit the base title and price when a variant clears them, and say so', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      const title = screen.getByLabelText('Title for Rozmiar: M');
      const baseTitle = (title as HTMLInputElement).value;
      expect(baseTitle).not.toBe('');
      fireEvent.change(title, { target: { value: '' } });
      expect(title).toHaveAttribute('placeholder', baseTitle);
      const price = screen.getByLabelText('Price for Rozmiar: M');
      fireEvent.change(price, { target: { value: '' } });
      expect(price).toHaveAttribute('placeholder', '12.00');
      expect(screen.getAllByText(/Left empty, this variant uses the base value/)).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<
        string,
        { price?: unknown; overrides?: { title?: string } }
      >;
      // An empty title used to be sent as `title: ''` and became the offer's title.
      expect(perVariant.var_m?.overrides?.title).toBeUndefined();
      expect(perVariant.var_m?.price).toBeUndefined();
    });
  });

  describe('per-variant default images', () => {
    const gfx = (n: number): string => `https://shop.example/gfx/${n}.jpg`;

    /** Product 161: gallery 312 (main), 313, 314 (red), 315 (green). */
    function makeImageRow(opts: { withDefaults?: boolean } = {}): BulkWizardRow {
      const withDefaults = opts.withDefaults ?? true;
      const row = makeMultiRow();
      const red: ProductVariant = {
        ...makeVariant('var_s', { ean: '5901520000059', attributes: { Kolor: 'czerwony' } }),
        images: [gfx(314)],
        ...(withDefaults ? { defaultImages: [gfx(314), gfx(312), gfx(313)] } : {}),
      };
      const green: ProductVariant = {
        ...makeVariant('var_m', { ean: '5900531001130', attributes: { Kolor: 'zielony' } }),
        images: [gfx(315)],
        ...(withDefaults ? { defaultImages: [gfx(315), gfx(312), gfx(313)] } : {}),
      };
      return {
        ...row,
        product: row.product
          ? { ...row.product, images: [gfx(312), gfx(313), gfx(314), gfx(315)] }
          : row.product,
        primaryVariant: red,
        // A shared category, so `Save all` has nothing else to block on.
        override: { overrides: { categoryId: 'cat_glass' } },
        variants: [
          makeVariantRow(red, { attributes: { Kolor: 'czerwony' } }),
          makeVariantRow(green, { attributes: { Kolor: 'zielony' } }),
        ],
      };
    }

    function variantImageField(): HTMLElement {
      // The hint under the variant's image strip, in either state.
      const hint = screen.getByText(
        /add or remove to override for this variant|Custom image set for this variant/,
      );
      const field = hint.closest('.bulk-editor__field');
      if (!(field instanceof HTMLElement)) throw new Error('variant image field not found');
      return field;
    }

    function shownImages(): string[] {
      return Array.from(variantImageField().querySelectorAll('img')).map((img) => img.getAttribute('src') ?? '');
    }

    it("shows a single-variant product's images in the order its offer is built with", () => {
      // Product 162: gallery 316 (main), 317; its one variant owns 317, so the
      // offer is built with [317, 316] and the editor must show that order.
      const base = makeRow();
      const variant: ProductVariant = {
        ...base.variants[0].variant,
        images: [gfx(317)],
        defaultImages: [gfx(317), gfx(316)],
      };
      const row: BulkWizardRow = {
        ...base,
        product: base.product ? { ...base.product, images: [gfx(316), gfx(317)] } : base.product,
        primaryVariant: variant,
        variants: [{ ...base.variants[0], variant }],
      };
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={row}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={() => undefined}
        />,
      );

      const shown = Array.from(document.querySelectorAll('img'))
        .map((img) => img.getAttribute('src') ?? '')
        .filter((src) => src.startsWith('https://shop.example/gfx/'));
      expect(shown).toEqual([gfx(317), gfx(316)]);
    });

    it("shows the variant's own resolved default images and says so", () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeImageRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_s"
          onSave={() => undefined}
        />,
      );

      expect(shownImages()).toEqual([gfx(314), gfx(312), gfx(313)]);
      expect(
        screen.getByText(/This variant's default: its own images first, other variants' images left out/),
      ).toBeInTheDocument();
    });

    it('falls back to the base images with the old copy when the API resolved no default', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeImageRow({ withDefaults: false })}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_s"
          onSave={() => undefined}
        />,
      );

      expect(shownImages()).toEqual([gfx(312), gfx(313), gfx(314), gfx(315)]);
      expect(screen.getByText(/Inherits the base images/)).toBeInTheDocument();
    });

    it("keeps an edit to one variant's images out of its siblings and the shared base", async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeImageRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_s"
          onSave={onSave}
        />,
      );

      // Drop red's own picture (the first thumbnail of its default list).
      fireEvent.click(within(variantImageField()).getAllByRole('button', { name: 'Remove image' })[0]);
      expect(shownImages()).toEqual([gfx(312), gfx(313)]);

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });

      const base = onSave.mock.calls[0][1] as { overrides?: { imageUrls?: string[] } };
      const perVariant = onSave.mock.calls[0][2] as Record<
        string,
        { overrides?: { imageUrls?: string[] } }
      >;
      expect(perVariant.var_s?.overrides?.imageUrls).toEqual([gfx(312), gfx(313)]);
      // Green keeps publishing its own default (no override sent), and the
      // shared base carries no image set that would reach every sibling.
      expect(perVariant.var_m?.overrides?.imageUrls).toBeUndefined();
      expect(base.overrides?.imageUrls).toBeUndefined();
    });

    function renderVariantEditor(onSave: (...args: unknown[]) => void = () => undefined): void {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeImageRow()}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_s"
          onSave={onSave}
        />,
      );
    }

    function typeVariantImage(value: string): void {
      const field = variantImageField();
      fireEvent.click(within(field).getByRole('button', { name: 'Add image' }));
      fireEvent.change(within(field).getByRole('textbox', { name: 'New image URL' }), {
        target: { value },
      });
      fireEvent.click(within(field).getByRole('button', { name: 'Add' }));
    }

    it('should refuse an address that is not a web address and keep the input open', () => {
      renderVariantEditor();

      typeVariantImage('not a url');

      const field = variantImageField();
      const input = within(field).getByRole('textbox', { name: 'New image URL' });
      expect(within(field).getByRole('alert')).toHaveTextContent(
        'This is not a web address. Enter a full image address starting with https:// or http://',
      );
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveValue('not a url');
      expect(shownImages()).toEqual([gfx(314), gfx(312), gfx(313)]);
    });

    it('should refuse an image that is already in the variant list', () => {
      renderVariantEditor();

      typeVariantImage(`  ${gfx(312)}  `);

      expect(within(variantImageField()).getByRole('alert')).toHaveTextContent(
        'This image is already in the list. Enter a different address.',
      );
      expect(shownImages()).toEqual([gfx(314), gfx(312), gfx(313)]);
    });

    it('should add a valid trimmed address to this variant only and save it', async () => {
      const onSave = vi.fn();
      renderVariantEditor(onSave);

      typeVariantImage(`  ${gfx(999)} `);

      expect(within(variantImageField()).queryByRole('alert')).not.toBeInTheDocument();
      expect(within(variantImageField()).queryByRole('textbox', { name: 'New image URL' })).not.toBeInTheDocument();
      expect(shownImages()).toEqual([gfx(314), gfx(312), gfx(313), gfx(999)]);

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<string, { overrides?: { imageUrls?: string[] } }>;
      expect(perVariant.var_s?.overrides?.imageUrls).toEqual([gfx(314), gfx(312), gfx(313), gfx(999)]);
    });

    it('should mark a thumbnail that fails to load and still allow saving', async () => {
      const onSave = vi.fn();
      renderVariantEditor(onSave);

      const field = variantImageField();
      const brokenImg = Array.from(field.querySelectorAll('img')).find(
        (img) => img.getAttribute('src') === gfx(312),
      );
      if (!brokenImg) throw new Error('thumbnail not found');
      fireEvent.error(brokenImg);

      expect(brokenImg.closest('.bulk-editor__img-thumb')).toHaveClass('bulk-editor__img-thumb--broken');
      expect(within(field).getByText('Not loading')).toBeInTheDocument();
      expect(
        within(field).getByText(
          '1 image could not be loaded. The address may be wrong or may not point to an image. Remove it or use another address.',
        ),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
    });

    it('should clear the broken marker once the broken image is removed', () => {
      renderVariantEditor();

      const field = variantImageField();
      const thumbs = Array.from(field.querySelectorAll('img'));
      fireEvent.error(thumbs[1]);
      expect(within(field).getByText('Not loading')).toBeInTheDocument();

      fireEvent.click(within(field).getAllByRole('button', { name: 'Remove image' })[1]);

      expect(within(variantImageField()).queryByText('Not loading')).not.toBeInTheDocument();
      expect(within(variantImageField()).queryByText(/could not be loaded/)).not.toBeInTheDocument();
    });
  });

  describe('simple offer image address validation', () => {
    const imageA = 'https://shop.example/gfx/1.jpg';

    function renderSimpleEditor(): void {
      const row = makeRow();
      row.product!.images = [imageA];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={row}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={() => undefined}
        />,
      );
    }

    function baseImageField(): HTMLElement {
      const hint = screen.getByText(/Master image set for this offer/);
      const field = hint.closest('.bulk-editor__field');
      if (!(field instanceof HTMLElement)) throw new Error('base image field not found');
      return field;
    }

    function baseImages(): string[] {
      return Array.from(baseImageField().querySelectorAll('img')).map((img) => img.getAttribute('src') ?? '');
    }

    function typeBaseImage(value: string): void {
      const field = baseImageField();
      if (within(field).queryByRole('textbox', { name: 'New image URL' }) === null) {
        fireEvent.click(within(field).getByRole('button', { name: 'Add image' }));
      }
      fireEvent.change(within(field).getByRole('textbox', { name: 'New image URL' }), {
        target: { value },
      });
      fireEvent.click(within(field).getByRole('button', { name: 'Add' }));
    }

    it('should refuse "not a url" and add nothing', () => {
      renderSimpleEditor();

      typeBaseImage('not a url');

      expect(within(baseImageField()).getByRole('alert')).toHaveTextContent(/This is not a web address/);
      expect(baseImages()).toEqual([imageA]);
    });

    it('should refuse a javascript: address', () => {
      renderSimpleEditor();

      typeBaseImage('javascript:alert(1)');

      expect(within(baseImageField()).getByRole('alert')).toHaveTextContent(/This is not a web address/);
      expect(baseImages()).toEqual([imageA]);
    });

    it('should ask for an address when Add is pressed on an empty input', () => {
      renderSimpleEditor();

      typeBaseImage('   ');

      expect(within(baseImageField()).getByRole('alert')).toHaveTextContent(
        'Enter an image address, starting with https://.',
      );
    });

    it('should clear the error as soon as the address is edited', () => {
      renderSimpleEditor();

      typeBaseImage('not a url');
      fireEvent.change(within(baseImageField()).getByRole('textbox', { name: 'New image URL' }), {
        target: { value: 'https://' },
      });

      expect(within(baseImageField()).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('should add a valid address after correcting a refused one', () => {
      renderSimpleEditor();

      typeBaseImage('not a url');
      typeBaseImage('https://example.com/file.jpg');

      expect(within(baseImageField()).queryByRole('alert')).not.toBeInTheDocument();
      expect(baseImages()).toEqual([imageA, 'https://example.com/file.jpg']);
    });

    it('should refuse a duplicate of an image already in the list', () => {
      renderSimpleEditor();

      typeBaseImage(imageA);

      expect(within(baseImageField()).getByRole('alert')).toHaveTextContent(
        'This image is already in the list. Enter a different address.',
      );
      expect(baseImages()).toEqual([imageA]);
    });

    it('should mark a thumbnail that fails to load', () => {
      renderSimpleEditor();
      typeBaseImage('https://example.com/file.pdf');

      const pdfImg = Array.from(baseImageField().querySelectorAll('img')).find(
        (img) => img.getAttribute('src') === 'https://example.com/file.pdf',
      );
      if (!pdfImg) throw new Error('thumbnail not found');
      fireEvent.error(pdfImg);

      expect(pdfImg.closest('.bulk-editor__img-thumb')).toHaveClass('bulk-editor__img-thumb--broken');
      expect(within(baseImageField()).getByText(/1 image could not be loaded/)).toBeInTheDocument();

      // A later successful load clears it - the failure may have been transient.
      fireEvent.load(pdfImg);
      expect(within(baseImageField()).queryByText(/could not be loaded/)).not.toBeInTheDocument();
    });
  });

  describe('per-product pricing/stock policy (#1741)', () => {
    it('renders Price/Stock policy selects seeded from the batch policy on the multi-variant base scope', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          pricingPolicy={{ mode: 'markup', percent: 15 }}
          stockPolicy={{ mode: 'use-master' }}
          onSave={() => undefined}
        />,
      );
      expect(screen.getByLabelText('Price policy')).toHaveValue('markup');
      expect(screen.getByLabelText('Stock policy')).toHaveValue('use-master');
      expect(screen.getByLabelText('Markup percent')).toHaveValue('15');
    });

    it('keeps the simple product on explicit Price/Stock inputs (no policy selects)', () => {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          pricingPolicy={{ mode: 'markup', percent: 15 }}
          stockPolicy={{ mode: 'use-master' }}
          onSave={() => undefined}
        />,
      );
      expect(screen.queryByLabelText('Price policy')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Stock policy')).not.toBeInTheDocument();
    });

    it('emits a per-product policy override only when it diverges from the batch default', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          pricingPolicy={{ mode: 'use-master' }}
          stockPolicy={{ mode: 'use-master' }}
          onSave={onSave}
        />,
      );

      // Diverge pricing to Flat 99; leave stock inheriting the batch default.
      fireEvent.change(screen.getByLabelText('Price policy'), { target: { value: 'flat' } });
      fireEvent.change(screen.getByLabelText('Flat price'), { target: { value: '99' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as {
        pricingPolicy?: { mode: string; amount?: number };
        stockPolicy?: { mode: string };
      };
      expect(baseOverride.pricingPolicy).toEqual({ mode: 'flat', amount: 99 });
      // Stock left on the batch default -> no override emitted.
      expect(baseOverride.stockPolicy).toBeUndefined();
    });

    it('emits no policy override when the operator leaves both selects on the batch default', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeMultiRow()}
          connection={connection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          pricingPolicy={{ mode: 'markup', percent: 10 }}
          stockPolicy={{ mode: 'use-master' }}
          onSave={onSave}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as {
        pricingPolicy?: unknown;
        stockPolicy?: unknown;
      };
      expect(baseOverride.pricingPolicy).toBeUndefined();
      expect(baseOverride.stockPolicy).toBeUndefined();
    });
  });

  // #1741 - the EAN/GTIN category parameter is hidden from the rendered
  // category-parameters UI (base + variant); its value is owned by the dedicated
  // offer-EAN field and re-injected into the submitted parameters[].
  describe('de-duplicated EAN category parameter (#1741)', () => {
    const eanParam = {
      id: 'p_ean',
      name: 'EAN (GTIN)',
      type: 'string',
      required: false,
      restrictions: {},
      section: 'product',
    };
    // A neutral, non-EAN, non-grouping param so it renders as its own field in
    // both scopes (avoids the base-only Marka/Stan read-only branch).
    const materialParam = {
      id: 'p_material',
      name: 'Material',
      type: 'string',
      required: false,
      restrictions: {},
      section: 'product',
    };

    it('filters the EAN/GTIN param out of the base-scope category-parameters step', () => {
      mockCategoryParameters = [eanParam, materialParam];
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={() => undefined}
        />,
      );

      const step = screen.getByTestId('category-parameters-step');
      expect(step).toHaveTextContent('Material');
      expect(step).not.toHaveTextContent('EAN');
    });

    it('injects the dedicated offer-EAN into the submitted parameters[] GTIN slot on a simple product', async () => {
      mockCategoryParameters = [eanParam];
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeRow(), resolvedCategoryId: 'cat-1' }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={onSave}
        />,
      );

      // Master barcode ('590') pre-fills the dedicated offer-EAN field.
      const eanField = screen.getByLabelText('EAN (GTIN)');
      expect(eanField).toHaveValue('590');
      fireEvent.change(eanField, { target: { value: '5901234123457' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as {
        overrides?: { parameters?: Array<{ id: string; values?: string[]; section: string }> };
      };
      expect(baseOverride.overrides?.parameters).toEqual([
        { id: 'p_ean', values: ['5901234123457'], section: 'product' },
      ]);
    });

    it('hides the EAN/GTIN param in a variant scope and injects the master EAN into its parameters[] slot', async () => {
      mockCategoryParameters = [eanParam, materialParam];
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...makeMultiRow(), resolvedCategoryId: 'cat-1' }}
          connection={connection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          focusVariantId="var_m"
          onSave={onSave}
        />,
      );

      // The dedicated per-variant EAN field is present and pre-filled from master;
      // the borrowed EAN category parameter is NOT rendered as its own field.
      expect(screen.getByLabelText('EAN for Rozmiar: M')).toHaveValue('5900531001130');
      expect(screen.queryByLabelText('EAN (GTIN) for Rozmiar: M')).not.toBeInTheDocument();
      // A non-EAN param still renders as a variant field.
      expect(screen.getByLabelText('Material for Rozmiar: M')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const perVariant = onSave.mock.calls[0][2] as Record<
        string,
        { overrides?: { parameters?: Array<{ id: string; values?: string[]; section: string }> } }
      >;
      expect(perVariant.var_m?.overrides?.parameters).toContainEqual({
        id: 'p_ean',
        values: ['5900531001130'],
        section: 'product',
      });
    });
  });

  // #4631 - Empik's pack quantity is the operator's to fill, except on a
  // multipack, whose size OpenLinker states itself.
  describe('pack quantity on Empik (#4631)', () => {
    const empikConnection: Connection = {
      ...connection,
      id: 'conn_empik',
      name: 'My Empik',
      platformType: 'empik',
    };
    const parameter = (id: string, name: string): Record<string, unknown> => ({
      id,
      name,
      type: 'string',
      required: false,
      restrictions: {},
      section: 'product',
    });

    beforeEach(() => {
      mockCategoryParameters = [
        parameter('2039', 'Liczba sztuk w opakowaniu'),
        parameter('p_material', 'Material'),
      ];
    });

    function renderEditor(row: BulkWizardRow, packs: string[], focusVariantId?: string): void {
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={{ ...row, resolvedCategoryId: 'cat-1' }}
          connection={empikConnection}
          canBrowseCategories={true}
          currency="PLN"
          defaults={DEFAULTS}
          onSave={() => undefined}
          focusVariantId={focusVariantId}
          packQuantities={new Map(packs.map((id) => [id, 6]))}
        />,
      );
    }

    it('should show the field for a set or a plain product', () => {
      renderEditor(makeRow(), []);
      expect(screen.getByTestId('category-parameters-step')).toHaveTextContent(
        'Liczba sztuk w opakowaniu',
      );
    });

    it('should hide the field for a multipack and keep the others', () => {
      renderEditor(makeRow(), ['var_1']);
      const step = screen.getByTestId('category-parameters-step');
      expect(step).toHaveTextContent('Material');
      expect(step).not.toHaveTextContent('Liczba sztuk w opakowaniu');
    });

    it('should hide the field only on the sibling that is a multipack', () => {
      renderEditor(makeMultiRow(), ['var_m'], 'var_m');
      expect(screen.getByTestId('category-parameters-step')).toHaveTextContent(
        'Liczba sztuk w opakowaniu',
      );
      expect(screen.getByLabelText('Material for Rozmiar: M')).toBeInTheDocument();
      expect(
        screen.queryByLabelText('Liczba sztuk w opakowaniu for Rozmiar: M'),
      ).not.toBeInTheDocument();
    });
  });

  // #1530 - per-row delivery-price-list override in the bulk edit modal.
  describe('delivery price list override (#1530)', () => {
    it('inherits the batch default and saves no per-row override when left unchanged', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={erliConnection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          batchDeliveryPriceList="*"
          onSave={onSave}
        />,
        { apiClient: erliApiClient() },
      );

      await screen.findByRole('option', { name: 'Kurier' }, { timeout: 4000 });
      expect(screen.getByLabelText('Delivery price list')).toHaveValue('*');
      expect(screen.getByText('Batch default')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as {
        overrides?: { platformParams?: Record<string, unknown> };
      };
      expect(baseOverride.overrides?.platformParams?.deliveryPriceList).toBeUndefined();
    });

    it('writes the per-row override so it wins over the batch default', async () => {
      const onSave = vi.fn();
      renderWithProviders(
        <BulkEditModal
          open
          onOpenChange={() => undefined}
          row={makeRow()}
          connection={erliConnection}
          canBrowseCategories={false}
          currency="PLN"
          defaults={DEFAULTS}
          batchDeliveryPriceList="*"
          onSave={onSave}
        />,
        { apiClient: erliApiClient() },
      );

      await screen.findByRole('option', { name: 'Kurier' }, { timeout: 4000 });
      fireEvent.change(screen.getByLabelText('Delivery price list'), {
        target: { value: 'Kurier' },
      });

      expect(screen.getByRole('button', { name: 'Reset to batch default' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

      await waitFor(() => { expect(onSave).toHaveBeenCalledTimes(1); });
      const baseOverride = onSave.mock.calls[0][1] as {
        overrides?: { platformParams?: Record<string, unknown> };
      };
      expect(baseOverride.overrides?.platformParams?.deliveryPriceList).toBe('Kurier');
    });
  });
});

describe('BulkEditModal for a bundle (#3520)', () => {
  const bundle: BundleOfferPreviewOk = {
    variantId: 'var_1',
    status: 'ok',
    suggestedCategoryId: '74035',
    availableSets: 4,
    limitingComponentVariantId: 'c1',
    components: [
      {
        variantId: 'c1',
        productId: 'p-c1',
        name: 'Kawa 250 g',
        sku: 'KAW-250',
        quantity: 1,
        giftSlot: false,
        imageUrl: null,
        mode: 'own-offer',
        externalOfferId: '778',
        cardCategoryId: '74035',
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
        mode: 'new-product',
        problems: [],
      },
    ],
  };

  function renderBundle(): void {
    renderWithProviders(
      <BulkEditModal
        open
        onOpenChange={() => undefined}
        row={makeRow()}
        connection={connection}
        canBrowseCategories={true}
        currency="PLN"
        defaults={DEFAULTS}
        onSave={vi.fn()}
        bundles={new Map([['var_1', bundle]])}
      />,
    );
  }

  it('should say the product is a set instead of a simple product', () => {
    renderBundle();
    expect(screen.getByText('Set · 2 products')).toBeInTheDocument();
    expect(screen.queryByText('Simple product · no variants')).not.toBeInTheDocument();
  });

  it('should list the components on the marketplace with their modes', () => {
    renderBundle();
    expect(screen.getByText('Set contents on Allegro')).toBeInTheDocument();
    expect(screen.getByText('Kubek 350 ml')).toBeInTheDocument();
    expect(screen.getByText('your offer 778')).toBeInTheDocument();
    expect(screen.getByText('new product')).toBeInTheDocument();
  });

  it('should explain that a set needs no barcode of its own', () => {
    renderBundle();
    expect(screen.getByText(/A set does not need its own barcode/)).toBeInTheDocument();
  });

  it('should not ask for single-product category parameters', () => {
    renderBundle();
    expect(screen.queryByTestId('category-parameters-step')).not.toBeInTheDocument();
  });
});
