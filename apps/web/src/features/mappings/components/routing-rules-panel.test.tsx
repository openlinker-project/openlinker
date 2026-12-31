/**
 * RoutingRulesPanel tests (#836)
 *
 * @module apps/web/src/features/mappings/components
 */

import type { ComponentProps } from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { RoutingRulesPanel } from './routing-rules-panel';
import type { MappingsApi } from '../api/mappings.api';
import type {
  CandidateProcessor,
  MappingOption,
  RoutingRule,
} from '../api/mappings.types';
import type { Connection } from '../../connections';
import type { ShippingServiceOption } from '../../shipments';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages } from '../../../shared/i18n';

const DELIVERY_METHODS: MappingOption[] = [
  { value: 'm1', label: 'InPost Paczkomat' },
  { value: 'm2', label: 'Kurier24' },
];

const CANDIDATES: CandidateProcessor[] = [
  { processorKind: 'omp_fulfilled', processorConnectionId: 'conn_ps' },
  { processorKind: 'source_brokered', processorConnectionId: 'conn_allegro' },
  { processorKind: 'ol_managed_carrier', processorConnectionId: 'conn_inpost' },
];

const CONNECTIONS: Connection[] = [
  { ...sampleConnection, id: 'conn_ps', name: 'My Shop' },
  { ...sampleConnection, id: 'conn_allegro', name: 'Allegro Main' },
  { ...sampleConnection, id: 'conn_inpost', name: 'InPost' },
];

interface RoutingMocks {
  rules?: RoutingRule[];
  candidates?: CandidateProcessor[];
  replace?: ReturnType<typeof vi.fn>;
}

function buildApiClient(mocks: RoutingMocks = {}): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    mappings: {
      getRoutingRules: vi.fn().mockResolvedValue(mocks.rules ?? []),
      getRoutingCandidates: vi.fn().mockResolvedValue(mocks.candidates ?? CANDIDATES),
      replaceRoutingRules: (mocks.replace ??
        vi.fn().mockResolvedValue([])) as MappingsApi['replaceRoutingRules'],
    },
    connections: {
      list: vi.fn().mockResolvedValue(CONNECTIONS),
    },
  });
}

function renderPanel(
  apiClient: ReturnType<typeof createMockApiClient>,
  props: Partial<ComponentProps<typeof RoutingRulesPanel>> = {},
): void {
  renderWithProviders(
    <RoutingRulesPanel
      connectionId="conn_1"
      sourceLabel="Allegro"
      deliveryMethods={DELIVERY_METHODS}
      deliveryMethodsLoading={false}
      deliveryMethodsError={null}
      {...props}
    />,
    // The parcel controls are gated on `connections:write`, which only a
    // signed-in session carries.
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
}

describe('RoutingRulesPanel', () => {
  afterEach(cleanup);

  it('shows the loading state while delivery methods load', () => {
    renderPanel(buildApiClient(), { deliveryMethodsLoading: true });
    expect(screen.getByText('Loading fulfilment routing')).toBeInTheDocument();
  });

  it('shows the error state when delivery methods fail to load', async () => {
    renderPanel(buildApiClient(), { deliveryMethodsError: new Error('boom') });
    // The panel's own queries settle first; once they do, the injected
    // delivery-methods error wins over the (loaded) empty data.
    expect(
      await screen.findByText('Unable to load routing configuration'),
    ).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status.other)).toBeInTheDocument();
  });

  it('shows the empty state when the source reports no delivery methods', async () => {
    renderPanel(buildApiClient(), { deliveryMethods: [] });
    expect(
      await screen.findByText(/reported no delivery methods to route/i),
    ).toBeInTheDocument();
  });

  it('defaults every method to the OMP and offers only non-OMP divert options', async () => {
    renderPanel(buildApiClient());

    const select = await screen.findByRole('combobox', {
      name: /Fulfilment processor for InPost Paczkomat/i,
    });
    // Default selection is rule-absence.
    expect(select).toHaveValue('__default__');

    const optionLabels = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent ?? '');
    // Default option is data-driven from the omp_fulfilled candidate's connection.
    expect(optionLabels.some((l) => /My Shop \(default\)/.test(l))).toBe(true);
    // Options are short names, grouped by what happens (#3958): the shop's
    // default on one side, the label OpenLinker buys on the other.
    const groups = Array.from(select.querySelectorAll('optgroup')).map((g) => g.getAttribute('label'));
    expect(groups).toEqual(['Your shop ships it', 'OpenLinker buys the label']);
    const labelGroup = select.querySelectorAll('optgroup')[1];
    // omp_fulfilled is the default - never offered as an explicit divert option.
    expect(within(select.querySelectorAll('optgroup')[0] as HTMLElement).getAllByRole('option')).toHaveLength(1);
    // The two non-OMP candidates ARE offered: the brokered one named after the source.
    const labelOptions = Array.from(labelGroup.querySelectorAll('option')).map((o) => o.textContent ?? '');
    expect(labelOptions).toHaveLength(2);
    expect(labelOptions.some((l) => /Allegro shipping/.test(l))).toBe(true);
  });

  it('persists only diverted methods via the replace-all mutation', async () => {
    const replace = vi.fn().mockResolvedValue([]);
    renderPanel(buildApiClient({ replace }));

    const select = await screen.findByRole('combobox', {
      name: /Fulfilment processor for InPost Paczkomat/i,
    });
    fireEvent.change(select, { target: { value: 'source_brokered::conn_allegro' } });

    expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('conn_1', {
        items: [
          {
            sourceDeliveryMethodId: 'm1',
            processorKind: 'source_brokered',
            processorConnectionId: 'conn_allegro',
          },
        ],
      });
    });
  });

  it('pre-populates a saved rule and stays clean until edited', async () => {
    const rules: RoutingRule[] = [
      {
        id: 'r1',
        sourceConnectionId: 'conn_1',
        sourceDeliveryMethodId: 'm1',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn_inpost',
      },
    ];
    renderPanel(buildApiClient({ rules }));

    const select = await screen.findByRole('combobox', {
      name: /Fulfilment processor for InPost Paczkomat/i,
    });
    await waitFor(() => {
      expect(select).toHaveValue('ol_managed_carrier::conn_inpost');
    });
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('keeps the distinguishing suffix visible when methods share a label and id prefix (#1776 follow-up)', async () => {
    // Erli returns groups that share a label and a long common id prefix, with
    // the distinguishing part (weight) at the END of the id. Front-truncation
    // (`slice(0,8)`) collapsed these into identical `erliDPDK…` hints; the
    // middle-ellipsis keeps the suffix visible so the rows stay distinguishable.
    const methods: MappingOption[] = [
      { value: 'erliDPDKurier5kg', label: 'ERLI DPD Kurier' },
      { value: 'erliDPDKurier20kg', label: 'ERLI DPD Kurier' },
    ];
    renderPanel(buildApiClient(), { deliveryMethods: methods });

    // Two methods with the same name keep their id hint inline; a unique name carries it as a tooltip only (#3958).
    expect(await screen.findByText('erliDP…r5kg')).toBeInTheDocument();
    expect(screen.getByText('erliDP…20kg')).toBeInTheDocument();
    // The old front-truncated hint that made the two rows identical is gone.
    expect(screen.queryByText('erliDPD…')).not.toBeInTheDocument();
    expect(screen.queryByText('erliDPDK…')).not.toBeInTheDocument();
  });

  describe('routing-split bar (#1739)', () => {
    function legendEntry(container: HTMLElement, label: string): HTMLElement {
      const entry = Array.from(
        container.querySelectorAll<HTMLElement>('.routing-split__key'),
      ).find((el) => (el.textContent ?? '').includes(label));
      if (!entry) throw new Error(`No legend entry for ${label}`);
      return entry;
    }

    it('counts saved rules per processor with the rest in the default bucket', async () => {
      const rules: RoutingRule[] = [
        {
          id: 'r1',
          sourceConnectionId: 'conn_1',
          sourceDeliveryMethodId: 'm1',
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'conn_inpost',
        },
      ];
      const { container } = renderWithProviders(
        <RoutingRulesPanel
          connectionId="conn_1"
          sourceLabel="Allegro"
          deliveryMethods={DELIVERY_METHODS}
          deliveryMethodsLoading={false}
          deliveryMethodsError={null}
        />,
        { apiClient: buildApiClient({ rules }) },
      );

      await screen.findByRole('combobox', {
        name: /Fulfilment processor for InPost Paczkomat/i,
      });
      await waitFor(() => {
        expect(legendEntry(container, 'InPost')).toHaveTextContent('1');
      });
      // m2 has no rule → default bucket, labeled from the omp candidate.
      expect(legendEntry(container, 'My Shop')).toHaveTextContent('1');
    });

    it('recomputes the split live when a selection changes, before saving', async () => {
      const { container } = renderWithProviders(
        <RoutingRulesPanel
          connectionId="conn_1"
          sourceLabel="Allegro"
          deliveryMethods={DELIVERY_METHODS}
          deliveryMethodsLoading={false}
          deliveryMethodsError={null}
        />,
        { apiClient: buildApiClient() },
      );

      const select = await screen.findByRole('combobox', {
        name: /Fulfilment processor for InPost Paczkomat/i,
      });
      await waitFor(() => {
        expect(legendEntry(container, 'My Shop')).toHaveTextContent('2');
      });

      fireEvent.change(select, { target: { value: 'ol_managed_carrier::conn_inpost' } });

      expect(legendEntry(container, 'InPost')).toHaveTextContent('1');
      expect(legendEntry(container, 'My Shop')).toHaveTextContent('1');
      // Live preview only — nothing saved yet.
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });

    it('renders Erli-shaped string method ids and saves their rules through the same flow', async () => {
      const erliMethods: MappingOption[] = [
        { value: 'erliPaczkomat', label: 'ERLI InPost Paczkomaty 24/7' },
        { value: 'dpdCod', label: 'Kurier DPD Pobranie' },
      ];
      const replace = vi.fn().mockResolvedValue([]);
      renderPanel(buildApiClient({ replace }), { deliveryMethods: erliMethods });

      const select = await screen.findByRole('combobox', {
        name: /Fulfilment processor for ERLI InPost Paczkomaty/i,
      });
      fireEvent.change(select, { target: { value: 'ol_managed_carrier::conn_inpost' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith('conn_1', {
          items: [
            {
              sourceDeliveryMethodId: 'erliPaczkomat',
              processorKind: 'ol_managed_carrier',
              processorConnectionId: 'conn_inpost',
            },
          ],
        });
      });
    });
  });

  describe('parcel profile (#3652)', () => {
    const RULE: RoutingRule = {
      id: 'r1',
      sourceConnectionId: 'conn_1',
      sourceDeliveryMethodId: 'm1',
      processorKind: 'ol_managed_carrier',
      processorConnectionId: 'conn_inpost',
    };

    it('should show a one-line summary for a rule that carries a profile', async () => {
      renderPanel(
        buildApiClient({
          rules: [
            { ...RULE, lengthMm: 300, widthMm: 200, heightMm: 100, defaultWeightGrams: 500 },
          ],
        }),
      );
      // The summary shares one line with its "Default parcel" label, so the
      // whole line is the text a single element carries.
      expect(
        await screen.findByText('Default parcel: Box 30 x 20 x 10 cm, 0.5 kg'),
      ).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Edit parcel' })).toBeInTheDocument();
    });

    it('should offer no parcel controls for a default-routed method', async () => {
      renderPanel(buildApiClient());
      await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
      expect(screen.queryByRole('button', { name: 'Set parcel' })).not.toBeInTheDocument();
    });

    it('should save cm and kg as mm and g', async () => {
      const replace = vi.fn().mockResolvedValue([]);
      renderPanel(buildApiClient({ rules: [RULE], replace }));

      fireEvent.click(await screen.findByRole('button', { name: 'Set parcel' }));
      fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '30' } });
      fireEvent.change(screen.getByLabelText('Width (cm)'), { target: { value: '20' } });
      fireEvent.change(screen.getByLabelText('Height (cm)'), { target: { value: '10' } });
      fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '0.5' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith('conn_1', {
          items: [
            expect.objectContaining({
              sourceDeliveryMethodId: 'm1',
              parcelTemplate: null,
              lengthMm: 300,
              widthMm: 200,
              heightMm: 100,
              defaultWeightGrams: 500,
            }),
          ],
        });
      });
    });

    it('should send explicit nulls when a stored profile is cleared', async () => {
      const replace = vi.fn().mockResolvedValue([]);
      renderPanel(
        buildApiClient({
          rules: [{ ...RULE, lengthMm: 300, widthMm: 200, heightMm: 100, defaultWeightGrams: 500 }],
          replace,
        }),
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Edit parcel' }));
      fireEvent.click(screen.getByRole('button', { name: 'Clear parcel' }));
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith('conn_1', {
          items: [
            expect.objectContaining({
              parcelTemplate: null,
              lengthMm: null,
              widthMm: null,
              heightMm: null,
              defaultWeightGrams: null,
            }),
          ],
        });
      });
    });

    it('should refuse a partial box in the dialog', async () => {
      renderPanel(buildApiClient({ rules: [RULE] }));
      fireEvent.click(await screen.findByRole('button', { name: 'Set parcel' }));
      fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '30' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/together/);
    });

    it('should refuse a box above the server ceiling in the dialog in its own words', async () => {
      renderPanel(buildApiClient({ rules: [RULE] }));
      fireEvent.click(await screen.findByRole('button', { name: 'Set parcel' }));
      fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '30' } });
      fireEvent.change(screen.getByLabelText('Width (cm)'), { target: { value: '20' } });
      fireEvent.change(screen.getByLabelText('Height (cm)'), { target: { value: '9999' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Length, width and height must each be 500 cm or less.',
      );
    });

    it('should save a typed carrier code when the operator picks the other-code option', async () => {
      const replace = vi.fn().mockResolvedValue([]);
      renderPanel(buildApiClient({ rules: [RULE], replace }));

      fireEvent.click(await screen.findByRole('button', { name: 'Set parcel' }));
      fireEvent.change(screen.getByLabelText('Size'), { target: { value: '__other__' } });
      fireEvent.change(screen.getByLabelText('Carrier size code'), { target: { value: 'A' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith('conn_1', {
          items: [expect.objectContaining({ sourceDeliveryMethodId: 'm1', parcelTemplate: 'A' })],
        });
      });
    });

    it('should refuse an empty carrier code when the other-code option is chosen', async () => {
      renderPanel(buildApiClient({ rules: [RULE] }));
      fireEvent.click(await screen.findByRole('button', { name: 'Set parcel' }));
      fireEvent.change(screen.getByLabelText('Size'), { target: { value: '__other__' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/Enter the carrier size code/);
    });

    it('should open a stored code outside the listed sizes in the free-text field', async () => {
      renderPanel(buildApiClient({ rules: [{ ...RULE, parcelTemplate: 'paczkomat-B' }] }));
      fireEvent.click(await screen.findByRole('button', { name: 'Edit parcel' }));
      expect(screen.getByLabelText('Carrier size code')).toHaveValue('paczkomat-B');
    });

    it('should not send profile keys for a rule that never had one', async () => {
      const replace = vi.fn().mockResolvedValue([]);
      renderPanel(buildApiClient({ replace }));
      const select = await screen.findByRole('combobox', {
        name: /Fulfilment processor for InPost Paczkomat/i,
      });
      fireEvent.change(select, { target: { value: 'source_brokered::conn_allegro' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith('conn_1', {
          items: [
            {
              sourceDeliveryMethodId: 'm1',
              processorKind: 'source_brokered',
              processorConnectionId: 'conn_allegro',
            },
          ],
        });
      });
    });
  });
});

describe('RoutingRulesPanel layout (#3958)', () => {
  it('shows one "Who ships it" column and no "Routed to" column', async () => {
    renderPanel(buildApiClient());
    await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
    expect(screen.getByRole('heading', { name: 'Who ships each delivery method' })).toBeInTheDocument();
    expect(screen.getAllByText('Who ships it').length).toBeGreaterThan(0);
    expect(screen.queryByText('Routed to')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copy/i })).not.toBeInTheDocument();
  });
});

describe('RoutingRulesPanel embedded in a host (#3958)', () => {
  it('drops its own title and intro when embedded', async () => {
    renderPanel(buildApiClient(), { embedded: true });
    await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
    expect(screen.queryByRole('heading', { name: 'Who ships each delivery method' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Pick who ships each Allegro delivery method/)).not.toBeInTheDocument();
  });

  it('lists the focused delivery method first and marks it', async () => {
    renderPanel(buildApiClient(), { focusMethodId: 'm2' });
    const selects = await screen.findAllByRole('combobox', { name: /Fulfilment processor for/i });
    expect(selects[0]).toHaveAccessibleName(/Kurier24/);
    expect(screen.getByText('This order')).toBeInTheDocument();
  });
});

describe('RoutingRulesPanel carrier service (#4501)', () => {
  const BROKER: Connection = {
    ...sampleConnection,
    id: 'conn_broker',
    name: 'Broker main',
    supportedCapabilities: ['ShippingProviderManager'],
  };
  const SERVICES: ShippingServiceOption[] = [
    { id: 'dpd', name: 'DPD Classic', carrier: 'dpd', methods: ['kurier'] },
    { id: 'ups', name: 'Standard', carrier: 'ups', methods: ['kurier'] },
  ];
  const BROKER_RULE: RoutingRule = {
    id: 'r1',
    sourceConnectionId: 'conn_1',
    sourceDeliveryMethodId: 'm1',
    processorKind: 'ol_managed_carrier',
    processorConnectionId: 'conn_broker',
    providerServiceId: 'dpd',
  };

  function brokerClient(
    mocks: RoutingMocks & { services?: ReturnType<typeof vi.fn> } = {},
  ): ReturnType<typeof createMockApiClient> {
    return createMockApiClient({
      mappings: {
        getRoutingRules: vi.fn().mockResolvedValue(mocks.rules ?? []),
        getRoutingCandidates: vi.fn().mockResolvedValue([
          ...CANDIDATES,
          { processorKind: 'ol_managed_carrier', processorConnectionId: 'conn_broker' },
        ]),
        replaceRoutingRules: (mocks.replace ??
          vi.fn().mockResolvedValue([])) as MappingsApi['replaceRoutingRules'],
      },
      connections: { list: vi.fn().mockResolvedValue([...CONNECTIONS, BROKER]) },
      shipments: {
        listShippingServices: (mocks.services ??
          vi.fn().mockResolvedValue(SERVICES)) as ReturnType<
          typeof createMockApiClient
        >['shipments']['listShippingServices'],
      },
    });
  }

  afterEach(cleanup);

  it('should offer the catalog when the rule routes to a shipping connection', async () => {
    renderPanel(brokerClient({ rules: [BROKER_RULE] }));
    const picker = await screen.findByRole('combobox', { name: 'Carrier service for InPost Paczkomat' });
    expect(picker).toHaveValue('dpd');
    const labels = within(picker).getAllByRole('option').map((o) => o.textContent);
    expect(labels).toEqual(['Connection default service', 'DPD Classic', 'UPS · Standard']);
  });

  it('should show no picker when the connection has no catalog', async () => {
    const services = vi.fn().mockRejectedValue(new ApiError('no catalog', 422, { statusCode: 422 }));
    renderPanel(brokerClient({ rules: [BROKER_RULE], services }));
    await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
    await waitFor(() => {
      expect(services).toHaveBeenCalled();
    });
    expect(screen.queryByRole('combobox', { name: /Carrier service for/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  it('should show no picker for a connection that does not ship labels', async () => {
    const services = vi.fn().mockResolvedValue(SERVICES);
    renderPanel(brokerClient({ services }));
    const select = await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
    fireEvent.change(select, { target: { value: 'source_brokered::conn_allegro' } });
    expect(screen.queryByRole('combobox', { name: /Carrier service for/ })).not.toBeInTheDocument();
    expect(services).not.toHaveBeenCalled();
  });

  it('should send the stored service back when another rule changes', async () => {
    const replace = vi.fn().mockResolvedValue([]);
    renderPanel(brokerClient({ rules: [BROKER_RULE], replace }));
    const other = await screen.findByRole('combobox', { name: /Fulfilment processor for Kurier24/i });
    fireEvent.change(other, { target: { value: 'ol_managed_carrier::conn_inpost' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('conn_1', {
        items: [
          expect.objectContaining({ sourceDeliveryMethodId: 'm1', providerServiceId: 'dpd' }),
          expect.not.objectContaining({ providerServiceId: expect.anything() }),
        ],
      });
    });
  });

  it('should save a newly chosen service', async () => {
    const replace = vi.fn().mockResolvedValue([]);
    renderPanel(brokerClient({ rules: [BROKER_RULE], replace }));
    const picker = await screen.findByRole('combobox', { name: 'Carrier service for InPost Paczkomat' });
    fireEvent.change(picker, { target: { value: 'ups' } });
    expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('conn_1', {
        items: [expect.objectContaining({ sourceDeliveryMethodId: 'm1', providerServiceId: 'ups' })],
      });
    });
  });

  it('should clear the stored service when the rule moves to another processor', async () => {
    const replace = vi.fn().mockResolvedValue([]);
    renderPanel(brokerClient({ rules: [BROKER_RULE], replace }));
    const select = await screen.findByRole('combobox', { name: /Fulfilment processor for InPost Paczkomat/i });
    await waitFor(() => {
      expect(select).toHaveValue('ol_managed_carrier::conn_broker');
    });
    fireEvent.change(select, { target: { value: 'ol_managed_carrier::conn_inpost' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('conn_1', {
        items: [expect.objectContaining({ processorConnectionId: 'conn_inpost', providerServiceId: null })],
      });
    });
  });
});

describe('RoutingRulesPanel - a channel that links parcels by itself (#4739)', () => {
  afterEach(cleanup);

  const BUY_METHODS: MappingOption[] = [
    { value: 'APM', label: 'Paczkomat InPost' },
    { value: 'COURIER', label: 'Kurier InPost' },
  ];
  const BUY_CANDIDATES: CandidateProcessor[] = [
    { processorKind: 'omp_fulfilled', processorConnectionId: 'conn_ps' },
    { processorKind: 'ol_managed_carrier', processorConnectionId: 'conn_inpost' },
    { processorKind: 'ol_managed_carrier', processorConnectionId: 'conn_dpd' },
    { processorKind: 'ol_managed_carrier', processorConnectionId: 'conn_broker' },
  ];
  const BUY_CONNECTIONS: Connection[] = [
    { ...sampleConnection, id: 'conn_buy', name: 'InPost Buy', platformType: 'inpost-vonhalsky' },
    { ...sampleConnection, id: 'conn_ps', name: 'My Shop' },
    { ...sampleConnection, id: 'conn_inpost', name: 'InPost labels', platformType: 'inpost' },
    { ...sampleConnection, id: 'conn_dpd', name: 'DPD', platformType: 'dpd' },
    { ...sampleConnection, id: 'conn_broker', name: 'Furgonetka', platformType: 'furgonetka' },
  ];
  const carrierRule = (method: string, connectionId: string): RoutingRule => ({
    id: `rule-${method}`,
    sourceConnectionId: 'conn_buy',
    sourceDeliveryMethodId: method,
    processorKind: 'ol_managed_carrier',
    processorConnectionId: connectionId,
    parcelProfile: null,
    providerServiceId: null,
  } as unknown as RoutingRule);

  function buyClient(rules: RoutingRule[] = []): ReturnType<typeof createMockApiClient> {
    return createMockApiClient({
      mappings: {
        getRoutingRules: vi.fn().mockResolvedValue(rules),
        getRoutingCandidates: vi.fn().mockResolvedValue(BUY_CANDIDATES),
        getParcelLink: vi.fn().mockResolvedValue({
          linksParcelsByItself: true,
          carrierOnlyDeliveryMethods: ['APM'],
          carriers: [
            { connectionId: 'conn_inpost', verdict: 'links' },
            { connectionId: 'conn_dpd', verdict: 'does-not-link' },
            { connectionId: 'conn_broker', verdict: 'may-not-link' },
          ],
        }),
      },
      connections: { list: vi.fn().mockResolvedValue(BUY_CONNECTIONS) },
    });
  }

  function renderBuy(apiClient: ReturnType<typeof createMockApiClient>): void {
    renderPanel(apiClient, {
      connectionId: 'conn_buy',
      sourceLabel: 'InPost Buy',
      deliveryMethods: BUY_METHODS,
    });
  }

  async function choose(method: string, connectionId: string): Promise<void> {
    const select = await screen.findByRole('combobox', {
      name: new RegExp(`Fulfilment processor for ${method}`),
    });
    await waitFor(() => {
      expect(within(select).getAllByRole('option').length).toBeGreaterThan(2);
    });
    fireEvent.change(select, { target: { value: `ol_managed_carrier::${connectionId}` } });
  }

  it('should warn next to another carrier on the courier method and still let the operator save', async () => {
    const replace = vi.fn().mockResolvedValue([]);
    const apiClient = buyClient();
    apiClient.mappings.replaceRoutingRules = replace as MappingsApi['replaceRoutingRules'];
    renderBuy(apiClient);

    await choose('Kurier InPost', 'conn_dpd');

    expect(await screen.findByText(/InPost will not show this parcel to the buyer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    await waitFor(() => {
      expect(replace).toHaveBeenCalled();
    });
  });

  it('should show the same warning for a rule saved earlier', async () => {
    renderBuy(buyClient([carrierRule('COURIER', 'conn_dpd')]));

    expect(await screen.findByText(/InPost will not show this parcel to the buyer/)).toBeInTheDocument();
  });

  it('should say that a broker parcel may not appear', async () => {
    renderBuy(buyClient());

    await choose('Kurier InPost', 'conn_broker');

    expect(await screen.findByText(/InPost may not show this parcel to the buyer/)).toBeInTheDocument();
  });

  it('should say that only InPost delivers to the locker for another carrier', async () => {
    renderBuy(buyClient());

    await choose('Paczkomat InPost', 'conn_dpd');

    expect(await screen.findByRole('alert')).toHaveTextContent(/Only InPost delivers to an InPost parcel locker/);
  });

  it('should show no warning for an InPost carrier', async () => {
    renderBuy(buyClient());

    await choose('Kurier InPost', 'conn_inpost');

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Fulfilment processor for Kurier InPost/ })).toHaveValue(
        'ol_managed_carrier::conn_inpost',
      );
    });
    expect(screen.queryByTestId('parcel-link-warning')).not.toBeInTheDocument();
  });

  it('should name the refusal of a locker rule by its code', async () => {
    const apiClient = buyClient();
    apiClient.mappings.replaceRoutingRules = vi
      .fn()
      .mockRejectedValue(
        new ApiError('refused', 400, { statusCode: 400, code: 'ROUTING_CARRIER_DOES_NOT_LINK' }),
      ) as MappingsApi['replaceRoutingRules'];
    renderBuy(apiClient);

    await choose('Paczkomat InPost', 'conn_dpd');
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));

    expect(
      await screen.findByText(getMessages('errors').codes.ROUTING_CARRIER_DOES_NOT_LINK),
    ).toBeInTheDocument();
  });
});

describe('RoutingRulesPanel - a channel that sends tracking numbers', () => {
  afterEach(cleanup);

  it('should show no parcel-link warning for any carrier', async () => {
    renderPanel(buildApiClient());

    const select = await screen.findByRole('combobox', {
      name: /Fulfilment processor for Kurier24/i,
    });
    fireEvent.change(select, { target: { value: 'ol_managed_carrier::conn_inpost' } });

    await waitFor(() => {
      expect(select).toHaveValue('ol_managed_carrier::conn_inpost');
    });
    expect(screen.queryByTestId('parcel-link-warning')).not.toBeInTheDocument();
  });
});
