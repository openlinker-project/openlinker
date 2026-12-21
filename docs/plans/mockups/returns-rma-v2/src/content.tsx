// SCRATCH - untracked. RMA flow v2: the whole returns flow rebuilt from scratch in one quiet system, after
// three rounds of polishing the previous mockup (EZS44cGHWVhFBGqG5Hxwuv) through CSS overlays ran out.
import type { ReactElement } from 'react';

import './rma.css';
import { route } from './mock-api';
import type { BeforeAfterPair } from './before-after';
import type { Crumb } from './shell';
import { ReturnsList } from './rma-list';
import { Receive } from './rma-receive';
import { Complaint, CreateDialog, DisputeDetail, ReturnDetail } from './rma-detail';
import { ReasonsReport, RulesDialog } from './rma-extra';
import { OverDetail } from './rma-over';
import { Cases } from './rma-cases';
export { NEW } from './rma-new';

export const MOCKUP = {
  id: 'mk-rma-v2',
  title: 'Zwroty i reklamacje: nowy przepływ, wersja 2',
  issue: 'Wersja 1',
  issueUrl: 'https://claude.ai/artifact/EZS44cGHWVhFBGqG5Hxwuv#po-zmianie',
};

export const WHY = {
  problem: 'Ekrany zwrotów pokazują za dużo naraz: kilka kart, paneli i list obok siebie, a nie od razu widać, co kliknąć.',
  who: 'Magazynier przy stole ze zwrotami i osoba w biurze, która oddaje pieniądze i odpowiada na reklamacje.',
  example: { label: 'Przykład', text: 'Zwrot #A-4471-Z1 od Anny Kowalskiej z Allegro: koszulka i zestaw trzech mydeł. Wróciły koszulka i 2 mydła, różanego brak.' },
  scenario: [
    { text: 'Magazynier otwiera paczkę. Na ekranie są: przełącznik paczek, powód zwrotu, produkt, cztery pytania naraz i osobna karta z zawartością paczki.', bad: true },
    { text: 'Biuro otwiera zwrot. Obok siebie stoją karta „Teraz”, przebieg, szczegóły zamówienia i historia. Część informacji powtarza się w dwóch miejscach.', bad: true },
    { text: 'W obu miejscach trzeba najpierw znaleźć jedną rzecz do zrobienia.', bad: false },
  ],
  outcome: 'Każdy ekran ma jedną kartę z tym, co zrobić teraz. Przy przyjęciu wszystkie kroki są na jednym ekranie, a bieżący krok jest podświetlony.',
  decision: 'Czy ten układ (kroki na jednym ekranie, jedna karta „teraz”, fakty z boku) przenosimy do reszty aplikacji?',
};

export interface Shot { src: string; title: string; caption: string }
export const TODAY: Shot[] = [
  { src: 'shots/v1-receive-item.png', title: 'Przyjęcie, wersja 1', caption: 'Cztery odpowiedzi o stanie na raz i druga karta z paczką.' },
  { src: 'shots/v1-detail-refund.png', title: 'Zwrot, wersja 1', caption: 'Dwie kolumny: działanie po lewej, przebieg, szczegóły i historia po prawej.' },
  { src: 'shots/v1-list.png', title: 'Lista, wersja 1', caption: 'Status jako szara plakietka. Nie mówi, co zrobić.' },
];

export interface ProposalPage { path: string; crumb: Crumb; pages?: { path: string; crumb: Crumb }[] }
export const PROPOSAL_PAGE = (s: StateId, _variant?: string): ProposalPage => {
  if (s.startsWith('receive')) return { path: '/returns/receive', crumb: { group: 'sales', page: 'returnsReceive' } };
  if (s === 'detail-channel-done') return { path: '/returns/A-4519-Z1', crumb: { group: 'Zwroty', title: '#A-4519-Z1' } };
  if (s === 'detail-request') return { path: '/returns/SH-2240', crumb: { group: 'Zwroty', title: '#SH-2240' } };
  if (s === 'detail-cancelled') return { path: '/returns/E-2318-Z1', crumb: { group: 'Zwroty', title: '#E-2318-Z1' } };
  if (s === 'detail-ps') return { path: '/returns/PS-1042-Z1', crumb: { group: 'Zwroty', title: '#PS-1042-Z1' } };
  if (s.startsWith('claim-allegro')) return { path: '/returns/A-4588-R1', crumb: { group: 'Zwroty', title: '#A-4588-R1' } };
  if (s.startsWith('detail-over')) return { path: '/returns/E-2291-Z1', crumb: { group: 'Zwroty', title: '#E-2291-Z1' } };
  if (s === 'detail-dispute') return { path: '/returns/A-4502-Z1', crumb: { group: 'Zwroty', title: '#A-4502-Z1' } };
  if (s.startsWith('detail')) return { path: '/returns/A-4471-Z1', crumb: { group: 'Zwroty', title: '#A-4471-Z1' } };
  if (s === 'complaint') return { path: '/returns/S-1088-R1', crumb: { group: 'Zwroty', title: '#S-1088-R1' } };
  if (s === 'report') return { path: '/returns/report', crumb: { group: 'Zwroty', title: 'Raport powodów' } };
  return { path: '/returns', crumb: { group: 'Sprzedaż', title: 'Zwroty i reklamacje' } };
};

export const STATES = [
  { value: 'list', label: 'Lista', hint: 'Kolumna „Co zrobić” zamiast statusu.' },
  { value: 'list-loading', label: 'Lista: wczytywanie' },
  { value: 'list-empty', label: 'Lista: pusta' },
  { value: 'list-error', label: 'Lista: błąd', hint: 'Błąd nigdy nie udaje pustej listy.' },
  { value: 'list-selected', label: 'Lista: zaznaczone', hint: 'Akcje dla kilku zwrotów naraz.' },
  { value: 'create', label: 'Nowy zwrot' },
  { value: 'rules', label: 'Reguły' },
  { value: 'report', label: 'Raport powodów' },
  { value: 'receive-scan', label: 'Przyjęcie: skan', hint: 'Żadna paczka nie jest otwarta.' },
  { value: 'receive-item', label: 'Przyjęcie: zwrot', hint: 'Kliknij stan, kolejne kroki się zapalą.' },
  { value: 'receive-complaint', label: 'Przyjęcie: reklamacja' },
  { value: 'receive-exchange', label: 'Przyjęcie: wymiana' },
  { value: 'receive-qty', label: 'Przyjęcie: 2 sztuki', hint: 'Wyłącz „Wszystkie w tym samym stanie”.' },
  { value: 'receive-over', label: 'Przyjęcie: więcej niż zgłoszono', hint: 'Zgłoszono 2, w paczce 3.' },
  { value: 'receive-over-done-add', label: 'Nadwyżka: paczka sprawdzona, dopisz' },
  { value: 'receive-over-done-back', label: 'Nadwyżka: paczka sprawdzona, odeślij' },
  { value: 'receive-over-done-hold', label: 'Nadwyżka: paczka sprawdzona, do wyjaśnienia' },
  { value: 'detail-over-hold', label: 'Nadwyżka: decyzja na stronie zwrotu' },
  { value: 'detail-over-add', label: 'Nadwyżka: dopisana, zwrot 3 szt.' },
  { value: 'detail-over-back', label: 'Nadwyżka: etykieta do kupującego' },
  { value: 'detail-over-sent', label: 'Nadwyżka: etykieta gotowa' },
  { value: 'receive-done', label: 'Przyjęcie: sprawdzona' },
  { value: 'receive-closed', label: 'Przyjęcie: paczka zamknięta', hint: 'Co się stało i następna paczka.' },
  { value: 'receive-closed-add', label: 'Nadwyżka: zamknięta, dopisz' },
  { value: 'receive-closed-back', label: 'Nadwyżka: zamknięta, odeślij' },
  { value: 'receive-closed-hold', label: 'Nadwyżka: zamknięta, do wyjaśnienia' },
  { value: 'receive-unknown', label: 'Przyjęcie: paczka bez zwrotu' },
  { value: 'detail-refund', label: 'Zwrot: rozlicz' },
  { value: 'detail-company', label: 'Zwrot: kupiła firma' },
  { value: 'detail-exchange', label: 'Zwrot: wymiana na inny rozmiar' },
  { value: 'detail-exchange-other', label: 'Zwrot: wymiana na inny produkt', hint: 'Koszulka na 2 pary skarpetek. Wpisz „czapka” w pole „Dodaj produkt”.' },
  { value: 'detail-refuse', label: 'Zwrot: odmowa' },
  { value: 'detail-resolve', label: 'Zwrot: inne rozwiązanie' },
  { value: 'detail-dispute', label: 'Zwrot: w sporze' },
  { value: 'detail-done', label: 'Zwrot: zamknięty' },
  { value: 'complaint', label: 'Reklamacja: decyzja' },
  { value: 'claim-allegro', label: 'Reklamacja Allegro: czy towar wraca' },
  { value: 'claim-allegro-decide', label: 'Reklamacja Allegro: decyzja' },
  { value: 'detail-channel-done', label: 'Kanał zwrócił pieniądze sam' },
  { value: 'detail-request', label: 'Shopify: zgłoszenie do akceptacji' },
  { value: 'detail-cancelled', label: 'Erli: zwrot anulowany przez kanał' },
  { value: 'detail-ps', label: 'PrestaShop: zwrot dodany w OL' },
] as const;
export type StateId = (typeof STATES)[number]['value'];

route('GET', /\/returns/, () => ({ items: [], total: 0 }));

export function Proposal({ state, go }: { state: StateId; variant: string; go: (s: StateId) => void }): ReactElement {
  if (state.startsWith('receive')) return <Receive state={state as Parameters<typeof Receive>[0]['state']} go={go} />;
  if (['detail-channel-done', 'detail-request', 'detail-cancelled', 'detail-ps', 'claim-allegro', 'claim-allegro-decide'].includes(state)) return <Cases state={state as Parameters<typeof Cases>[0]['state']} go={go} />;
  if (state.startsWith('detail-over')) return <OverDetail state={state as Parameters<typeof OverDetail>[0]['state']} go={go} />;
  if (state === 'detail-dispute') return <DisputeDetail go={go} />;
  if (state === 'report') return <ReasonsReport go={go} />;
  if (state === 'rules') return <><ReturnsList state="list" go={go} /><RulesDialog go={go} /></>;
  if (state.startsWith('detail')) return <ReturnDetail state={state as Parameters<typeof ReturnDetail>[0]['state']} go={go} />;
  if (state === 'complaint') return <Complaint go={go} />;
  if (state === 'create') return <><ReturnsList state="list" go={go} /><CreateDialog go={go} /></>;
  return <ReturnsList state={state as Parameters<typeof ReturnsList>[0]['state']} go={go} />;
}

export const PAIRS: BeforeAfterPair[] = [
  { id: 'receive', title: 'Przyjęcie', before: 'shots/v1-receive-item.png', after: 'shots/after-receive-item.png', note: 'Te same kroki na jednym ekranie, bez skrótów klawiszowych i bez danych zamówienia nad produktem.' },
  { id: 'detail', title: 'Zwrot', before: 'shots/v1-detail-refund.png', after: 'shots/after-detail-refund.png', note: 'Kwota do zwrotu w jednej karcie. Z boku tylko przebieg i zamówienie.' },
  { id: 'list', title: 'Lista', before: 'shots/v1-list.png', after: 'shots/after-list.png', note: 'Kolumna mówi, co zrobić, a nie jaki jest status.' },
  { id: 'complaint', title: 'Reklamacja', before: 'shots/v1-complaint.png', after: 'shots/after-complaint.png', note: 'Termin, produkt, prośba klienta i decyzja w jednej karcie.' },
];

export const CHANGES = [
  { area: 'Termin', before: 'Tylko data', after: 'Data i skutek po terminie: „potem zwrot automatyczny”, „potem uznana”' },
  { area: 'Lista', before: 'Same zakładki', after: 'Wyszukiwarka, filtr kanału, zaznaczanie wielu zwrotów, zakładka „W sporze”' },
  { area: 'Rozliczenie', before: 'Tylko zwrot pieniędzy', after: 'Zwrot pieniędzy albo wymiana na dowolny produkt z magazynu (różnica wraca do kupującego), wniosek o zwrot prowizji Allegro, bon niedostępny w Allegro' },
  { area: 'Odmowa', before: 'Odmowa i rozwiązania na jednej liście', after: 'Osobno „Odmów” (powód, uzasadnienie, zdjęcia) i „Inne rozwiązanie” (nowy towar, naprawa, część)' },
  { area: 'Przyjęcie', before: 'Na stan albo nie do sprzedaży', after: 'Na stan, do naprawy, do decyzji, utylizacja' },
  { area: 'Przyjęcie', before: 'Jedna sztuka na linii', after: 'Licznik sztuk i „Wszystkie w tym samym stanie” albo każda sztuka osobno' },
  { area: 'Przyjęcie', before: 'Brak numeru seryjnego', after: 'Numer seryjny i zgodność ze sprzedanym egzemplarzem' },
  { area: 'Nadwyżka w paczce', before: 'Brak', after: 'Licznik sztuk bez limitu. Nadwyżkę dopisuje się do zwrotu, odsyła kupującemu albo odkłada do decyzji na stronie zwrotu' },
  { area: 'Wiadomości', before: 'Brak', after: 'Wątek z kanału na stronie zwrotu i ekran sporu z odpowiedzią i zdjęciami' },
  { area: 'Ustawienia', before: 'Brak', after: 'Reguły automatyczne, raport powodów' },
];
export const FLOW = {
  title: 'Nadwyżka w paczce: cała ścieżka',
  sub: 'Zwrot #E-2291-Z1: zgłoszono 2 kubki, w paczce 3. Kliknij krok, żeby otworzyć ekran.',
  start: { label: 'Przyjęcie: wpisz 3 szt.', state: 'receive-over' },
  branches: [
    { label: 'Dopisz do zwrotu', steps: [
      { label: 'Paczka sprawdzona: 3 szt. na stan', state: 'receive-over-done-add' },
      { label: 'Zamknięta: +3 szt. na stanie', state: 'receive-closed-add' },
      { label: 'Zwrot pieniędzy 44,97 zł', state: 'detail-over-add' },
    ] },
    { label: 'Odeślij klientowi', steps: [
      { label: 'Paczka sprawdzona: 1 szt. poza stanem', state: 'receive-over-done-back' },
      { label: 'Zamknięta: +2 szt. na stanie', state: 'receive-closed-back' },
      { label: 'Etykieta do kupującego', state: 'detail-over-back' },
      { label: 'Etykieta gotowa, zwrot 29,98 zł', state: 'detail-over-sent' },
    ] },
    { label: 'Do wyjaśnienia', steps: [
      { label: 'Paczka sprawdzona: 1 szt. poza stanem', state: 'receive-over-done-hold' },
      { label: 'Zamknięta: +2 szt. na stanie', state: 'receive-closed-hold' },
      { label: 'Lista: „Zdecyduj o nadwyżce”', state: 'list' },
      { label: 'Wiadomość do kupującego i decyzja', state: 'detail-over-hold' },
      { label: 'Dalej jak „Dopisz” albo „Odeślij”', state: '' },
    ] },
  ],
};

export const UNCHANGED: string[] = [
  'Te same dane i przypadki co w wersji 1.',
  'Przełącznik paczek nad przyjęciem i karta z zawartością paczki po prawej.',
  'Zwrot pieniędzy w Allegro robi Allegro. OL zapisuje potwierdzenie operatora i proponuje korektę faktury.',
];
export const OPEN: string[] = [
  'Makieta nie pokazuje stanów, które OL już ma: przyjęcie na stan zablokowane („Oznacz jako obsłużone ręcznie”), zwrot pieniędzy niepotwierdzony („nie zwracaj drugi raz”), zwrot bez zamówienia („Dopasuj do zamówienia”), widok tylko do odczytu.',
  'Zasady automatycznego zwrotu w Allegro (7 dni) pochodzą z forum sprzedawców. Do potwierdzenia w panelu Allegro.',
  'Kwota prowizji i liczby w raporcie są przykładowe.',
  'Kto płaci za odesłanie nadwyżki. W makiecie koszt pokazany bez decyzji.',
  'Jak pobrać dopłatę, gdy wymiana jest droższa niż zwracany towar. W makiecie taka wymiana jest zablokowana.',
];
