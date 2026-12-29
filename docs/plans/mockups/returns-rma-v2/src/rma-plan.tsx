// SCRATCH - untracked. "Plan wdrożenia" view: phases, the per-platform e2e evidence matrix (state from the live
// sandbox run on 21.12.2026), today's screenshots, and how the implementation is checked pixel-perfect against
// this mockup. Cells marked "czeka" get a screenshot and a test id once the phase ships.
import { useState, type ReactElement } from 'react';

import EVIDENCE from './rma-evidence.json';

interface EvidenceCell { rows: string[]; phase: string; title: string; text: string; platform: string; status: string; detail: string; test: string; at: string; shot: string | null }
const CELLS = EVIDENCE.cells as EvidenceCell[];
const PLATFORM_KEY: Record<string, string> = { Allegro: 'allegro', Shopify: 'shopify', PrestaShop: 'prestashop', WooCommerce: 'woocommerce', Shoper: 'shoper', Erli: 'erli', Amazon: 'amazon' };
const afterFor = (row: string, platform: string): EvidenceCell | undefined => CELLS.find((c) => c.rows.includes(row) && c.platform === PLATFORM_KEY[platform]);
const pct = (r: number): string => `${(r * 100).toFixed(2).replace('.', ',')}%`;

type St = 'ok' | 'part' | 'no' | 'bug' | 'na' | 'blocked' | 'none';
const ST_LABEL: Record<St, string> = { ok: 'Działa', part: 'Częściowo', no: 'Brak', bug: 'Błąd', na: 'Nie dotyczy', blocked: 'Zablokowane', none: 'Nie testowane' };

const PLATFORMS = ['Allegro', 'Shopify', 'PrestaShop', 'WooCommerce', 'Shoper', 'Erli', 'Amazon'] as const;

interface Row { f: string; phase: string; cells: [St, string][] }
const MATRIX: Row[] = [
  { f: 'Zwrot przychodzi z kanału', phase: 'E1', cells: [
    ['ok', 'Po ok. 30 s. Pobieranie jest domyślnie wyłączone.'], ['ok', 'Do 2 pobrań opóźnienia (okrążenia).'], ['no', 'Moduł OL nie ma haka zwrotu.'],
    ['no', 'WooCommerce nie ma zwrotów, tylko wtyczki.'], ['no', 'API nie udostępnia zwrotów integracjom.'], ['no', 'Zwrot jest w API (returns[]), OL go nie czyta.'], ['blocked', 'Brak konta sprzedawcy.'] ] },
  { f: 'Powód i komentarz kupującego', phase: 'E1', cells: [
    ['part', 'Powód zamienia się w „inny”, komentarz ginie.'], ['part', 'Powód zamienia się w „inny”.'], ['na', ''], ['na', ''], ['na', ''], ['none', ''], ['blocked', ''] ] },
  { f: 'Akceptacja zgłoszenia', phase: 'E1', cells: [
    ['na', 'Allegro nie ma kroku akceptacji.'], ['no', 'OL odpowiada 409 „kanał już zdecydował”.'], ['na', ''], ['na', ''], ['no', 'Akceptacja tylko w panelu.'], ['na', ''], ['blocked', ''] ] },
  { f: 'Odmowa z OL', phase: 'E0', cells: [
    ['bug', 'Odmowa dochodzi do Allegro, ale zwrot zostaje w „Do przyjęcia”.'], ['bug', 'Odmowa dochodzi do Shopify, zwrot zostaje w „Do przyjęcia”, brak daty odmowy.'], ['na', ''], ['na', ''], ['no', 'Brak API.'], ['no', 'Brak API.'], ['blocked', ''] ] },
  { f: 'Przyjęcie paczki', phase: 'E3', cells: [
    ['ok', '2 szt. przyjęte.'], ['ok', ''], ['ok', ''], ['none', ''], ['ok', ''], ['none', ''], ['blocked', ''] ] },
  { f: 'Na stan w systemie głównym', phase: 'E3', cells: [
    ['ok', 'PrestaShop 24 → 26, nowy stan od razu w ofercie Allegro. Wymaga oferty powiązanej z produktem.'], ['part', '69 → 71. Zła lokalizacja blokuje linię do ręcznego odblokowania.'], ['ok', '24 → 26.'],
    ['none', ''], ['ok', '47 → 48, po synchronizacji stanów.'], ['none', ''], ['blocked', ''] ] },
  { f: 'Podwójny stan', phase: 'E3', cells: [
    ['none', ''], ['bug', '71 → 73: te same 2 szt. przyjęte w OL i w Shopify.'], ['none', 'Nie odtworzony.'], ['part', 'Sklep sam przywraca towar przy zwrocie pieniędzy.'], ['none', ''], ['na', ''], ['blocked', ''] ] },
  { f: 'Więcej sztuk niż zgłoszono / sprzedano', phase: 'E3', cells: [
    ['none', ''], ['no', 'Nadwyżka: 409 over-receipt.'], ['none', ''], ['none', ''], ['bug', '3 zwroty jedynej sprzedanej sztuki przyjęte.'], ['none', ''], ['blocked', ''] ] },
  { f: 'Zwrot pieniędzy z OL', phase: 'E2', cells: [
    ['no', 'OL tylko potwierdza zwrot zrobiony w Allegro.'], ['part', '43,49 zł przeszło, bez powiązania ze zwrotem w Shopify.'], ['part', 'Tylko potwierdzenie operatora.'], ['no', 'API pozwala, OL nie ma kodu.'], ['no', 'API zablokowane (403).'], ['no', 'Brak API.'], ['blocked', ''] ] },
  { f: 'Zwrot zrobiony w panelu kanału', phase: 'E2', cells: [
    ['part', 'OL czyta tylko zakończone (SUCCESS). W sandboxie zwrot wisi IN_PROGRESS.'], ['no', 'OL nie widzi.'], ['no', 'OL nie widzi noty.'], ['bug', 'Pełny zwrot po wysyłce = anulowanie zamówienia w OL.'], ['ok', 'Status „zwrócone” → „refunded”, bez anulowania.'], ['none', ''], ['blocked', ''] ] },
  { f: 'Zamknięcie zwrotu w kanale', phase: 'E2', cells: [
    ['ok', 'FINISHED odczytany.'], ['no', 'Zwrot w Shopify zostaje otwarty.'], ['na', ''], ['na', ''], ['no', ''], ['no', ''], ['blocked', ''] ] },
  { f: 'Reklamacja', phase: 'E4', cells: [
    ['part', 'Wątek i termin działają. Decyzji z OL brak. Termin 2 dni „czy towar wraca” jest tylko w tekście czatu.'], ['na', ''], ['na', ''], ['no', ''], ['no', ''], ['no', 'Tylko czat Erli.'], ['blocked', ''] ] },
  { f: 'Wiadomości', phase: 'E4', cells: [
    ['bug', 'Odpowiedź dochodzi. Komunikaty systemowe Allegro pokazane jako sprzedawca.'], ['no', ''], ['none', ''], ['part', 'Tylko notatka dla klienta.'], ['part', 'Tylko notatki.'], ['no', 'Brak API.'], ['blocked', ''] ] },
  { f: 'Wymiana', phase: 'E5', cells: [
    ['none', ''], ['none', 'Nowe zamówienie w Shopify. Natywna wymiana Shopify (exchangeLineItems) jest tylko przy tworzeniu zwrotu, nie do zwrotu zgłoszonego przez kupującego.'], ['none', 'Nowe zamówienie w sklepie.'], ['none', ''], ['none', ''], ['na', ''], ['blocked', ''] ] },
  { f: 'Etykieta zwrotna', phase: 'E5', cells: [
    ['na', 'Allegro wydaje etykietę kupującemu samo.'], ['none', ''], ['none', ''], ['none', ''], ['none', 'Etykieta InPost do paczkomatu sklepu.'], ['na', ''], ['blocked', ''] ] },
  { f: 'Faktura i korekta', phase: 'E6', cells: [
    ['bug', 'Faktura 10/12/2026 OK. Korekta powstaje w inFakt, a OL pokazuje „odrzucona”.'], ['blocked', 'Ceny netto, OL nie fakturuje.'], ['blocked', 'Stawka 0% w danych testowych.'],
    ['none', ''], ['bug', 'Faktura 9/12/2026 OK. Zwrot ręczny bez nazwy nie daje propozycji. Ten sam błąd korekty.'], ['none', ''], ['blocked', ''] ] },
  { f: 'Automatyzacja: e-mail po przyjęciu', phase: 'E7', cells: [
    ['none', ''], ['none', ''], ['none', ''], ['none', ''], ['ok', 'E-mail „Otrzymaliśmy Twój zwrot” doszedł do kupującego.'], ['none', ''], ['blocked', ''] ] },
];

const PHASES = [
  { id: 'E0', name: 'Błędy znalezione w testach', what: 'Odmowa zdejmuje zwrot z „Do przyjęcia”. Korekta in-doubt dociągana od dostawcy, bez komunikatu „odrzucił”. Pełny zwrot w WooCommerce nie anuluje zamówienia. Autor komunikatów systemowych Allegro. Limit zwracanych sztuk. Powód 422 z inFakt zapisany i pokazany.', pins: '-', days: '4-5' },
  { id: 'E1', name: 'Zwroty z kanałów', what: 'Erli (returns[] z zamówienia), PrestaShop (hak modułu), Shopify (akceptacja, webhooki returns/*), Allegro (powód i komentarz, status, pobieranie domyślnie włączone). Anulowanie zwrotu przez kanał.', pins: '17, 21, 22', days: '6-8' },
  { id: 'E2', name: 'Pieniądze', what: 'Zwrot z OL w Allegro i WooCommerce. Odczyt zwrotu w toku i powiązanie ze zwrotem. „Kanał zwrócił sam”. Zamknięcie zwrotu w Shopify (returnProcess). Wniosek o zwrot prowizji Allegro (#2379).', pins: '6, 11, 20', days: '8-10' },
  { id: 'E3', name: 'Przyjęcie i stan', what: 'Ocena stanu sztuki, zdjęcia, nadwyżka, skan etykiety i EAN, „Do decyzji” jako stan, ostrzeżenie o podwójnym stanie, czytelny powód blokady (np. zła lokalizacja).', pins: '1-5, 15, 18, 24', days: '6-8' },
  { id: 'E4', name: 'Reklamacje i wiadomości', what: 'Rodzaj „reklamacja” z terminem. Decyzja i „czy towar ma wrócić” w Allegro. Wiadomości (PR #4584) i „Problemy z zakupem” z /messaging.', pins: '8, 9, 10, 19, 23', days: '6-8' },
  { id: 'E5', name: 'Wymiana i etykieta', what: 'Natywna wymiana w Shopify, wymiana jako nowe zamówienie w innych kanałach, etykieta do kupującego jako krok zwrotu.', pins: '7, 13', days: '5-7' },
  { id: 'E6', name: 'Dokumenty', what: 'Korekta po decyzji o towarze, e-mail z korektą, korekta kosztu dostawy (#3290), korekta po korekcie, zwrot przy paragonie.', pins: '16', days: '4-5' },
  { id: 'E7', name: 'Ekrany według makiety', what: 'Lista (segmenty, wyszukiwarka, akcje zbiorcze, CSV), przyjęcie z przypiętą paczką, strona zwrotu, reguły, raport powodów. Sprawdzenie pixel-perfect.', pins: '12, 14', days: '8-10' },
];

const ENVS = [
  ['Allegro', 'Sandbox, sprzedawca SandBoxOL. Kupujący: drugie konto, klikane ręcznie.', '15'],
  ['Shopify', 'Sklep deweloperski Shopify. Zamówienia i zwroty przez Admin API.', '14'],
  ['PrestaShop', 'Stos lokalny, moduł OL. Zwrot z frontu sklepu i nota z panelu.', '10'],
  ['WooCommerce', 'Stos lokalny z TLS. Zwrot pieniędzy przez REST i panel.', '8'],
  ['Shoper', 'Sklep 309448, integracja „OpenLinker RMA e2e”. Panel przez Playwright.', '9'],
  ['Erli', 'Sandbox Demo-OL, tylko odczyt (bez pobierania zamówień).', '5'],
  ['Amazon', 'Brak konta sprzedawcy. Do czasu konta: tylko raporty przykładowe.', '6'],
  ['Dokumenty', 'inFakt sandbox, eparagony sandbox, KSeF test, Subiekt GT przez bridge.', '12'],
] as const;

const SHOTS = [
  { src: 'shots/e2e-allegro-return.png', cap: 'Allegro: zwrot 2 kubków połączony z linią zamówienia, propozycja korekty 79,80 zł.' },
  { src: 'shots/e2e-shopify-blocked.png', cap: 'Shopify: przyjęcie na stan zablokowane. Komunikat mówi, że Shopify nie przyjmuje korekt, a przyczyną była zła lokalizacja.' },
  { src: 'shots/e2e-claim-thread.png', cap: 'Allegro: reklamacja w kontakcie z kupującym. Komunikat systemowy Allegro po stronie sprzedawcy.' },
  { src: 'shots/e2e-list.png', cap: 'Lista zwrotów dziś: zwroty bez zamówienia na górze.' },
  { src: 'shots/e2e-mailpit.png', cap: 'Automatyzacja: e-mail do kupującego po przyjęciu zwrotu (Mailpit).' },
  { src: 'shots/e2e-shoper-integration.png', cap: 'Shoper: integracje API w panelu sklepu 309448.' },
];

const PIXEL = [
  ['list', 'Lista', '/returns'],
  ['receive-scan', 'Przyjęcie: skan', '/returns/receive'],
  ['receive-item', 'Przyjęcie: zwrot', '/returns/receive'],
  ['receive-qty', 'Przyjęcie: 2 sztuki', '/returns/receive'],
  ['receive-over', 'Przyjęcie: więcej niż zgłoszono', '/returns/receive'],
  ['receive-done', 'Paczka sprawdzona', '/returns/receive'],
  ['detail-refund', 'Zwrot: rozlicz', '/returns/:id'],
  ['detail-exchange-other', 'Wymiana na inny produkt', '/returns/:id'],
  ['complaint', 'Reklamacja: decyzja', '/returns/:id'],
  ['claim-allegro', 'Reklamacja Allegro', '/returns/:id'],
  ['detail-channel-done', 'Kanał zwrócił sam', '/returns/:id'],
  ['detail-request', 'Shopify: zgłoszenie', '/returns/:id'],
  ['detail-over-hold', 'Nadwyżka: decyzja', '/returns/:id'],
  ['detail-ps', 'PrestaShop: zwrot w OL', '/returns/:id'],
] as const;

function Chip({ s }: { s: St }): ReactElement {
  return <span className="mk-st" data-s={s}>{ST_LABEL[s]}</span>;
}

export function PlanView(): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const counts = MATRIX.flatMap((r) => r.cells.map((c) => c[0])).reduce<Record<string, number>>((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {});
  return (
    <div className="mk-stack mk-plan">
      <section className="mk-card mk-enter">
        <h2 className="mk-plan__h">Stan na 21.12.2026</h2>
        <p className="mk-muted">Testy na żywo w sandboxach: Allegro, Shopify, PrestaShop, WooCommerce, Shoper, Erli, inFakt. Kod z main (v0.24.0) i gałąź wiadomości 3521.</p>
        <ul className="mk-plan__sum">
          {(['ok', 'part', 'bug', 'no', 'blocked'] as St[]).map((s) => <li key={s}><Chip s={s} /><b>{counts[s] ?? 0}</b></li>)}
        </ul>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-done">
        <h2 id="mk-done" className="mk-plan__h">Po wdrożeniu, stan na {EVIDENCE.generatedAt.slice(8, 10)}.{EVIDENCE.generatedAt.slice(5, 7)}</h2>
        <p className="mk-muted">Każdy wiersz to test Playwright na prawdziwym stosie z kodem z gałęzi 4624-rma-returns-e2e. Zrzut i id testu przy każdym.</p>
        <ul className="mk-plan__sum">
          {[...new Set(CELLS.map((c) => c.phase))].sort().map((ph) => <li key={ph}><span className="mk-st" data-s="ok">{ph}</span><b>{CELLS.filter((c) => c.phase === ph).length}</b></li>)}
          <li><span className="mk-st" data-s="ok">Pixel-perfect</span><b>{EVIDENCE.variants.filter((v) => v.ratio <= 0.01).length} z {EVIDENCE.variants.length}</b></li>
        </ul>
        <div className="mk-shots">
          {CELLS.map((c) => (
            <figure key={`${c.title}|${c.platform}`}>
              {c.shot ? <a href={c.shot} target="_blank" rel="noreferrer"><img src={c.shot} alt={c.text} /></a> : null}
              <figcaption><b>{c.phase} · {c.title}, {c.platform}</b><br />{c.text}<br /><span className="mk-muted">{c.test.split(' > ').slice(-1)[0]}</span></figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-ph">
        <h2 id="mk-ph" className="mk-plan__h">Etapy wdrożenia</h2>
        <p className="mk-muted">Szacunek w dniach pracy jednej osoby, bez testów e2e. Każdy etap kończy się dowodem w macierzy niżej.</p>
        <div className="mk-diff" role="table" aria-label="Etapy">
          <div className="mk-diff__row mk-diff__row--head mk-ph-row" role="row"><span role="columnheader">Etap</span><span role="columnheader">Co</span><span role="columnheader">Pinezki</span><span role="columnheader">Dni</span></div>
          {PHASES.map((p) => (
            <div key={p.id} className="mk-diff__row mk-ph-row" role="row">
              <strong role="cell">{p.id} {p.name}</strong><span role="cell">{p.what}</span><span role="cell" className="mk-muted">{p.pins}</span><span role="cell">{p.days}</span>
            </div>
          ))}
        </div>
        <p className="mk-muted mk-plan__total">Razem 47-61 dni. E0 można zacząć od razu, E1-E6 w dowolnej kolejności, E7 na końcu.</p>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-mx">
        <h2 id="mk-mx" className="mk-plan__h">Macierz dowodów e2e</h2>
        <p className="mk-muted">Kolor to stan z testów 21.12, a „Działa” tam, gdzie po wdrożeniu jest już dowód. Kliknij komórkę: wynik dziś i dowód po wdrożeniu.</p>
        <div className="mk-mx-wrap">
          <table className="mk-mx">
            <thead><tr><th scope="col">Funkcja</th><th scope="col">Etap</th>{PLATFORMS.map((p) => <th key={p} scope="col">{p}</th>)}</tr></thead>
            <tbody>
              {MATRIX.map((r) => (
                <tr key={r.f}>
                  <th scope="row">{r.f}</th>
                  <td className="mk-muted">{r.phase}</td>
                  {r.cells.map(([s, note], i) => {
                    const id = `${r.f}|${PLATFORMS[i]}`;
                    return (
                      <td key={id}>
                        <button type="button" className="mk-mx__cell" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} title={note || ST_LABEL[s]}>
                          <Chip s={afterFor(r.f, PLATFORMS[i]) ? 'ok' : s} />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {open && (() => {
          const [f, plat] = open.split('|'); const r = MATRIX.find((x) => x.f === f)!; const i = PLATFORMS.indexOf(plat as (typeof PLATFORMS)[number]); const [s, note] = r.cells[i];
          return (
            <div className="mk-mx__detail" role="region" aria-label="Szczegóły komórki">
              <p><b>{f}</b>, {plat}</p>
              <dl>
                <div><dt>Dziś</dt><dd><Chip s={s} /> {note || 'Brak szczegółów.'}</dd></div>
                {(() => {
                  const after = afterFor(f, plat);
                  return after ? (
                    <div><dt>Po wdrożeniu ({after.phase})</dt><dd><Chip s="ok" /> {after.text} {after.shot ? <a href={after.shot} target="_blank" rel="noreferrer">Zrzut</a> : null}</dd></div>
                  ) : (
                    <div><dt>Po wdrożeniu ({r.phase})</dt><dd>Czeka: zrzut z aplikacji, id testu e2e, odpowiedź API kanału.</dd></div>
                  );
                })()}
              </dl>
            </div>
          );
        })()}
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-env">
        <h2 id="mk-env" className="mk-plan__h">Testy e2e na platformach</h2>
        <div className="mk-diff" role="table" aria-label="Środowiska">
          <div className="mk-diff__row mk-diff__row--head mk-env-row" role="row"><span role="columnheader">Platforma</span><span role="columnheader">Środowisko i kto klika</span><span role="columnheader">Scenariusze</span></div>
          {ENVS.map(([p, e, n]) => <div key={p} className="mk-diff__row mk-env-row" role="row"><strong role="cell">{p}</strong><span role="cell">{e}</span><span role="cell">{n}</span></div>)}
        </div>
        <ol className="mk-list mk-plan__steps">
          <li>Każdy scenariusz to test Playwright w apps/e2e, uruchamiany na stosie z kodem etapu.</li>
          <li>Dowód zostaje zapisany przy komórce: zrzut ekranu OL, odpowiedź API kanału, wiersz w bazie.</li>
          <li>Komórka zmienia kolor dopiero z dowodem. Bez dowodu zostaje „czeka”.</li>
        </ol>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-sh">
        <h2 id="mk-sh" className="mk-plan__h">Dowody z 21.12</h2>
        <div className="mk-shots">
          {SHOTS.map((s) => <figure key={s.src}><a href={s.src} target="_blank" rel="noreferrer"><img src={s.src} alt={s.cap} /></a><figcaption>{s.cap}</figcaption></figure>)}
        </div>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="mk-px">
        <h2 id="mk-px" className="mk-plan__h">Pixel-perfect: aplikacja kontra makieta</h2>
        <ol className="mk-list mk-plan__steps">
          <li>Stos testowy dostaje te same dane co makieta (zwroty, produkty, kwoty).</li>
          <li>Ten sam skrypt robi zrzut makiety i aplikacji: 1440×900 i 390×844, motyw jasny i ciemny.</li>
          <li>Porównanie pikselowe (pixelmatch). Próg: do 1% różnicy w układzie. Każda różnica powyżej progu dostaje opis albo poprawkę.</li>
          <li>Przy każdym ekranie niżej pojawia się zrzut z aplikacji i wynik porównania.</li>
          <li>Przegląd ręczny: odstępy, typografia, fokus z klawiatury, telefon.</li>
        </ol>
        <div className="mk-px">
          {PIXEL.map(([st, label, route]) => (
            <figure key={st} className="mk-px__item">
              <figcaption><b>{label}</b><span className="mk-muted">{route}{(() => { const vs = EVIDENCE.variants.filter((v) => v.state === st); return vs.length > 0 ? `, różnica do ${pct(Math.max(...vs.map((v) => v.ratio)))} w ${vs.length} wariantach` : ''; })()}</span></figcaption>
              <div className="mk-px__pair">
                <a href={`?state=${st}#po-zmianie`} title="Otwórz stan makiety"><img src={(EVIDENCE.parity.find((x) => x.state === st)?.files as { mockup?: string } | undefined)?.mockup ?? `shots/mock-${st}.png`} alt={`Makieta: ${label}`} /></a>
                {(() => {
                  const p = EVIDENCE.parity.find((x) => x.state === st);
                  return p && 'live' in p.files ? (
                    <a href={(p.files as { diff?: string }).diff ?? '#'} target="_blank" rel="noreferrer" title={`Różnica ${pct(p.ratio)}, kliknij: obraz różnic`}>
                      <img src={(p.files as { live: string }).live} alt={`Aplikacja: ${label}, różnica ${pct(p.ratio)}`} />
                    </a>
                  ) : <div className="mk-px__slot">Zrzut z aplikacji po wdrożeniu</div>;
                })()}
              </div>
            </figure>
          ))}
        </div>
      </section>
    </div>
  );
}
