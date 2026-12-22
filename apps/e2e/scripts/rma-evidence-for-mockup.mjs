#!/usr/bin/env node
/**
 * RMA v2: evidence for the mockup's "Plan wdrożenia" tab (#4624).
 *
 * Reads the e2e matrix (`local-e2e-runs/rma/matrix.jsonl`, latest entry per
 * feature and platform) and the pixel-parity results (`parity.jsonl`, desktop
 * light), writes `src/rma-evidence.json` for the mockup build, and copies the
 * screenshots into the mockup's build output so the artifact can show them.
 *
 * Usage: node scripts/rma-evidence-for-mockup.mjs <mockup-out-dir>
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = resolve(HERE, '../local-e2e-runs/rma');
const SRC = resolve(HERE, '../../../docs/plans/mockups/returns-rma-v2/src');
const out = process.argv[2];
if (!out) {
  console.error('usage: rma-evidence-for-mockup.mjs <mockup-out-dir>');
  process.exit(1);
}

/** Polish facts per cell; the matrix note (English) stays as the detail. */
const CELLS = {
  'E7-list|shopify': ['E7', 'Lista zwrotów', 'Zakładki sumują się do wszystkich zwrotów; szukanie po kliencie znajduje zwroty przez zamówienie; CSV zaznaczonych.'],
  'E7-rules|shopify': ['E7', 'Reguły zwrotów', 'Reguła na zdarzeniu zwrotu wyłączona i włączona z okna „Reguły” na liście zwrotów.'],
  'E7-report|shopify': ['E7', 'Raport powodów', 'Raport z 90 dni: powody, najczęściej zwracane produkty i czasy, z żywych zwrotów.'],
  'E7-channel-refund|shopify': ['E7', 'Zwrot pieniędzy w panelu Shopify', 'Zwrot pieniędzy zrobiony w panelu Shopify oznaczył pozycję zwrotu jako zwróconą.'],
  'E7-channel-refund|prestashop': ['E7', 'Korekta w PrestaShop', 'Korekta (order slip) w PrestaShop oznaczyła pozycję zwrotu jako zwróconą.'],
  'E7-channel-refund|allegro': ['E7', 'Zwrot zakończony w Allegro', 'Allegro zakończyło zwrot; OL oznaczył go jako zwrócony bez ręcznego potwierdzania.'],
  'E7-channel-refusal|allegro': ['E7', 'Odmowa w Allegro', 'Allegro odrzuciło zwrot pieniędzy; OL oznaczył pozycję jako odmowę.'],
  'E4-complaint|allegro': ['E4', 'Reklamacja z Allegro', 'Reklamacja z Allegro w OL z terminem i prośbą klienta. Odpowiedź „nie musi wracać” i decyzja (obniżenie ceny 20 zł) wysłane z OL; Allegro: reklamacja uznana.'],
  'E5-exchange|prestashop': ['E5', 'Wymiana na inny towar', 'Zwrot kubka (60,27 zł) wymieniony na mydło (29 zł): OL utworzył opłacone zamówienie w PrestaShop i zapisał zwrot różnicy 31,27 zł.'],
  'E5-exchange|shopify': ['E5', 'Wymiana w Shopify', 'Wymiana zwrotu koszulki (82,99 zł) na inny towar: OL utworzył opłacone zamówienie #1185 w Shopify.'],
  'E5-receive-unknown|prestashop': ['E5', 'Paczka bez zwrotu', 'Paczka spoza listy dopasowana do zamówienia po numerze: OL zapisał zwrot z jego pozycjami i otworzył paczkę do sprawdzenia.'],
  'E5-create|shoper': ['E5', 'Nowy zwrot z kodem InPost', 'Zwrot zapisany w OL do zamówienia Shoper z opcją „Kod InPost dla klienta”: od razu powstała etykieta zwrotna do paczkomatu sklepu.'],
  'E5-return-label|shoper': ['E5', 'Etykieta zwrotna InPost', 'Etykieta InPost od kupującego do paczkomatu sklepu, utworzona ze zwrotu; PDF pobrany.'],
  'E4-complaint|shoper': ['E4', 'Reklamacja wpisana w OL', 'Reklamacja do zamówienia Shoper z terminem 14 dni. Decyzja „wymiana” zapisana raz, druga odrzucona (409).'],
  'E6-documents|shoper': ['E6', 'Korekta z dostawą i e-mail', 'Korekta faktury inFakt obejmuje zwróconą sztukę i koszt dostawy; potem dostawa jest już skorygowana, a korekta idzie do kupującego e-mailem.'],
  'E2-commission|allegro': ['E2', 'Wniosek o zwrot prowizji', 'Wniosek o zwrot prowizji złożony w Allegro z ekranu zwrotu; status Allegro zapisany bez zmian.'],
  'K1-close|shopify': ['E2', 'Zamknięcie zwrotu w Shopify', 'Zwrot pieniędzy wysłany z OpenLinkera do Shopify zamyka zwrot w Shopify (CLOSED).'],
  'E2-refund-from-ol|allegro': ['E2', 'Zwrot pieniędzy z OL', 'Zwrot potwierdzony w OpenLinkerze wysłany do Allegro za zwrócone sztuki. Allegro przyjmuje go i rozlicza później.'],
  'E2-refund-from-ol|woocommerce': ['E2', 'Zwrot pieniędzy z OL', 'Zwrot potwierdzony w OpenLinkerze powstał w sklepie. Przy przelewie sklep go zapisuje, a kupującemu przelewasz sam. Drugie potwierdzenie odrzucone (409).'],
  'E0-1|shopify': ['E0', 'Odmowa z OL', 'Odmowa doszła do Shopify i zdjęła zwrot z „Do przyjęcia”, z datą odmowy.'],
  'E0-2|shoper': ['E0', 'Korekta in-doubt', 'Korekta w inFakt dociągnięta od dostawcy, druga propozycja liczy od korekty, bez duplikatu.'],
  'path|prestashop': ['E3', 'Cała ścieżka zwrotu', 'Zwrot przychodzi ze sklepu do nowego, zafakturowanego zamówienia, paczka przyjęta, sztuka wraca na stan, jedno kliknięcie zapisuje zwrot pieniędzy i wystawia korektę inFakt.'],
  'path|shoper': ['E3', 'Cała ścieżka zwrotu', 'Zwrot zapisany w OL do nowego, zafakturowanego zamówienia, paczka przyjęta, sztuka wraca na stan w Shoperze, jedno kliknięcie zapisuje zwrot pieniędzy i wystawia korektę inFakt.'],
  'path|woocommerce': ['E3', 'Cała ścieżka zwrotu', 'Zwrot zapisany w OL, paczka przyjęta, sztuka wraca na stan w sklepie, jedno kliknięcie zwraca pieniądze w WooCommerce i wystawia korektę inFakt.'],
  'E0-3|woocommerce': ['E0', 'Pełny zwrot w WooCommerce', 'Zamówienie zostaje zrealizowane, nie anulowane, bez drugiego przywrócenia stanu.'],
  'E0-4-5|shoper': ['E0', 'Zwrot ręczny i limit sztuk', 'Linia połączona z pozycją zamówienia; zwrot ponad sprzedane odrzucony.'],
  'E0-6|shopify': ['E0', 'Podwójny stan (strona zwrotu)', 'Przyjęcie na stan w Shopify prosi o potwierdzenie stanu.'],
  'E0-7|prestashop': ['E0', 'Powód 422 z inFakt', 'OL zapisuje i pokazuje pola, które odrzucił inFakt.'],
  'E0-8a|shopify': ['E0', 'Blokada przyjęcia na stan', 'Powód blokady to odpowiedź Shopify; jest „Spróbuj ponownie”.'],
  'E0-8b|shopify': ['E0', 'Ponowna próba', 'Po poprawie lokalizacji „Spróbuj ponownie” przyjęło sztukę na stan.'],
  'E1-approve|shopify': ['E1', 'Akceptacja zgłoszenia', 'Zgłoszenie zaakceptowane z OL, w Shopify zwrot jest otwarty.'],
  'E1-cancelled|shopify': ['E1', 'Zwrot anulowany w kanale', 'Stan „Anulowany w kanale”, zwrot znika z „Do przyjęcia”.'],
  'E1-ingest|erli': ['E1', 'Zwrot z Erli', 'Zwrot z zamówienia Erli w OL: powód i 1 szt., bez numeru konta kupującego.'],
  'E1-ingest|prestashop': ['E1', 'Zwrot z PrestaShop', 'Zwrot przez moduł 1.12.0 z pytaniem kupującego; zmiana stanu odczytana.'],
  'E1-reason|allegro': ['E1', 'Powód i komentarz z Allegro', 'Kod powodu na linii, komentarz kupującego jako notatka.'],
  'D3-E1|prestashop': ['E3', 'Nadwyżka, stan, zdjęcie, na stan', 'Zgłoszono 2, w paczce 3. 2 szt. na stan, 1 do odesłania; zdjęcie zapisane.'],
  'D1-D2-E4|prestashop': ['E3', 'Mniej sztuk, blokada, ręcznie', 'Zgłoszono 2, w paczce 1. Sklep nie przyjął na stan, przy zamknięciu ostrzeżenie, potem „obsłużone ręcznie”.'],
  'E2|prestashop': ['E3', 'Utylizacja', 'Uszkodzona sztuka zutylizowana, stan w sklepie bez zmian.'],
  'E3-double-stock|shopify': ['E3', 'Podwójny stan (przyjęcie)', 'Podsumowanie paczki prosi o potwierdzenie, potem sztuka na stan w Shopify.'],
  'E3-bench|prestashop': ['E3', 'Pakowacz na stanowisku', 'Nowe konto pakowacza przyjęło paczkę na /bench/returns; strona zwrotu dla niego zamknięta.'],
};

/** Which rows of the plan's matrix a cell proves (the matrix names rows in Polish). */
const ROWS = {
  'E7-channel-refund|shopify': ['Zwrot zrobiony w panelu kanału'],
  'E7-channel-refund|prestashop': ['Zwrot zrobiony w panelu kanału'],
  'E7-channel-refund|allegro': ['Zwrot zrobiony w panelu kanału'],
  'E7-channel-refusal|allegro': ['Zwrot zrobiony w panelu kanału'],
  'E4-complaint|allegro': ['Reklamacja'],
  'E4-complaint|shoper': ['Reklamacja'],
  'E5-exchange|prestashop': ['Wymiana'],
  'E5-return-label|shoper': ['Etykieta zwrotna'],
  'E5-create|shoper': ['Etykieta zwrotna'],
  'E5-exchange|shopify': ['Wymiana'],
  'E5-receive-unknown|prestashop': ['Przyjęcie paczki'],
  'E0-1|shopify': ['Odmowa z OL'],
  'E0-2|shoper': ['Faktura i korekta'],
  'path|prestashop': ['Zwrot przychodzi z kanału', 'Przyjęcie paczki', 'Na stan w systemie głównym', 'Faktura i korekta'],
  'path|shoper': ['Przyjęcie paczki', 'Na stan w systemie głównym', 'Faktura i korekta'],
  'path|woocommerce': ['Przyjęcie paczki', 'Na stan w systemie głównym', 'Zwrot pieniędzy z OL', 'Faktura i korekta'],
  'E0-3|woocommerce': ['Zwrot zrobiony w panelu kanału'],
  'E0-4-5|shoper': ['Więcej sztuk niż zgłoszono / sprzedano'],
  'E0-6|shopify': ['Podwójny stan'],
  'E0-8b|shopify': ['Na stan w systemie głównym'],
  'E1-approve|shopify': ['Akceptacja zgłoszenia'],
  'E1-ingest|erli': ['Zwrot przychodzi z kanału'],
  'E1-ingest|prestashop': ['Zwrot przychodzi z kanału'],
  'E1-reason|allegro': ['Powód i komentarz kupującego'],
  'D3-E1|prestashop': ['Przyjęcie paczki', 'Na stan w systemie głównym', 'Więcej sztuk niż zgłoszono / sprzedano'],
  'E3-double-stock|shopify': ['Podwójny stan', 'Przyjęcie paczki'],
  'E2-refund-from-ol|woocommerce': ['Zwrot pieniędzy z OL'],
  'E2-refund-from-ol|allegro': ['Zwrot pieniędzy z OL'],
  'K1-close|shopify': ['Zamknięcie zwrotu w kanale', 'Zwrot pieniędzy z OL'],
  'E2-commission|allegro': ['Zwrot pieniędzy z OL'],
  'E6-documents|shoper': ['Faktura i korekta'],
};

function lastBy(file, key) {
  if (!existsSync(file)) return [];
  const map = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    const row = JSON.parse(line);
    map.set(key(row), row);
  }
  return [...map.values()];
}

mkdirSync(resolve(out, 'shots/evidence'), { recursive: true });
const cells = lastBy(resolve(RUN, 'matrix.jsonl'), (r) => `${r.feature}|${r.platform}`).map((r) => {
  const pl = CELLS[`${r.feature}|${r.platform}`];
  let shot = null;
  if (r.shot && existsSync(r.shot)) {
    shot = `shots/evidence/${basename(r.shot)}`;
    copyFileSync(r.shot, resolve(out, shot));
  }
  return {
    rows: ROWS[`${r.feature}|${r.platform}`] ?? [],
    phase: pl?.[0] ?? r.feature.slice(0, 2),
    title: pl?.[1] ?? r.feature,
    text: pl?.[2] ?? r.note,
    platform: r.platform,
    status: r.status,
    detail: r.note,
    test: r.test,
    at: r.at,
    shot,
  };
});

mkdirSync(resolve(out, 'shots/parity'), { recursive: true });
const parity = lastBy(resolve(RUN, 'parity.jsonl'), (r) => `${r.state}|${r.viewport}|${r.theme}`)
  .filter((r) => r.viewport === 'desktop' && r.theme === 'light')
  .map((r) => {
    const name = `${r.state}--${r.viewport}--${r.theme}`;
    const files = {};
    for (const kind of ['live', 'mockup', 'diff']) {
      const from = resolve(RUN, 'parity', `${name}-${kind}.png`);
      if (existsSync(from)) {
        files[kind] = `shots/parity/${name}-${kind}.png`;
        copyFileSync(from, resolve(out, files[kind]));
      }
    }
    return { state: r.state, ratio: r.ratio, at: r.at, files };
  });
const allVariants = lastBy(resolve(RUN, 'parity.jsonl'), (r) => `${r.state}|${r.viewport}|${r.theme}`);

writeFileSync(
  resolve(SRC, 'rma-evidence.json'),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), cells, parity, variants: allVariants.map(({ state, viewport, theme, ratio }) => ({ state, viewport, theme, ratio })) }, null, 2)}\n`,
);
console.log(`cells ${cells.length}, parity ${parity.length} (of ${allVariants.length} variants)`);
