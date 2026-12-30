/**
 * AutomaticLabelsSection - component spec (#2729)
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../shared/api/api-error';
import { messagesIn } from '../../../shared/i18n';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { AutoDispatchRefusalCodeValues } from '../api/auto-dispatch.types';
import { AutomaticLabelsSection } from './automatic-labels-section';

const PARCEL_COPY = messagesIn('mappings', 'en').parcelProfile;

const CONNECTION_ID = 'conn-oms';
const HOLDER = {
  connectionId: CONNECTION_ID,
  name: 'OpenLinker OMS',
  platformType: 'openlinker',
  holdsWork: true,
  autoDispatchEnabled: false,
};

function connection(config: Record<string, unknown>) {
  return {
    id: CONNECTION_ID,
    name: 'OpenLinker OMS',
    platformType: 'openlinker',
    status: 'active',
    config,
    enabledCapabilities: ['FulfillmentExecutor'],
    credentialsBacked: false,
  };
}

function setup(options: {
  config?: Record<string, unknown>;
  canWrite?: boolean;
  settingsReadable?: boolean;
  reportsReadable?: boolean;
  refusals?: unknown;
  preview?: unknown;
}) {
  const getById = vi.fn().mockResolvedValue(connection(options.config ?? {}));
  const update = vi.fn().mockResolvedValue(connection({}));
  const getRefusals = vi
    .fn()
    .mockResolvedValue(
      options.refusals === undefined
        ? { holder: HOLDER, needsInput: [], retrying: [] }
        : options.refusals
    );
  const preview = vi
    .fn()
    .mockResolvedValue(
      options.preview === undefined ? { holder: HOLDER, items: [] } : options.preview
    );
  const onOpenShippingStep = vi.fn();
  const apiClient = createMockApiClient({
    connections: { getById, update },
    autoDispatch: { getRefusals, preview },
  });

  renderWithProviders(
    <AutomaticLabelsSection
      connectionId={CONNECTION_ID}
      canWrite={options.canWrite ?? true}
      writeVisible
      demoReadOnly={false}
      settingsReadable={options.settingsReadable ?? true}
      reportsReadable={options.reportsReadable ?? true}
      onOpenShippingStep={onOpenShippingStep}
    />,
    { apiClient }
  );
  return { getById, update, getRefusals, preview, onOpenShippingStep };
}

function renderSection(apiClient: ReturnType<typeof createMockApiClient>): {
  queryClient: () => QueryClient;
} {
  let client: QueryClient | undefined;
  function Capture(): null {
    client = useQueryClient();
    return null;
  }
  renderWithProviders(
    <>
      <Capture />
      <AutomaticLabelsSection
        connectionId={CONNECTION_ID}
        canWrite
        writeVisible
        demoReadOnly={false}
        settingsReadable
        reportsReadable
        onOpenShippingStep={vi.fn()}
      />
    </>,
    { apiClient }
  );
  return {
    queryClient: () => {
      if (client === undefined) throw new Error('not rendered');
      return client;
    },
  };
}

describe('AutomaticLabelsSection', () => {
  it('should show the stored settings once the connection loads', async () => {
    setup({
      config: {
        autoDispatch: { enabled: true, trigger: 'on-parcel-closed', defaultWeightGrams: 300 },
      },
    });

    expect(await screen.findByLabelText('Buy labels automatically')).toBeChecked();
    expect(screen.getByLabelText(/When the parcel is closed at the bench/)).toBeChecked();
    expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveValue('0.3');
  });

  it('should explain what an empty fallback weight means, not block the save', async () => {
    setup({ config: {} });

    expect(await screen.findByTestId('auto-dispatch-weight-note')).toHaveTextContent(
      'gets no label'
    );
  });

  it('should keep what is being typed when a background refresh fails', async () => {
    const getById = vi.fn().mockResolvedValue(connection({}));
    const { queryClient } = renderSection(
      createMockApiClient({
        connections: { getById },
        autoDispatch: {
          getRefusals: vi.fn().mockResolvedValue({ holder: HOLDER, needsInput: [], retrying: [] }),
        },
      })
    );
    await screen.findByLabelText('Buy labels automatically');
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '0.8' } });

    getById.mockRejectedValue(new Error('down'));
    const callsBefore = getById.mock.calls.length;
    await act(async () => {
      await queryClient().invalidateQueries();
      // The query notifies its observers on the next task.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(getById.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveValue('0.8');
  });

  it('should read a weight typed with a decimal comma', async () => {
    const { update } = setup({ config: {} });
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '0,7' } });
    expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveValue('0,7');
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-save'));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[1]).toMatchObject({
      configPatch: { autoDispatch: { defaultWeightGrams: 700 } },
    });
  });

  it('should patch only the autoDispatch key, carrying what this screen does not own', async () => {
    const { getById, update } = setup({
      config: { sourcingAuthority: { enabled: true }, baseUrl: 'x' },
    });
    // The page loaded one config; by save time the stored key has grown.
    await screen.findByLabelText('Buy labels automatically');
    getById.mockResolvedValue(connection({ autoDispatch: { somethingNew: true } }));

    fireEvent.click(screen.getByLabelText('Buy labels automatically'));
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '0.3' } });
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-save'));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(CONNECTION_ID, {
      configPatch: {
        autoDispatch: {
          somethingNew: true,
          enabled: true,
          trigger: 'on-accept',
          defaultWeightGrams: 300,
        },
      },
    });
  });

  it('should keep what is being typed when the labels are switched off elsewhere', async () => {
    const getById = vi
      .fn()
      .mockResolvedValue(connection({ autoDispatch: { enabled: true, defaultWeightGrams: 700 } }));
    const apiClient = createMockApiClient({
      connections: { getById },
      autoDispatch: {
        getRefusals: vi.fn().mockResolvedValue({ holder: HOLDER, needsInput: [], retrying: [] }),
      },
    });
    const { queryClient } = renderSection(apiClient);
    fireEvent.change(await screen.findByLabelText(/Weight \(kg\)/), { target: { value: '0.95' } });

    getById.mockResolvedValue(
      connection({ autoDispatch: { enabled: false, defaultWeightGrams: 700 } })
    );
    await queryClient().invalidateQueries();

    await waitFor(() =>
      expect(screen.getByLabelText('Buy labels automatically')).not.toBeChecked()
    );
    expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveValue('0.95');
    expect(screen.getByTestId('btn-auto-dispatch-save')).toBeEnabled();
  });

  it('should refuse a half-filled box and a non-positive weight, saving nothing', async () => {
    const { update } = setup({ config: {} });
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-save'));
    expect(await screen.findByTestId('auto-dispatch-parcel-error')).toHaveTextContent(
      PARCEL_COPY.boxIncomplete
    );

    fireEvent.change(screen.getByLabelText('Length (cm)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '-5' } });
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-save'));
    await waitFor(() =>
      expect(screen.getByTestId('auto-dispatch-parcel-error')).toHaveTextContent(
        PARCEL_COPY.notPositive
      )
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('should show translated copy, never the server text, when the save is refused', async () => {
    const { update } = setup({ config: {} });
    update.mockRejectedValue(new ApiError('config.autoDispatch.trigger must be one of', 400, null));
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.click(screen.getByLabelText('Buy labels automatically'));
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-save'));

    expect(await screen.findByText(messagesIn('errors', 'en').status['400'])).toBeInTheDocument();
    expect(screen.queryByText(/trigger must be one of/)).not.toBeInTheDocument();
    // The Alert is far above the button, so the failure is also said where the click was.
    expect(screen.getAllByText(/The reason is at the top/).length).toBeGreaterThan(0);
  });

  it('should preview the DRAFT values, not the saved ones, and report the verdict per order', async () => {
    const { preview } = setup({
      config: {},
      preview: {
        holder: HOLDER,
        items: [
          {
            workId: 'w1',
            orderId: 'ol_order_1',
            orderNumber: 'A-100',
            weightGrams: 750,
            template: 'small',
            dimensions: null,
            refusal: null,
          },
          {
            workId: 'w2',
            orderId: 'ol_order_2',
            orderNumber: null,
            weightGrams: null,
            template: null,
            dimensions: null,
            refusal: 'no-weight',
          },
        ],
      },
    });
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '0.25' } });
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-preview'));

    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
    expect(preview).toHaveBeenCalledWith(CONNECTION_ID, { defaultWeightGrams: 250, limit: 10 });
    expect(await screen.findByTestId('auto-dispatch-preview-summary')).toHaveTextContent(
      '1 would get a label, 1 would be refused.'
    );
    expect(screen.getAllByTestId('auto-dispatch-preview-row')).toHaveLength(2);
    expect(screen.getByText('No weight on the product and no fallback weight')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'A-100' })).toHaveAttribute(
      'href',
      '/orders/ol_order_1'
    );

    // The result described 0.25 kg; it must not stand beside another weight.
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '0.5' } });
    expect(screen.getByTestId('auto-dispatch-preview-stale')).toBeInTheDocument();
    expect(screen.queryByTestId('auto-dispatch-preview-row')).not.toBeInTheDocument();
  });

  it('should not preview a draft that cannot be saved', async () => {
    const { preview } = setup({ config: {} });
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: '-1' } });
    fireEvent.click(screen.getByTestId('btn-auto-dispatch-preview'));

    expect(await screen.findByTestId('auto-dispatch-parcel-error')).toBeInTheDocument();
    expect(preview).not.toHaveBeenCalled();
  });

  it('should report an unreadable preview, never an empty one', async () => {
    setup({ config: {}, preview: null });
    await screen.findByLabelText('Buy labels automatically');

    fireEvent.click(screen.getByTestId('btn-auto-dispatch-preview'));

    expect(await screen.findByText(/shape this version cannot read/)).toBeInTheDocument();
  });

  it('should split refusals into needs-your-input and retrying, with a reason the operator can act on', async () => {
    setup({
      config: {},
      refusals: {
        holder: HOLDER,
        needsInput: [
          {
            jobId: 'j1',
            workId: 'w1',
            orderId: 'ol_order_1',
            orderNumber: 'A-100',
            code: 'no-weight',
            bucket: 'needs-input',
            since: '2026-10-22T10:00:00Z',
            attempts: 1,
            maxAttempts: 10,
          },
        ],
        retrying: [
          {
            jobId: 'j2',
            workId: 'w2',
            orderId: 'ol_order_2',
            orderNumber: null,
            code: 'purchase-failed',
            bucket: 'retrying',
            since: '2026-10-22T10:05:00Z',
            attempts: 2,
            maxAttempts: 10,
          },
        ],
      },
    });

    const needsInput = await screen.findByTestId('auto-dispatch-needs-input');
    expect(needsInput).toHaveTextContent('Set one in the label settings');
    expect(needsInput).toHaveTextContent('Order A-100');
    expect(screen.getByTestId('auto-dispatch-retrying')).toHaveTextContent('Attempt 2 of 10');
  });

  it.each(AutoDispatchRefusalCodeValues.filter((code) => code !== 'unknown'))(
    'should name the refusal %s instead of saying it does not recognise it',
    async (code) => {
      setup({
        refusals: {
          holder: HOLDER,
          needsInput: [
            {
              jobId: 'j1',
              workId: 'w1',
              orderId: 'ol_order_1',
              orderNumber: 'A-100',
              code,
              bucket: 'needs-input',
              since: '2026-10-22T10:00:00Z',
              attempts: 1,
              maxAttempts: 10,
            },
          ],
          retrying: [],
        },
      });

      const row = await screen.findByTestId('auto-dispatch-refusal');
      const codes = messagesIn('auto-dispatch', 'en').refusals.codes;
      expect(row).toHaveTextContent(codes[code]);
      expect(row).not.toHaveTextContent(codes.unknown);
    }
  );

  it('should not claim every order got a label while labels are off', async () => {
    setup({ config: {} });
    const empty = await screen.findByTestId('auto-dispatch-refusals-empty');
    expect(empty).toHaveTextContent('Automatic labels are off');
    expect(empty).not.toHaveTextContent('got its label');
  });

  it('should say there are no refusals only when the read really returned none', async () => {
    setup({ config: {} });
    expect(await screen.findByTestId('auto-dispatch-refusals-empty')).toBeInTheDocument();
  });

  it('should report an unreadable refusal list instead of saying there are none', async () => {
    setup({ config: {}, refusals: null });

    expect(await screen.findByText(/shape this version cannot read/)).toBeInTheDocument();
    expect(screen.queryByTestId('auto-dispatch-refusals-empty')).not.toBeInTheDocument();
  });

  it('should disable the inputs and offer no Save to a role that cannot write, yet still preview', async () => {
    const { preview } = setup({ config: { autoDispatch: { enabled: true } }, canWrite: false });

    expect(await screen.findByLabelText('Buy labels automatically')).toBeDisabled();
    expect(screen.getByTestId('btn-auto-dispatch-save')).toBeDisabled();
    expect(screen.getByText(/do not have permission/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('btn-auto-dispatch-preview'));
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
  });

  it('should show an operator the refusals but no form, because the API hides the settings', async () => {
    const { getById, getRefusals } = setup({
      config: {},
      canWrite: false,
      settingsReadable: false,
    });

    expect(await screen.findByTestId('automatic-labels-hidden')).toBeInTheDocument();
    expect(await screen.findByTestId('auto-dispatch-refusals')).toBeInTheDocument();
    expect(getRefusals).toHaveBeenCalled();
    // No control may state "off, on acceptance" for settings this role never received.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByTestId('auto-dispatch-preview')).not.toBeInTheDocument();
    expect(getById).not.toHaveBeenCalled();
  });

  it('should ask for nothing a viewer may not read', async () => {
    const { getRefusals } = setup({
      canWrite: false,
      settingsReadable: false,
      reportsReadable: false,
    });

    expect(await screen.findByTestId('automatic-labels-hidden')).toBeInTheDocument();
    expect(screen.queryByTestId('auto-dispatch-refusals')).not.toBeInTheDocument();
    expect(getRefusals).not.toHaveBeenCalled();
  });

  it('should lead to the Shipping step for a parcel per delivery method', async () => {
    const { onOpenShippingStep } = setup({ config: {} });
    fireEvent.click(await screen.findByTestId('btn-auto-dispatch-per-method'));
    expect(onOpenShippingStep).toHaveBeenCalledTimes(1);
  });

  it('should report a connection that cannot be read, with a retry', async () => {
    renderSection(
      createMockApiClient({
        connections: { getById: vi.fn().mockRejectedValue(new Error('boom')) },
      })
    );

    expect(await screen.findByText('Could not read the current settings')).toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
  });
});
