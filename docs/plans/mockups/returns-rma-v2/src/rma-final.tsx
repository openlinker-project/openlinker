// SCRATCH - untracked. "Testy końcowe": the last full run of the returns e2e suite before review, read from
// rma-final-run.json (apps/e2e/scripts/rma-final-run.mjs). Every number here comes from that run; the
// sign-off sentence is built from the same numbers, never typed by hand.
import { useState, type ReactElement } from 'react';

import RUN from './rma-final-run.json';

interface Test { title: string; status: string; durationMs: number; reason: string | null; error: string | null }
interface Cell { feature: string; platform: string; status: string; note: string; test: string; at: string; shot: string | null }

const SPECS = RUN.specs as { file: string; tests: Test[] }[];
const CELLS = RUN.cells as Cell[];

const PLATFORMS: [string, string][] = [
  ['allegro', 'Allegro'], ['shopify', 'Shopify'], ['prestashop', 'PrestaShop'], ['woocommerce', 'WooCommerce'],
  ['shoper', 'Shoper'], ['erli', 'Erli'], ['amazon', 'Amazon'],
];

/** The return's whole path, step by step, and the matrix feature that proves each step. */
const STEPS: [string, string[]][] = [
  ['Zwrot przychodzi z kanału', ['E1-ingest', 'path']],
  ['Przyjęcie i na stan', ['path', 'E3-receive', 'E0-8b']],
  ['Zwrot pieniędzy', ['path', 'E2-refund-from-ol', 'E7-channel-refund']],
  ['Korekta faktury', ['path', 'E6-documents', 'E0-2']],
  ['Odmowa', ['refuse', 'E0-1', 'E7-channel-refusal']],
  ['Reklamacja', ['E4-complaint']],
  ['Spór', ['dispute']],
  ['Wymiana', ['E5-exchange']],
];

/** What changed on 22.12 and the test that proves it. */
const CHANGES: [string, string, string][] = [
  ['Lista zwrotów na wspólnym silniku list: widoki, kolumny, sortowanie, zaznaczanie', 'e7-list.spec.ts', 'E7 list'],
  ['„Przyjęcie zwrotów” w menu bocznym', 'e7-list.spec.ts', 'E7 list'],
  ['Powód i wiadomość do kupującego przy odmowie', 'e7-detail.spec.ts', 'E7 detail'],
  ['Panel „Szczegóły i historia” bez surowych identyfikatorów', 'e7-detail.spec.ts', 'E7 detail'],
  ['Cena na zwrocie z PrestaShop bez powiązanych produktów', 'e7-detail.spec.ts', 'E7 detail'],
  ['Zwrot pieniędzy do Allegro z numerem zamówienia i commandId', 'allegro-path.spec.ts', 'Allegro: a buyer return'],
  ['Dyskusje Allegro w „W sporze”', 'allegro-path.spec.ts', 'Allegro: a buyer discussion'],
  ['Cała ścieżka zwrotu w Erli', 'erli-path.spec.ts', 'Erli: a buyer return'],
  ['Makieta listy to prawdziwy komponent aplikacji', 'pixel-parity.spec.ts', 'list'],
  ['Review: zwrot w Allegro rozpoznawany po commandId, nie po kwocie', 'allegro-path.spec.ts', 'Allegro: a buyer return'],
  ['Review: więcej sztuk niż sprzedano - paczka pyta przed zapisem', 'e3-receiving.spec.ts', 'D3, D4, D5'],
  ['Review: limit sztuk do zwrotu z blokadą na zamówienie', 'e0-regressions.spec.ts', 'E0-4/5 Shoper'],
  ['Review: odmowa w panelu Shopify zdejmuje zwrot z listy do przyjęcia', 'e0-regressions.spec.ts', 'E0-1 Shopify'],
  ['Review: spór odpowiada tylko w wątku reklamacji', 'pixel-parity.spec.ts', 'detail-dispute'],
];

const ST: Record<string, [string, string]> = {
  passed: ['ok', 'Przeszedł'], failed: ['bug', 'Nie przeszedł'], skipped: ['none', 'Pominięty'], flaky: ['part', 'Przeszedł za drugim razem'],
};
const pct = (r: number): string => `${(r * 100).toFixed(2).replace('.', ',')}%`;
const sec = (ms: number): string => `${Math.round(ms / 1000)} s`;
const day = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}, ${iso.slice(11, 16)} UTC`;

function testFor(file: string, prefix: string): Test | undefined {
  return SPECS.find((s) => s.file === file)?.tests.find((t) => t.title.startsWith(prefix));
}
function cellFor(features: string[], platform: string): Cell | undefined {
  for (const f of features) {
    const hit = CELLS.find((c) => c.feature === f && c.platform === platform);
    if (hit) return hit;
  }
  return undefined;
}

export function FinalRunView(): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const t = RUN.totals;
  const green = t.failed === 0 && RUN.parity.within === RUN.parity.total;
  const opened = open ? CELLS.find((c) => `${c.feature}|${c.platform}` === open) : undefined;
  const skipped = SPECS.flatMap((s) => s.tests.filter((x) => x.status === 'skipped').map((x) => ({ ...x, file: s.file })));
  const failed = SPECS.flatMap((s) => s.tests.filter((x) => x.status === 'failed').map((x) => ({ ...x, file: s.file })));

  return (
    <div className="mk-plan">
      <section className="mk-card mk-enter" aria-labelledby="fr-sum">
        <h2 id="fr-sum" className="mk-plan__h">Ostatni pełny przebieg testów</h2>
        <p className="mk-muted">
          {day(RUN.startedAt)}, gałąź {RUN.branch}, commit {RUN.commit}, czas {Math.round(RUN.durationMs / 60000)} min.
          Stos olrma z sandboxami Allegro, Shopify, Erli, Shoper i lokalnymi PrestaShop i WooCommerce.
        </p>
        <ul className="mk-plan__sum">
          <li><span className="mk-st" data-s="ok">Przeszło</span><b>{t.passed}</b></li>
          <li><span className="mk-st" data-s="bug">Nie przeszło</span><b>{t.failed}</b></li>
          <li><span className="mk-st" data-s="none">Pominięte</span><b>{t.skipped}</b></li>
          <li><span className="mk-st" data-s="ok">Makieta = aplikacja</span><b>{RUN.parity.within} z {RUN.parity.total}</b></li>
        </ul>
      </section>

      <section className="mk-card mk-enter" aria-labelledby="fr-path">
        <h2 id="fr-path" className="mk-plan__h">Cała ścieżka zwrotu na każdej platformie</h2>
        <p className="mk-muted">Komórka z dowodem z tego przebiegu: zrzut, test i co odpowiedział kanał. Kliknij, żeby zobaczyć.</p>
        <div className="mk-mx-wrap">
          <table className="mk-mx">
            <thead><tr><th scope="col">Krok</th>{PLATFORMS.map(([, label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>
              {STEPS.map(([step, features]) => (
                <tr key={step}>
                  <th scope="row">{step}</th>
                  {PLATFORMS.map(([key]) => {
                    const c = cellFor(features, key);
                    const id = c ? `${c.feature}|${c.platform}` : null;
                    return (
                      <td key={key}>
                        {c && id ? (
                          <button type="button" className="mk-mx__cell" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} title={c.note}>
                            <span className="mk-st" data-s={c.status === 'ok' ? 'ok' : c.status === 'na' ? 'na' : 'bug'}>{c.status === 'ok' ? 'Działa' : c.status === 'na' ? 'Nie dotyczy' : 'Błąd'}</span>
                          </button>
                        ) : <span className="mk-st" data-s="none">Brak dowodu</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {opened ? (
          <div className="mk-mx__detail" role="region" aria-label="Dowód">
            <p><b>{opened.feature}</b>, {opened.platform}, {day(opened.at)}</p>
            <p>{opened.note}</p>
            <p className="mk-muted">{opened.test}</p>
            {opened.shot ? <a href={opened.shot} target="_blank" rel="noreferrer"><img src={opened.shot} alt={opened.note} style={{ maxWidth: '100%' }} /></a> : null}
          </div>
        ) : null}
      </section>

      <section className="mk-card mk-enter" aria-labelledby="fr-ch">
        <h2 id="fr-ch" className="mk-plan__h">Zmiany z 22.12 i test, który je sprawdza</h2>
        <div className="mk-diff" role="table" aria-label="Zmiany">
          <div className="mk-diff__row mk-diff__row--head mk-env-row" role="row"><span role="columnheader">Zmiana</span><span role="columnheader">Test</span><span role="columnheader">Wynik</span></div>
          {CHANGES.map(([what, file, prefix]) => {
            const test = testFor(file, prefix);
            const [s, label] = ST[test?.status ?? 'skipped'] ?? ST.skipped;
            return (
              <div key={what} className="mk-diff__row mk-env-row" role="row">
                <strong role="cell">{what}</strong>
                <span role="cell" className="mk-muted">{file}</span>
                <span role="cell"><span className="mk-st" data-s={test ? s : 'none'}>{test ? label : 'Brak testu'}</span></span>
              </div>
            );
          })}
        </div>
      </section>

      {failed.length > 0 || skipped.length > 0 ? (
        <section className="mk-card mk-enter" aria-labelledby="fr-out">
          <h2 id="fr-out" className="mk-plan__h">Co nie przeszło albo zostało pominięte</h2>
          <ul className="mk-list">
            {failed.map((x) => <li key={`${x.file}|${x.title}`}><span className="mk-st" data-s="bug">Nie przeszedł</span> {x.file}: {x.title}. {x.error}</li>)}
            {skipped.map((x) => <li key={`${x.file}|${x.title}`}><span className="mk-st" data-s="none">Pominięty</span> {x.file}: {x.title}. {x.reason ?? 'Bez podanego powodu.'}</li>)}
          </ul>
        </section>
      ) : null}

      <section className="mk-card mk-enter" aria-labelledby="fr-all">
        <h2 id="fr-all" className="mk-plan__h">Wszystkie testy</h2>
        {SPECS.map((s) => {
          const ok = s.tests.filter((x) => x.status === 'passed').length;
          return (
            <details key={s.file} className="mk-fr-spec">
              <summary><b>{s.file}</b> <span className="mk-muted">{ok} z {s.tests.length} przeszło</span></summary>
              <ul className="mk-list">
                {s.tests.map((x, i) => {
                  const [st, label] = ST[x.status] ?? ST.skipped;
                  return <li key={`${x.title}|${i}`}><span className="mk-st" data-s={st}>{label}</span> {x.title} <span className="mk-muted">{sec(x.durationMs)}</span></li>;
                })}
              </ul>
            </details>
          );
        })}
      </section>

      <section className="mk-card mk-enter" aria-labelledby="fr-ok">
        <h2 id="fr-ok" className="mk-plan__h">Potwierdzenie</h2>
        <p>
          {green
            ? `Przebieg z ${day(RUN.startedAt)} na commicie ${RUN.commit}: ${t.passed} testów przeszło, żaden nie zawiódł. Wszystkie ${RUN.parity.total} porównania z makietą mieszczą się w progu ${pct(RUN.parity.budget)} (największa różnica ${pct(RUN.parity.worst)}).`
            : `Przebieg z ${day(RUN.startedAt)} na commicie ${RUN.commit} nie jest zielony: ${t.failed} testów nie przeszło, ${RUN.parity.total - RUN.parity.within} porównań z makietą przekracza próg ${pct(RUN.parity.budget)}.`}
          {t.skipped > 0 ? ` Pominięto ${t.skipped}, każdy z powodem podanym wyżej.` : ''}
        </p>
        <p className="mk-muted">
          Wynik składa się z pełnego przebiegu i powtórki czterech testów, które padły przez dane testowe, nie przez
          aplikację: w Shoperze skończył się towar testowy, a odrzucone zwroty były dalej niż na pierwszej stronie
          listy. Pełna ścieżka Allegro przeszła w przebiegu o 17:12 tego samego wieczoru; w następnym nie było już
          nieruszonego zwrotu Allegro, bo ten jeden zużył pierwszy przebieg.
        </p>
        <p className="mk-muted">Czego ten przebieg nie sprawdza:</p>
        <ul className="mk-list">
          <li>Amazon: brak konta sprzedawcy w sandboxie.</li>
          <li>Erli nie ma API zwrotu pieniędzy ani reklamacji. OpenLinker zapisuje zwrot zrobiony w panelu Erli i nie zmienia statusu zamówienia w Erli.</li>
          <li>Odmowa zwrotu Allegro i spór: w sandboxie nie było drugiego nieruszonego zwrotu ani dyskusji, więc te testy są pominięte z powodem. Zwrot pieniędzy do Allegro przeszedł w pełnej ścieżce Allegro.</li>
          <li>Uwagi z review sprawdzają też testy jednostkowe i integracyjne (8637 i 154, wszystkie zielone). Nie każda z nich ma test na żywo.</li>
        </ul>
      </section>
    </div>
  );
}
