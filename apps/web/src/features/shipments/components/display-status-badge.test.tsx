/**
 * DisplayStatusBadge: every row of the text table in #4665, word for word in
 * Polish, with its button and where the button goes.
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LocaleProvider, loadMessages } from '../../../shared/i18n';
import type { SessionUser } from '../../../shared/auth/session.types';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import {
  DISPLAY_STATUS_REASON_VALUES,
  type DisplayParcel,
  type DisplayStatus,
  type DisplayStatusKind,
  type DisplayStatusReason,
} from '../api/display-status.types';
import pl from '../../../locales/pl/shipments.json';
import { displayStatusQuote, type DisplayStatusCopy } from '../lib/display-status-guide';
import { DisplayStatusBadge, type DisplayStatusBadgeProps } from './display-status-badge';

type Row = [DisplayStatusKind, DisplayStatusReason, string, string, string, string];
const TABLE: Row[] = [
  ['todo', 'no-label', 'Nie ma jeszcze etykiety', 'Wygeneruj ją, naklej na paczkę i nadaj.', 'Przejdź do etykiety', 'shipping'],
  ['todo', 'label-ready', 'Etykieta jest gotowa', 'Naklej ją, nadaj paczkę i oznacz ją jako nadaną.', 'Przejdź do wysyłki', 'shipping'],
  ['todo', 'to-pack', 'Czeka na spakowanie', 'Spakuj zamówienie. Potem zostanie już tylko nadać paczkę.', 'Zobacz, co spakować', 'overview'],
  ['todo', 'packing', 'Ktoś właśnie to pakuje', 'Poczekaj, aż skończy. Potem zostanie już tylko nadać paczkę.', '', ''],
  ['todo', 'packed-label-ready', 'Paczka jest spakowana', 'Nadaj ją i oznacz jako nadaną.', 'Przejdź do wysyłki', 'shipping'],
  ['todo', 'packed-no-label', 'Spakowana, ale bez etykiety', 'Wygeneruj etykietę, naklej ją i nadaj paczkę.', 'Przejdź do etykiety', 'shipping'],
  ['todo', 'label-cancelled', 'Etykieta została anulowana', 'Jeśli nadal chcesz wysłać paczkę, wygeneruj nową.', 'Przejdź do etykiety', 'shipping'],
  ['todo', 'channel-ships', 'Tę wysyłkę obsługuje kanał sprzedaży', 'Nie generuj tu etykiety. Gdy kanał potwierdzi wysyłkę, status sam się zmieni.', '', ''],
  ['todo', 'return-label-ready', 'Etykieta zwrotna jest gotowa', 'Teraz kupujący nadaje paczkę do Ciebie. Nie musisz nic robić.', '', ''],
  ['sent', 'handed-over', 'Paczka jest oznaczona jako nadana', 'Nie musisz nic robić. Jeśli jednak nadal leży u Ciebie, przekaż ją przewoźnikowi.', '', ''],
  ['sent', 'in-transit', 'Paczka jest w drodze', 'Nie musisz nic robić. Gdy przewoźnik potwierdzi doręczenie, status sam zmieni się na „Doręczone”.', '', ''],
  ['sent', 'return-in-transit', 'Zwrot jedzie do Ciebie', 'Nie musisz nic robić, dopóki paczka nie dotrze.', '', ''],
  ['sent', 'parcel-unread', 'Etykieta już powstała', 'Nie udało się sprawdzić, czy paczka wyszła. Zobacz to w przesyłce.', 'Zobacz przesyłkę', 'shipping'],
  ['hold', 'unpaid', 'Brakuje pełnej płatności', 'Poczekaj z wysyłką. Gdy przyjdzie płatność, zamówienie samo ruszy dalej.', '', ''],
  ['hold', 'unpaid-overdue', 'Nadal brakuje pełnej płatności', 'Sprawdź, czy wpłynęła część kwoty. Potem przypomnij o płatności albo anuluj zamówienie i oddaj wpłatę.', 'Otwórz zamówienie', 'overview'],
  ['hold', 'refunded', 'Zamówienie jest oznaczone jako zwrócone', 'Nie wysyłaj tej paczki i sprawdź, czy kupujący dostał pieniądze.', 'Otwórz zamówienie', 'overview'],
  ['hold', 'refunded-with-label', 'Zamówienie jest oznaczone jako zwrócone', 'Nie wysyłaj tej paczki, anuluj etykietę i sprawdź, czy kupujący dostał pieniądze.', 'Otwórz zamówienie', 'shipping'],
  ['hold', 'held', 'Ktoś wstrzymał to zamówienie', 'Na razie nie wysyłaj tej paczki. Wstrzymanie zdejmuje administrator.', 'Zobacz, dlaczego', 'overview'],
  ['hold', 'held-with-label', 'Ktoś wstrzymał to zamówienie', 'Etykieta jest gotowa, ale nie nadawaj paczki. Wstrzymanie zdejmuje administrator.', 'Zobacz, dlaczego', 'overview'],
  ['hold', 'routing-no-shipping-address', 'Brakuje adresu dostawy', 'Czekamy, aż przekaże go kanał sprzedaży. Jeśli to się przeciąga, zapytaj kupującego.', '', ''],
  ['hold', 'routing-refused', 'Nie ma skąd wysłać zamówienia', 'Najczęściej brakuje towaru. Gdy dotrze, popraw stan. Jeśli nie zdążysz na czas, napisz do kupującego.', 'Otwórz zamówienie', 'overview'],
  ['hold', 'routing-failed', 'Nie udało się wybrać magazynu', 'Nie musisz nic robić. Spróbujemy jeszcze raz automatycznie.', '', ''],
  ['hold', 'routing-other', 'Sprawdzamy, skąd wysłać zamówienie', 'Na razie nic nie rób. Jeśli to potrwa dłużej, otwórz zamówienie.', 'Otwórz zamówienie', 'overview'],
  ['hold', 'amending', 'Zamówienie jest właśnie zmieniane', 'Poczekaj, aż zmiana się zapisze.', '', ''],
  ['bad', 'past-deadline', 'Termin dostawy minął', 'Paczka nadal jest w drodze. Sprawdź ją w śledzeniu i daj znać kupującemu.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'delivery-problem', 'Przewoźnik ma kłopot z doręczeniem', 'Sprawdź w śledzeniu, co się stało, i daj znać kupującemu.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'sent-back', 'Przewoźnik odesłał paczkę do Ciebie', 'Zapytaj kupującego, czy wysłać ją jeszcze raz. Jeśli zrezygnował, a zapłacił, oddaj mu pieniądze.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'sent-back-stopped', 'Paczka wróciła do Ciebie', 'Sprawdź towar i przyjmij go na stan. Jeśli kupujący zapłacił, upewnij się, że dostał zwrot pieniędzy.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'refunded-in-transit', 'Zamówienie zwrócone, a paczka jedzie', 'Zapytaj przewoźnika, czy da się ją zawrócić.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'label-in-doubt', 'Nie wiemy, czy etykieta powstała', 'Połączenie z przewoźnikiem się zerwało. Sprawdź u niego, czy etykieta już jest. Jeśli nie, wygeneruj ją jeszcze raz i nie zmieniaj danych.', 'Przejdź do etykiety', 'shipping'],
  ['bad', 'label-refused-recipient', 'Przewoźnik odrzucił etykietę', 'Kliknij „Edytuj zamówienie”, popraw dane, a potem wygeneruj etykietę ponownie.', 'Otwórz zamówienie', 'overview'],
  ['bad', 'label-refused', 'Przewoźnik odrzucił etykietę', 'Popraw dane i wygeneruj etykietę jeszcze raz.', 'Przejdź do etykiety', 'shipping'],
  ['bad', 'label-refused-no-text', 'Przewoźnik odrzucił etykietę', 'Sprawdź szczegóły i wygeneruj ją jeszcze raz.', 'Zobacz przesyłkę', 'shipping'],
  ['bad', 'product-deleted', 'Tego produktu nie ma już w katalogu', 'Usunięto go w sklepie, więc nie wyślemy zamówienia automatycznie. Otwórz je i zdecyduj, co dalej.', 'Otwórz zamówienie', 'overview'],
  ['bad', 'product-unmatched', 'Produkt nie jest dopasowany', 'Dopasuj go do produktu z katalogu, a zamówienie ruszy dalej.', 'Dopasuj produkt', 'overview'],
  ['bad', 'copy-failed', 'Nie udało się przekazać zamówienia do sklepu', 'Spróbuj przekazać zamówienie jeszcze raz.', '', ''],
  ['bad', 'copy-failed-sent', 'Nie udało się przekazać zamówienia do sklepu', 'Paczka jest już wysłana. Spróbuj przekazać zamówienie jeszcze raz.', '', ''],
  ['off', 'cancelled-with-label', 'Anulowane, ale ma gotową etykietę', 'Nie nadawaj tej paczki i anuluj etykietę.', 'Przejdź do etykiety', 'shipping'],
  ['off', 'cancelled-in-transit', 'Anulowane, ale paczka już jedzie', 'Zapytaj przewoźnika, czy da się ją zawrócić.', 'Zobacz przesyłkę', 'shipping'],
  ['off', 'superseded', 'Zastąpiona nową etykietą', 'Nie nadawaj tej paczki. Użyj nowej etykiety.', 'Zobacz przesyłkę', 'shipping'],
];

const WORDS: Record<DisplayStatusKind, string> = {
  todo: 'Do wysłania',
  hold: 'Wstrzymane',
  bad: 'Problem',
  sent: 'Wysłane',
  done: 'Doręczone',
  off: 'Anulowane',
};

const PARCEL: DisplayParcel = {
  trackingNumber: '620999701234567890123456',
  carrier: 'inpost',
  dispatchedAt: '2026-12-21T10:00:00.000Z',
  deliverBy: '2026-12-24T10:00:00.000Z',
  errorMessage: 'receiver.phone: ma zły format',
};

const VIEWER: SessionUser = {
  id: 'v',
  username: 'v',
  email: 'v@example.com',
  role: 'viewer',
  permissions: ['shipments:read'],
};

function show(status: DisplayStatus, props: Partial<DisplayStatusBadgeProps> = {}, user?: SessionUser): void {
  renderWithProviders(
    <LocaleProvider locale="pl">
      <DisplayStatusBadge status={status} parcel={PARCEL} orderId="ol_order_1" {...props} />
    </LocaleProvider>, {
    apiClient: createMockApiClient({}),
    sessionAdapter: createAuthenticatedSessionAdapter(user),
  });
}

async function openPanel(kind: DisplayStatusKind): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Status: ${WORDS[kind]}. Pokaż szczegóły` }));
  return screen.findByRole('dialog', { name: `${WORDS[kind]} - szczegóły` });
}

describe('DisplayStatusBadge', () => {
  beforeAll(() => loadMessages('pl'));
  afterEach(cleanup);

  it.each(TABLE)('should say the %s / %s row word for word', async (kind, reason, title, text, button, tab) => {
    show({ kind, reason });
    const panel = await openPanel(kind);
    expect(within(panel).getByText(title)).toBeInTheDocument();
    expect(within(panel).getByText(text)).toBeInTheDocument();
    if (button === '') {
      expect(within(panel).queryAllByRole('link').filter((a) => a.className.includes('button'))).toEqual([]);
    } else {
      expect(within(panel).getByRole('link', { name: button })).toHaveAttribute(
        'href',
        `/orders/ol_order_1?tab=${tab}${tab === 'shipping' ? '#shipment' : ''}`,
      );
    }
  });

  it('should have a row for every reason but the two that need no words', () => {
    const spoken = DISPLAY_STATUS_REASON_VALUES.filter((r) => r !== 'delivered' && r !== 'cancelled');
    expect(TABLE.map(([, reason]) => reason).sort()).toEqual([...spoken].sort());
  });

  it.each([
    ['done', 'delivered'],
    ['off', 'cancelled'],
  ] as const)('should open nothing for %s / %s, unless the row carries badges', async (kind, reason) => {
    show({ kind, reason });
    expect(await screen.findByText(WORDS[kind])).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    show({ kind, reason }, { extras: ['Zwrot otwarty'] });
    expect(await openPanel(kind)).toHaveTextContent('Zwrot otwarty');
  });

  it('should show when the parcel left, its deadline, number and tracking link', async () => {
    show({ kind: 'bad', reason: 'past-deadline' });
    const panel = await openPanel('bad');
    expect(panel).toHaveTextContent('Nadana21 gru');
    expect(panel).toHaveTextContent('Termin dostawy24 gru');
    expect(panel).toHaveTextContent('Numer620999701234567890123456');
    expect(within(panel).getByRole('link', { name: 'Śledź paczkę' })).toHaveAttribute(
      'href',
      expect.stringContaining('620999701234567890123456'),
    );
  });

  it('should quote the carrier with its field in plain words, and a sync error as technical', async () => {
    show({ kind: 'bad', reason: 'label-refused-recipient' });
    expect(await openPanel('bad')).toHaveTextContent('Telefon odbiorcy: ma zły format');
    cleanup();
    show({ kind: 'bad', reason: 'copy-failed' }, { syncError: 'timeout' });
    expect(await openPanel('bad')).toHaveTextContent('Szczegóły techniczne: timeout');
  });

  it.each([
    ['receiver.phone: invalid', 'Telefon odbiorcy: nieprawidłowa wartość'],
    ['target_point: does_not_exist', 'Punkt odbioru: nie istnieje'],
    ['Punkt odbioru jest zajęty', 'Punkt odbioru jest zajęty'],
  ])('should put the carrier codes of "%s" in plain words', (text, expected) => {
    expect(displayStatusQuote('label-refused', pl.displayStatus as unknown as DisplayStatusCopy, text, null)).toBe(expected);
  });

  it('should come back to the shipments list when opened from it', async () => {
    show({ kind: 'todo', reason: 'label-ready' }, { from: 'shipments' });
    expect(within(await openPanel('todo')).getByRole('link')).toHaveAttribute(
      'href',
      '/orders/ol_order_1?tab=shipping&from=shipments#shipment',
    );
  });

  it('should tell a reader what happens, not what to do', async () => {
    show({ kind: 'bad', reason: 'label-refused' }, {}, VIEWER);
    const panel = await openPanel('bad');
    expect(panel).toHaveTextContent('To zadanie dla osoby, która wysyła paczki.');
    expect(panel).not.toHaveTextContent('ma zły format');
    expect(within(panel).getByRole('link')).toHaveTextContent('Zobacz zamówienie');
    cleanup();
    show({ kind: 'sent', reason: 'handed-over' }, {}, VIEWER);
    expect(await openPanel('sent')).toHaveTextContent('Nie musisz nic robić.Nadana');
  });

  it('should speak in the order header only where the page does not, and with no button', async () => {
    show({ kind: 'hold', reason: 'held' }, { variant: 'order-header' });
    expect(within(await openPanel('hold')).queryByRole('link')).toBeNull();
    for (const status of [
      { kind: 'todo', reason: 'no-label' },
      { kind: 'bad', reason: 'label-refused' },
    ] as const) {
      cleanup();
      show(status, { variant: 'order-header' });
      expect(await screen.findByText(WORDS[status.kind])).toBeInTheDocument();
      expect(screen.queryByRole('button')).toBeNull();
    }
  });

  it('should draw nothing without a status', () => {
    show(null as unknown as DisplayStatus);
    expect(document.querySelector('.word-badge')).toBeNull();
  });
});
