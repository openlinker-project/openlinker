import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getMessages } from '../../../shared/i18n';
import type { LabelCardInput } from '../lib/label-card-state.types';
import { LabelCard } from './label-card';

afterEach(cleanup);

function input(over: Partial<LabelCardInput> = {}): LabelCardInput {
  return {
    surface: 'order',
    status: 'generated',
    trackingNumber: '620123456789',
    carrierName: 'InPost',
    methodLabel: 'Paczkomat',
    pickupPoint: 'KRA01M',
    routeCase: 'buys-label',
    fromRule: true,
    dispatchedOutsideOl: false,
    closed: true,
    parcel: { template: 'B', lengthMm: 190, widthMm: 380, heightMm: 640, weightGrams: null },
    voidOutcome: 'none',
    role: 'operator',
    ...over,
  };
}

describe('LabelCard, panel variant', () => {
  it('should never print a dash in the chosen-by row when there is no method name', () => {
    render(<LabelCard variant="panel" input={input({ methodLabel: null, fromRule: true })} />);
    const text = screen.getByTestId('label-card-panel').textContent ?? '';
    expect(text).toContain('a shipping rule');
    expect(text).not.toMatch(/a shipping rule \(-/);
  });

  it('should name the method after the phrase when there is one', () => {
    render(<LabelCard variant="panel" input={input({ methodLabel: 'Paczkomat InPost', fromRule: true })} />);
    expect(screen.getByTestId('label-card-panel').textContent ?? '').toContain(
      'a shipping rule (Paczkomat InPost)',
    );
  });

  it('should show the badge, the rail, the facts and the tracking number for a ready label', () => {
    render(<LabelCard variant="panel" input={input()} addressText="ul. Długa 5/2" />);
    const card = screen.getByTestId('label-card-panel');
    expect(within(card).getByRole('heading', { name: 'Label' })).toBeInTheDocument();
    expect(within(card).getByText('Label ready')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Stages' })).toBeInTheDocument();
    expect(within(card).getByText('620123456789')).toBeInTheDocument();
    expect(within(card).getByText('KRA01M')).toBeInTheDocument();
    expect(within(card).getByText(/19 × 38 × 64 cm/)).toBeInTheDocument();
  });

  it('should start the parcel row with the dimensions when there is no size template', () => {
    render(<LabelCard variant="panel" input={input({ parcel: { template: null, lengthMm: 200, widthMm: 150, heightMm: 100, weightGrams: null } })} />);
    expect(screen.getByText('20 × 15 × 10 cm')).toBeInTheDocument();
  });

  it('should show the buyer\'s delivery method and the real carrier, and fold the connection away', () => {
    render(
      <LabelCard
        variant="panel"
        input={input({ methodLabel: 'Allegro Kurier DPD', pickupPoint: null, fromRule: true })}
        connection={<span>Furgonetka</span>}
        carrierDetail="DPD"
      />,
    );
    const card = screen.getByTestId('label-card-panel');
    expect(within(card).getByText('Allegro Kurier DPD')).toBeInTheDocument();
    expect(within(card).getByText('DPD')).toBeInTheDocument();
    const more = within(card).getByTestId('label-card-more');
    expect(more).not.toHaveAttribute('open');
    expect(within(more).getByText('Furgonetka')).toBeInTheDocument();
    expect(more.textContent).toContain('a shipping rule');
  });

  it('should show the carrier text on a failed label to the office and hide it from a viewer', () => {
    const failure = { carrierMessage: 'Phone invalid', providerCode: 'receiver.phone', redacted: false };
    const { rerender } = render(
      <LabelCard variant="panel" input={input({ status: 'failed' })} failure={failure} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Phone invalid');
    rerender(
      <LabelCard
        variant="panel"
        input={input({ status: 'failed', role: 'viewer' })}
        failure={failure}
      />,
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('Phone invalid');
    expect(screen.getByRole('alert')).toHaveTextContent('The error text is on the order in the OpenLinker app.');
  });

  it('should say the sales channel still shows the number of a cancelled label it was told about (#4517)', () => {
    render(
      <LabelCard
        variant="panel"
        input={input({ status: 'cancelled' })}
        channelName="Allegro"
        handedOverAt="7 Dec, 21:05"
      />,
    );
    expect(screen.getByTestId('label-card-panel').textContent ?? '').toContain(
      'Allegro still shows tracking number 620123456789. OpenLinker cannot remove it there',
    );
  });

  it('should not mention the sales channel for a label cancelled before it was handed over', () => {
    render(<LabelCard variant="panel" input={input({ status: 'cancelled' })} channelName="Allegro" />);
    expect(screen.getByTestId('label-card-panel').textContent ?? '').not.toContain('still shows tracking number');
  });

  it('should call a parcel the carrier sent back returned, not a failed label (#4517)', () => {
    render(
      <LabelCard
        variant="panel"
        input={input({ status: 'failed' })}
        failure={{ carrierMessage: null, providerCode: 'tracking.returned', redacted: false }}
      />,
    );
    const card = screen.getByTestId('label-card-panel');
    expect(within(card).getAllByText('Returned to sender').length).toBeGreaterThan(0);
    expect(within(card).getByText('The parcel came back')).toBeInTheDocument();
    expect(within(card).queryByText(/rejected the label/)).toBeNull();
  });

  it('should warn about a delivery problem on a parcel still on its way (#4517)', () => {
    render(
      <LabelCard
        variant="panel"
        input={input({ status: 'in-transit' })}
        failure={{ carrierMessage: null, providerCode: 'tracking.delivery-problem', redacted: false }}
      />,
    );
    expect(screen.getByText('Delivery problem')).toBeInTheDocument();
  });

  it('should say a void was not confirmed instead of showing a live label', () => {
    render(<LabelCard variant="panel" input={input({ voidOutcome: 'in-doubt' })} />);
    expect(screen.getByText('Cancellation not confirmed', { selector: '.status-card__badge' })).toBeInTheDocument();
    expect(screen.getByText('The carrier did not confirm the cancellation')).toBeInTheDocument();
  });

  it('should draw no rail for a shipment the shop sends', () => {
    render(
      <LabelCard
        variant="panel"
        input={input({ status: 'absent', routeCase: 'shop-ships', carrierName: 'Allegro' })}
      />,
    );
    expect(screen.queryByRole('list', { name: 'Stages' })).toBeNull();
    expect(screen.getByText(/Allegro handles this delivery method/)).toBeInTheDocument();
  });

  it('should render the host actions slot', () => {
    render(<LabelCard variant="panel" input={input()} actions={<button type="button">Do it</button>} />);
    expect(screen.getByRole('button', { name: 'Do it' })).toBeInTheDocument();
  });
});

describe('LabelCard, bench variant', () => {
  const bench = (over: Partial<LabelCardInput>): LabelCardInput =>
    input({ surface: 'bench', role: 'packer', closed: false, ...over });

  it('should print a ready label and offer Change size on an open box', async () => {
    const onPrint = vi.fn();
    const onChangeSize = vi.fn();
    render(
      <LabelCard variant="bench" input={bench({})} onPrint={onPrint} onChangeSize={onChangeSize} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change size' }));
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onChangeSize).toHaveBeenCalledTimes(1);
  });

  // The mock keeps Change size on a closed box: it is not done until "Mark as done".
  it('should keep Change size once the box is closed', () => {
    render(
      <LabelCard variant="bench" input={bench({ closed: true })} onPrint={vi.fn()} onChangeSize={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Change size' })).toBeInTheDocument();
  });

  it('should show "printed" with an again link once the label was sent', () => {
    render(<LabelCard variant="bench" input={bench({})} printed onPrint={vi.fn()} />);
    const benchCopy = getMessages('shipments').labelCard.bench;
    expect(screen.getByText(benchCopy.printed, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: benchCopy.printAgain })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });

  it('should say the label has not arrived yet while it is pending', () => {
    render(
      <LabelCard
        variant="bench"
        input={bench({ status: 'pending', pendingPhase: 'awaiting-purchase', trackingNumber: null })}
      />,
    );
    expect(screen.getByText(/has not arrived yet/)).toBeInTheDocument();
  });

  it('should keep the neutral wording for a failed label on an OPEN box and "packed" only once closed', () => {
    const { rerender } = render(
      <LabelCard variant="bench" input={bench({ status: 'failed' })} />,
    );
    expect(screen.getByText('The carrier rejected the label')).toBeInTheDocument();
    rerender(<LabelCard variant="bench" input={bench({ status: 'failed', closed: true })} />);
    expect(screen.getByText('Packed, but no label')).toBeInTheDocument();
  });

  it('should explain a missing label by the route, not by the carrier', () => {
    render(
      <LabelCard
        variant="bench"
        input={bench({ status: 'failed', routeCase: 'shop-ships', carrierName: 'Allegro' })}
      />,
    );
    expect(screen.getByText(/Allegro prepares the label/)).toBeInTheDocument();
  });

  it('should offer no print for a voided label', () => {
    render(<LabelCard variant="bench" input={bench({ voidOutcome: 'in-doubt' })} />);
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });
  const refused = {
    carrierMessage: 'There are some validation errors. Check details object for more info.',
    providerCode: 'target_point',
    redacted: false,
  };

  it('should name the refused pickup point instead of quoting the carrier when the code is target_point', () => {
    render(
      <LabelCard
        variant="bench"
        input={bench({ status: 'failed', pickupPoint: 'GIT01D', role: 'operator' })}
        failure={refused}
        adminLink={<a href="/orders/o1">Fix it in the order</a>}
      />,
    );
    expect(
      screen.getByText(
        'Pickup point GIT01D does not exist at the carrier. Change the pickup point on the order and generate the label again.',
      ),
    ).toBeInTheDocument();
    // The carrier's own words survive, but only behind a disclosure.
    expect(screen.getByText(refused.carrierMessage).closest('details')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Fix it in the order' })).toBeInTheDocument();
  });

  it('should give a packer the reason without the fix it cannot make', () => {
    render(
      <LabelCard
        variant="bench"
        input={bench({ status: 'failed', pickupPoint: 'GIT01D' })}
        failure={{ ...refused, carrierMessage: null, redacted: true }}
      />,
    );
    expect(screen.getByText('Pickup point GIT01D does not exist at the carrier.')).toBeInTheDocument();
    expect(screen.queryByText(/Change the pickup point/)).toBeNull();
    expect(screen.getByText(/The label has to be generated again/)).toBeInTheDocument();
  });

  it('should say a ready label waits for its tracking number rather than leave the dot alone', () => {
    render(<LabelCard variant="bench" input={bench({ trackingNumber: null })} onPrint={vi.fn()} />);
    expect(screen.getByText(/the carrier has not sent the tracking number yet/)).toBeInTheDocument();
  });

  it('should name the pickup point in the meta line', () => {
    render(<LabelCard variant="bench" input={bench({})} pickupLabel="Parcel locker" onPrint={vi.fn()} />);
    const meta = screen.getByText('KRA01M').closest('.status-card__meta');
    expect(meta?.textContent).toContain('Parcel locker KRA01M · chosen by a shipping rule');
  });
});
