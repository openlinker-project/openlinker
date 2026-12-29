/**
 * RMA v2 mockup states and the phase of #4624 that implements each one
 *
 * The single table the mockup baselines and the pixel-parity spec iterate. Ids
 * and labels mirror `docs/plans/mockups/returns-rma-v2/README.md`. A state's
 * `open` is added by the phase that builds its screen: it drives the live app
 * to that state (route, stubbed reads, clicks). Until then the parity spec
 * skips the state and names the phase, so an unbuilt screen is visible in the
 * report rather than silently absent.
 *
 * @module support
 */
import type { Page } from '@playwright/test';
import { openReceive, RECEIVE_STUB_IDS } from './rma-receive-stubs';
import { openList, openReport, openRules } from './rma-list-stubs';
import { openDetail, openExchange } from './rma-detail-stubs';
import { CASES, openCase } from './rma-case-stubs';
import {
  openReceiveClosed,
  openReceiveDone,
  openReceiveOverClosed,
  openReceiveOverDone,
  openReceiveUnknown,
  openCreate,
  scrollTop,
} from './rma-receive-flow-stubs';

export type RmaPhase = 'E2' | 'E3' | 'E4' | 'E5' | 'E7';

export interface RmaState {
  readonly id: string;
  readonly label: string;
  readonly phase: RmaPhase;
  /** Drives the live app to this state. Absent until the phase builds the screen. */
  readonly open?: (page: Page) => Promise<void>;
}

/*
 * The list and the existing detail page are re-laid out in E7, not E1: every
 * list row's "next step", deadline and "what happens after" reads data E2
 * (refund deadlines), E4 (complaint decisions, disputes) and E6 (corrections)
 * bring, so a pixel pass before them would be redone. E1 shipped what those
 * screens need to show (source reason, approval, cancelled stage).
 */
/*
 * E3 built the receive screen and owns four states. The rest of the receive
 * flow moved with the data it shows: the parcel summary and the closed line
 * name the refund the close triggers (by a rule) and the correction e-mail,
 * which arrive with E2, E6 and the rules in E7; a complaint parcel needs the
 * complaint kind (E4); an exchange, a parcel with no return and the surplus
 * label need the create flow and return labels (E5); the surplus refund on the
 * return page needs E2. The receive screen already renders a truthful summary
 * meanwhile - it lists what the close writes and nothing it does not.
 */
export const RMA_STATES: readonly RmaState[] = [
  { id: 'list', label: 'Lista', phase: 'E7', open: (page) => openList(page, 'ready') },
  {
    id: 'list-loading',
    label: 'Lista: wczytywanie',
    phase: 'E7',
    open: (page) => openList(page, 'loading'),
  },
  { id: 'list-empty', label: 'Lista: pusta', phase: 'E7', open: (page) => openList(page, 'empty') },
  { id: 'list-error', label: 'Lista: błąd', phase: 'E7', open: (page) => openList(page, 'error') },
  {
    id: 'list-selected',
    label: 'Lista: zaznaczone',
    phase: 'E7',
    open: (page) => openList(page, 'ready', ['A-4471-Z1', 'E-2291-Z1']),
  },
  { id: 'create', label: 'Nowy zwrot', phase: 'E5', open: openCreate },
  { id: 'rules', label: 'Reguły', phase: 'E7', open: (page) => openRules(page) },
  { id: 'report', label: 'Raport powodów', phase: 'E7', open: (page) => openReport(page) },
  { id: 'receive-scan', label: 'Przyjęcie: skan', phase: 'E3', open: (page) => openReceive(page) },
  {
    id: 'receive-item',
    label: 'Przyjęcie: zwrot',
    phase: 'E3',
    open: (page) => openReceive(page, RECEIVE_STUB_IDS.main),
  },
  {
    id: 'receive-complaint',
    label: 'Przyjęcie: reklamacja',
    phase: 'E4',
    open: (page) => openReceive(page, RECEIVE_STUB_IDS.complaint),
  },
  {
    id: 'receive-exchange',
    label: 'Przyjęcie: wymiana',
    phase: 'E5',
    open: (page) => openReceive(page, RECEIVE_STUB_IDS.exchange),
  },
  {
    id: 'receive-qty',
    label: 'Przyjęcie: 2 sztuki',
    phase: 'E3',
    open: (page) => openReceive(page, RECEIVE_STUB_IDS.mug),
  },
  {
    id: 'receive-over',
    label: 'Przyjęcie: więcej niż zgłoszono',
    phase: 'E3',
    open: async (page): Promise<void> => {
      await openReceive(page, RECEIVE_STUB_IDS.mug);
      await page.getByRole('button', { name: 'Więcej' }).click();
    },
  },
  {
    id: 'receive-over-done-add',
    label: 'Nadwyżka: paczka sprawdzona, dopisz',
    phase: 'E7',
    open: (page) => openReceiveOverDone(page, 'add'),
  },
  {
    id: 'receive-over-done-back',
    label: 'Nadwyżka: paczka sprawdzona, odeślij',
    phase: 'E7',
    open: (page) => openReceiveOverDone(page, 'back'),
  },
  {
    id: 'receive-over-done-hold',
    label: 'Nadwyżka: paczka sprawdzona, do wyjaśnienia',
    phase: 'E7',
    open: (page) => openReceiveOverDone(page, 'hold'),
  },
  {
    id: 'detail-over-hold',
    label: 'Nadwyżka: decyzja na stronie zwrotu',
    phase: 'E2',
    open: (page) => openCase(page, CASES.overHold),
  },
  {
    id: 'detail-over-add',
    label: 'Nadwyżka: dopisana, zwrot 3 szt.',
    phase: 'E2',
    open: (page) => openCase(page, CASES.overAdd),
  },
  {
    id: 'detail-over-back',
    label: 'Nadwyżka: etykieta do kupującego',
    phase: 'E5',
    open: (page) => openCase(page, CASES.overBack),
  },
  {
    id: 'detail-over-sent',
    label: 'Nadwyżka: etykieta gotowa',
    phase: 'E5',
    open: (page) => openCase(page, CASES.overSent),
  },
  {
    id: 'receive-done',
    label: 'Przyjęcie: sprawdzona',
    phase: 'E7',
    open: (page) => openReceiveDone(page),
  },
  {
    id: 'receive-closed',
    label: 'Przyjęcie: paczka zamknięta',
    phase: 'E7',
    open: (page) => openReceiveClosed(page),
  },
  {
    id: 'receive-closed-add',
    label: 'Nadwyżka: zamknięta, dopisz',
    phase: 'E7',
    open: (page) => openReceiveOverClosed(page, 'add'),
  },
  {
    id: 'receive-closed-back',
    label: 'Nadwyżka: zamknięta, odeślij',
    phase: 'E7',
    open: (page) => openReceiveOverClosed(page, 'back'),
  },
  {
    id: 'receive-closed-hold',
    label: 'Nadwyżka: zamknięta, do wyjaśnienia',
    phase: 'E7',
    open: (page) => openReceiveOverClosed(page, 'hold'),
  },
  {
    id: 'receive-unknown',
    label: 'Przyjęcie: paczka bez zwrotu',
    phase: 'E5',
    open: (page) => openReceiveUnknown(page),
  },
  { id: 'detail-refund', label: 'Zwrot: rozlicz', phase: 'E2', open: (page) => openDetail(page) },
  {
    id: 'detail-company',
    label: 'Zwrot: kupiła firma',
    phase: 'E2',
    open: (page) => openDetail(page, { company: true }),
  },
  {
    id: 'detail-exchange',
    label: 'Zwrot: wymiana na inny rozmiar',
    phase: 'E5',
    open: (page) => openExchange(page, 'size'),
  },
  {
    id: 'detail-exchange-other',
    label: 'Zwrot: wymiana na inny produkt',
    phase: 'E5',
    open: (page) => openExchange(page, 'other'),
  },
  {
    id: 'detail-refuse',
    label: 'Zwrot: odmowa',
    phase: 'E4',
    open: async (page) => {
      await openDetail(page);
      await page.getByRole('button', { name: 'Odmów' }).click();
      await page.getByRole('dialog').waitFor();
      // The click scrolls a phone to the button; the mockup opens the dialog from the top.
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    id: 'detail-resolve',
    label: 'Zwrot: inne rozwiązanie',
    phase: 'E4',
    open: async (page) => {
      await openDetail(page);
      await page.getByRole('button', { name: 'Inne rozwiązanie' }).click();
      await page.getByRole('dialog').waitFor();
      // The click scrolls a phone to the button; the mockup opens the dialog from the top.
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    id: 'detail-dispute',
    label: 'Zwrot: w sporze',
    phase: 'E4',
    open: (page) => openCase(page, CASES.dispute),
  },
  {
    id: 'detail-done',
    label: 'Zwrot: zamknięty',
    phase: 'E2',
    open: (page) =>
      openDetail(page, {
        money: 'refunded',
        refunded: { amount: '197.99', at: '2026-12-16T10:00:00.000Z' },
        settledAt: '2026-12-16T10:00:00.000Z',
      }),
  },
  {
    id: 'complaint',
    label: 'Reklamacja: decyzja',
    phase: 'E4',
    open: async (page) => {
      await openCase(page, CASES.complaint);
      await page.locator('.rv-opt', { hasText: 'Wymiana' }).click();
      await page
        .getByLabel('Wiadomość do klienta')
        .fill('Uznajemy reklamację. Wysyłamy nową kurtkę w tym samym rozmiarze, nadamy ją jutro.');
      await page.getByLabel('Wiadomość do klienta').blur();
      await scrollTop(page);
    },
  },
  {
    id: 'claim-allegro',
    label: 'Reklamacja Allegro: czy towar wraca',
    phase: 'E4',
    open: (page) => openCase(page, CASES.claimAllegro),
  },
  {
    id: 'claim-allegro-decide',
    label: 'Reklamacja Allegro: decyzja',
    phase: 'E4',
    open: (page) => openCase(page, CASES.claimAllegroDecide),
  },
  {
    id: 'detail-channel-done',
    label: 'Kanał zwrócił pieniądze sam',
    phase: 'E2',
    open: (page) => openCase(page, CASES.channelDone),
  },
  {
    id: 'detail-request',
    label: 'Shopify: zgłoszenie do akceptacji',
    phase: 'E7',
    open: (page) => openCase(page, CASES.request),
  },
  {
    id: 'detail-cancelled',
    label: 'Erli: zwrot anulowany przez kanał',
    phase: 'E7',
    open: (page) => openCase(page, CASES.cancelled),
  },
  {
    id: 'detail-ps',
    label: 'PrestaShop: zwrot dodany w OL',
    phase: 'E7',
    open: (page) => openCase(page, CASES.ps),
  },
];

/** The region compared in both renderers: the page body inside the real app shell. */
export const RMA_COMPARE_REGION = 'main.shell-content';

export { RMA_MOCKUP_NOW } from './rma-v2-constants';
