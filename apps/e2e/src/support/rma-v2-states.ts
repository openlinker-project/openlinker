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
export const RMA_STATES: readonly RmaState[] = [
  { id: 'list', label: 'Lista', phase: 'E7' },
  { id: 'list-loading', label: 'Lista: wczytywanie', phase: 'E7' },
  { id: 'list-empty', label: 'Lista: pusta', phase: 'E7' },
  { id: 'list-error', label: 'Lista: błąd', phase: 'E7' },
  { id: 'list-selected', label: 'Lista: zaznaczone', phase: 'E7' },
  { id: 'create', label: 'Nowy zwrot', phase: 'E5' },
  { id: 'rules', label: 'Reguły', phase: 'E7' },
  { id: 'report', label: 'Raport powodów', phase: 'E7' },
  { id: 'receive-scan', label: 'Przyjęcie: skan', phase: 'E3', open: (page) => openReceive(page) },
  { id: 'receive-item', label: 'Przyjęcie: zwrot', phase: 'E3', open: (page) => openReceive(page, RECEIVE_STUB_IDS.main) },
  { id: 'receive-complaint', label: 'Przyjęcie: reklamacja', phase: 'E3' },
  { id: 'receive-exchange', label: 'Przyjęcie: wymiana', phase: 'E3' },
  { id: 'receive-qty', label: 'Przyjęcie: 2 sztuki', phase: 'E3', open: (page) => openReceive(page, RECEIVE_STUB_IDS.mug) },
  {
    id: 'receive-over',
    label: 'Przyjęcie: więcej niż zgłoszono',
    phase: 'E3',
    open: async (page): Promise<void> => {
      await openReceive(page, RECEIVE_STUB_IDS.mug);
      await page.getByRole('button', { name: 'Więcej' }).click();
    },
  },
  { id: 'receive-over-done-add', label: 'Nadwyżka: paczka sprawdzona, dopisz', phase: 'E3' },
  { id: 'receive-over-done-back', label: 'Nadwyżka: paczka sprawdzona, odeślij', phase: 'E3' },
  { id: 'receive-over-done-hold', label: 'Nadwyżka: paczka sprawdzona, do wyjaśnienia', phase: 'E3' },
  { id: 'detail-over-hold', label: 'Nadwyżka: decyzja na stronie zwrotu', phase: 'E3' },
  { id: 'detail-over-add', label: 'Nadwyżka: dopisana, zwrot 3 szt.', phase: 'E3' },
  { id: 'detail-over-back', label: 'Nadwyżka: etykieta do kupującego', phase: 'E3' },
  { id: 'detail-over-sent', label: 'Nadwyżka: etykieta gotowa', phase: 'E3' },
  { id: 'receive-done', label: 'Przyjęcie: sprawdzona', phase: 'E3' },
  { id: 'receive-closed', label: 'Przyjęcie: paczka zamknięta', phase: 'E3' },
  { id: 'receive-closed-add', label: 'Nadwyżka: zamknięta, dopisz', phase: 'E3' },
  { id: 'receive-closed-back', label: 'Nadwyżka: zamknięta, odeślij', phase: 'E3' },
  { id: 'receive-closed-hold', label: 'Nadwyżka: zamknięta, do wyjaśnienia', phase: 'E3' },
  { id: 'receive-unknown', label: 'Przyjęcie: paczka bez zwrotu', phase: 'E3' },
  { id: 'detail-refund', label: 'Zwrot: rozlicz', phase: 'E2' },
  { id: 'detail-company', label: 'Zwrot: kupiła firma', phase: 'E2' },
  { id: 'detail-exchange', label: 'Zwrot: wymiana na inny rozmiar', phase: 'E5' },
  { id: 'detail-exchange-other', label: 'Zwrot: wymiana na inny produkt', phase: 'E5' },
  { id: 'detail-refuse', label: 'Zwrot: odmowa', phase: 'E4' },
  { id: 'detail-resolve', label: 'Zwrot: inne rozwiązanie', phase: 'E4' },
  { id: 'detail-dispute', label: 'Zwrot: w sporze', phase: 'E4' },
  { id: 'detail-done', label: 'Zwrot: zamknięty', phase: 'E2' },
  { id: 'complaint', label: 'Reklamacja: decyzja', phase: 'E4' },
  { id: 'claim-allegro', label: 'Reklamacja Allegro: czy towar wraca', phase: 'E4' },
  { id: 'claim-allegro-decide', label: 'Reklamacja Allegro: decyzja', phase: 'E4' },
  { id: 'detail-channel-done', label: 'Kanał zwrócił pieniądze sam', phase: 'E2' },
  { id: 'detail-request', label: 'Shopify: zgłoszenie do akceptacji', phase: 'E7' },
  { id: 'detail-cancelled', label: 'Erli: zwrot anulowany przez kanał', phase: 'E7' },
  { id: 'detail-ps', label: 'PrestaShop: zwrot dodany w OL', phase: 'E7' },
];

/** The region compared in both renderers: the page body inside the real app shell. */
export const RMA_COMPARE_REGION = 'main.shell-content';

/** The mockup's notion of "now" (relative deadlines such as "za 2 dni" are computed from it). */
export const RMA_MOCKUP_NOW = '2026-12-21T10:00:00Z';
