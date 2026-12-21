// SCRATCH - untracked. Surplus path: the parcel held more units than the buyer declared. What happens after the
// warehouse picks Dopisz / Odeślij / Do wyjaśnienia, from closing the parcel to the money and the label.
import { useState, type ReactElement } from 'react';
import { Button, Select, Textarea } from '@openlinker/ui';

import { MUG } from './rma-data';
import { Choice, NewPin, PageHead, Steps, Thumb, type Go } from './rma-shared';
import { ParcelSummary, SUMMARY } from './rma-summary';

export type OverChoice = 'add' | 'back' | 'hold';
export type OverDoneState = `receive-over-done-${OverChoice}`;
export type OverDetailState = 'detail-over-hold' | 'detail-over-add' | 'detail-over-back' | 'detail-over-sent';

const PRICE = '14,99 zł';
const back = (go: Go) => ({ label: 'Zwroty i reklamacje', onClick: () => go('list') });


/* ---------- receiving: summary after the last unit ---------- */
export function OverDone({ choice, go }: { choice: OverChoice; go: Go }): ReactElement {
  return <ParcelSummary s={SUMMARY[choice]} go={go} closeTo={`receive-closed-${choice}`} backTo="receive-over" />;
}

/* ---------- return page ---------- */
export function OverDetail({ state, go }: { state: OverDetailState; go: Go }): ReactElement {
  const add = state === 'detail-over-add';
  const shipping = state === 'detail-over-back' || state === 'detail-over-sent';
  return (
    <div className="rv">
      <PageHead back={back(go)} title={<>Zwrot #E-2291-Z1 <NewPin n={17} /></>} sub={<>Kamil Wrona, zamówienie <a className="rv-link" href="#po-zmianie">#E-2291</a> z Erli</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          {state === 'detail-over-hold' && <HoldCard go={go} />}
          {state === 'detail-over-back' && <BackCard go={go} />}
          {state === 'detail-over-sent' && <SentCard />}
          <Refund add={add} quiet={state === 'detail-over-hold'} />
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszony', meta: '11.12, 2 szt., pobrany z Erli', state: 'done' },
              { label: 'Paczka przyjęta', meta: '16.12, 3 szt., 1 ponad zgłoszenie', state: 'done' },
              add
                ? { label: 'Nadwyżka dopisana', meta: '16.12, 1 szt. na stan', state: 'done' }
                : shipping
                  ? { label: 'Nadwyżka odesłana', meta: state === 'detail-over-sent' ? '16.12, etykieta InPost' : 'Teraz: etykieta', state: state === 'detail-over-sent' ? 'done' : 'now' }
                  : { label: 'Decyzja o nadwyżce', meta: 'Teraz, 1 szt. poza stanem', state: 'now' },
              { label: 'Zwrot pieniędzy', meta: add ? 'Teraz, 44,97 zł' : '29,98 zł', state: add ? 'now' : 'next' },
              { label: 'Korekta faktury', meta: 'Po zwrocie pieniędzy', state: 'next' },
            ]} />
          </section>
          <section className="rv-card rv-side">
            <h2>Zamówienie <a className="rv-link" href="#po-zmianie">#E-2291</a></h2>
            <dl className="rv-facts">
              <div><dt>Kubek emaliowany</dt><dd>10 szt. × {PRICE}</dd></div>
              <div><dt>Zgłoszono do zwrotu</dt><dd>2 szt.</dd></div>
              <div><dt>W paczce</dt><dd>3 szt.</dd></div>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}

const PICK = [
  { value: 'add', label: 'Dopisz do zwrotu', hint: `+${PRICE} do zwrotu, sztuka na stan` },
  { value: 'back', label: 'Odeślij klientowi', hint: 'Etykieta na adres z zamówienia, sztuka poza stanem' },
] as const;

function HoldCard({ go }: { go: Go }): ReactElement {
  const [pick, setPick] = useState<'add' | 'back' | null>(null);
  return (
    <section className="rv-card rv-now" aria-labelledby="rv-over-title">
      <header className="rv-now__head">
        <h2 id="rv-over-title">Nadwyżka: 1 szt. <NewPin n={1} /></h2>
        <span className="rv-muted rv-small0">Poza stanem, od 16.12</span>
      </header>
      <ul className="rv-lines">
        <li>
          <Thumb src={MUG.img} size={44} />
          <span className="rv-lines__text"><b>{MUG.name}</b><small>Zgłoszono 2, w paczce 3. Stan: nowy, z metką.</small></span>
          <span className="rv-lines__amt">{PRICE}</span>
        </li>
      </ul>
      <Choice name="over" label="Co z nadwyżką" hideLegend options={PICK} value={pick} onChange={setPick} />
      <label className="rv-field">
        <span>Wiadomość do kupującego w Erli <NewPin n={9} /></span>
        <Textarea rows={3} defaultValue="Dzień dobry, w paczce zwrotnej do zamówienia #E-2291 były 3 kubki, a zgłoszone 2. Zwrócić pieniądze za 3 sztuki czy odesłać trzeci kubek?" />
      </label>
      <footer className="rv-now__foot">
        <Button tone="ghost">Wyślij wiadomość</Button>
        <div className="rv-actions">
          <Button tone="primary" disabled={!pick} onClick={() => go(pick === 'add' ? 'detail-over-add' : 'detail-over-back')}>
            {pick === 'back' ? 'Przejdź do etykiety' : pick === 'add' ? `Dopisz i zwróć 44,97 zł` : 'Wybierz, co z nadwyżką'}
          </Button>
        </div>
      </footer>
    </section>
  );
}

function BackCard({ go }: { go: Go }): ReactElement {
  return (
    <section className="rv-card rv-now" aria-labelledby="rv-back-title">
      <header className="rv-now__head">
        <h2 id="rv-back-title">Odeślij nadwyżkę <NewPin n={13} /></h2>
        <span className="rv-muted rv-small0">Od 16.12</span>
      </header>
      <ul className="rv-lines">
        <li>
          <Thumb src={MUG.img} size={44} />
          <span className="rv-lines__text"><b>{MUG.name}</b><small>1 szt., poza stanem</small></span>
          <span className="rv-lines__amt">1 szt.</span>
        </li>
      </ul>
      <dl className="rv-facts rv-over-facts">
        <div><dt>Adres</dt><dd>Kamil Wrona, ul. Długa 12/4, 31-147 Kraków</dd></div>
        <div><dt>Telefon</dt><dd>+48 601 482 937</dd></div>
      </dl>
      <label className="rv-field">
        <span>Przesyłka</span>
        <Select defaultValue="inpost" aria-label="Przewoźnik">
          <option value="inpost">InPost Paczkomat KRA12M, gabaryt A, 13,99 zł</option>
          <option value="dpd">DPD kurier, 17,50 zł</option>
        </Select>
      </label>
      <footer className="rv-now__foot">
        <span className="rv-total">Koszt wysyłki <b>13,99 zł</b></span>
        <div className="rv-actions">
          <Button tone="ghost" onClick={() => go('detail-over-hold')}>Zmień decyzję</Button>
          <Button tone="primary" onClick={() => go('detail-over-sent')}>Utwórz etykietę</Button>
        </div>
      </footer>
    </section>
  );
}

function SentCard(): ReactElement {
  return (
    <section className="rv-card rv-now rv-now--done">
      <h2>Etykieta gotowa</h2>
      <p>InPost <span className="rv-mono">6325 0012 8812 9930</span>, Paczkomat KRA12M, 16.12.</p>
      <div className="rv-actions rv-over-acts">
        <Button tone="secondary">Pobierz etykietę (PDF)</Button>
      </div>
    </section>
  );
}

function Refund({ add, quiet }: { add: boolean; quiet: boolean }): ReactElement {
  const total = add ? '44,97 zł' : '29,98 zł';
  return (
    <section className={`rv-card ${quiet ? 'rv-sec' : 'rv-now'}`} aria-labelledby="rv-refund-title">
      <header className="rv-now__head">
        <h2 id="rv-refund-title">Rozlicz zwrot</h2>
        <span className="rv-due">do 28.12</span>
      </header>
      <ul className="rv-lines">
        <li>
          <Thumb src={MUG.img} size={44} />
          <span className="rv-lines__text">
            <b>{MUG.name} × {add ? 3 : 2}</b>
            <small>{add ? 'Zgłoszono 2, dopisano 1 z paczki' : 'Ze zgłoszenia'}</small>
          </span>
          <span className="rv-lines__amt">{total}</span>
        </li>
      </ul>
      {quiet && <p className="rv-hint">Nadwyżka nie wchodzi do tej kwoty. Po dopisaniu kwota wzrośnie o {PRICE}.</p>}
      <footer className="rv-now__foot">
        <span className="rv-total">Do zwrotu <b>{total}</b></span>
        <div className="rv-actions"><Button tone={quiet ? 'secondary' : 'primary'}>Zwróć {total}</Button></div>
      </footer>
    </section>
  );
}
