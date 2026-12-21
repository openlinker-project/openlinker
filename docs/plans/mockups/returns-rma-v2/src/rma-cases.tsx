// SCRATCH - untracked. Five situations the platform review found the flow had no place for:
// the channel settled it itself, a request to approve before the parcel, a return the channel cancelled,
// an Allegro claim with "does the item come back" first, and a PrestaShop return next to the shop's own stock.
import { useState, type ReactElement } from 'react';
import { Button, Textarea } from '@openlinker/ui';

import { Choice, NewPin, PageHead, Steps, Thumb, type Go } from './rma-shared';

export type CaseState = 'detail-channel-done' | 'detail-request' | 'detail-cancelled' | 'claim-allegro' | 'claim-allegro-decide' | 'detail-ps';

const back = (go: Go) => ({ label: 'Zwroty i reklamacje', onClick: () => go('list') });
const SHIRT = 'products/OL-ADIDAS-IA4845.jpg';
const MUG = 'products/OL-MUG-LIN-300.jpg';
const SOAP = 'products/OL-SOAP-NATURAL.jpg';

export function Cases({ state, go }: { state: CaseState; go: Go }): ReactElement {
  if (state === 'detail-channel-done') return <ChannelDone go={go} />;
  if (state === 'detail-request') return <Request go={go} />;
  if (state === 'detail-cancelled') return <Cancelled go={go} />;
  if (state === 'detail-ps') return <PsReturn go={go} />;
  return <AllegroClaim go={go} decide={state === 'claim-allegro-decide'} />;
}

/* ---------- 1. the channel refunded on its own ---------- */
function ChannelDone({ go }: { go: Go }): ReactElement {
  return (
    <div className="rv">
      <PageHead back={back(go)} title="Zwrot #A-4519-Z1" sub={<>Jan Mazur, zamówienie <a className="rv-link" href="#po-zmianie">#A-4519</a> z Allegro</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          <section className="rv-card rv-now" aria-labelledby="rv-cd-t">
            <header className="rv-now__head">
              <h2 id="rv-cd-t">Allegro zwróciło pieniądze <NewPin n={20} /></h2>
              <span className="rv-muted rv-small0">16.12</span>
            </header>
            <p className="rv-after-line rv-after-line--plain">129,00 zł z Allegro Ochrony Kupujących. Kwota obciąża saldo sprzedawcy.</p>
            <ul className="rv-lines">
              <li><Thumb src={SHIRT} size={44} /><span className="rv-lines__text"><b>Koszulka Adidas Essentials, szara, M</b><small>Paczka jeszcze nie dotarła</small></span><span className="rv-lines__amt">129,00 zł</span></li>
            </ul>
            <p className="rv-hint">Zostaje: przyjąć paczkę, gdy dotrze, i wystawić korektę faktury.</p>
            <footer className="rv-now__foot rv-now__foot--end">
              <Button tone="primary">Przejrzyj korektę faktury</Button>
            </footer>
          </section>
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszony', meta: '09.12, pobrany z Allegro', state: 'done' },
              { label: 'Zwrot pieniędzy', meta: '16.12, Allegro Ochrona Kupujących', state: 'done' },
              { label: 'Korekta faktury', meta: 'Teraz', state: 'now' },
              { label: 'Paczka', meta: 'Czeka na doręczenie', state: 'next' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ---------- 2. a request to approve before any parcel ---------- */
function Request({ go }: { go: Go }): ReactElement {
  return (
    <div className="rv">
      <PageHead back={back(go)} title="Zgłoszenie zwrotu #SH-2240" sub={<>Ola Nowak, zamówienie <a className="rv-link" href="#po-zmianie">#SH-2240</a> z Shopify</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          <section className="rv-card rv-now" aria-labelledby="rv-rq-t">
            <header className="rv-now__head">
              <h2 id="rv-rq-t">Zaakceptuj albo odrzuć zgłoszenie <NewPin n={21} /></h2>
              <span className="rv-muted rv-small0">Zgłoszone 15.12</span>
            </header>
            <p className="rv-after-line rv-after-line--plain">Paczka nie jest jeszcze wysłana. Po akceptacji Shopify wysyła kupującej e-mail z instrukcją zwrotu.</p>
            <ul className="rv-lines">
              <li><Thumb src={SHIRT} size={44} /><span className="rv-lines__text"><b>Koszulka Adidas Essentials, szara, M × 1</b><small>Powód: rozmiar nie pasuje</small></span><span className="rv-lines__amt">129,00 zł</span></li>
            </ul>
            <dl className="rv-facts rv-over-facts">
              <div><dt>Opłata za odesłanie</dt><dd>0,00 zł, ustalona przy zgłoszeniu</dd></div>
              <div><dt>Okno zwrotu</dt><dd>30 dni, kończy się 04.01</dd></div>
            </dl>
            <footer className="rv-now__foot rv-now__foot--end">
              <Button tone="ghost" onClick={() => go('detail-refuse')}>Odrzuć</Button>
              <Button tone="primary" onClick={() => go('list')}>Akceptuj</Button>
            </footer>
          </section>
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszony', meta: '15.12, ze strony sklepu', state: 'done' },
              { label: 'Akceptacja', meta: 'Teraz', state: 'now' },
              { label: 'Paczka', meta: 'Po akceptacji', state: 'next' },
              { label: 'Zwrot pieniędzy', meta: 'Po przyjęciu paczki', state: 'next' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ---------- 3. the channel cancelled the return ---------- */
function Cancelled({ go }: { go: Go }): ReactElement {
  return (
    <div className="rv">
      <PageHead back={back(go)} title="Zwrot #E-2318-Z1" sub={<>Marek Wilk, zamówienie <a className="rv-link" href="#po-zmianie">#E-2318</a> z Erli</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          <section className="rv-card rv-now rv-now--done" aria-labelledby="rv-cn-t">
            <h2 id="rv-cn-t">Erli anulowało zwrot <NewPin n={22} /></h2>
            <p>15.12. Kupujący nie nadał paczki w 14 dni od zgłoszenia. Pieniądze nie były zwracane, stan bez zmian.</p>
            <ul className="rv-lines">
              <li><Thumb src={MUG} size={44} /><span className="rv-lines__text"><b>Kubek emaliowany 300 ml, biały × 1</b><small>Zgłoszony 01.12, nie nadany</small></span><span className="rv-lines__amt">14,99 zł</span></li>
            </ul>
            <div className="rv-actions rv-over-acts">
              <Button tone="secondary" onClick={() => go('list')}>Wróć do listy</Button>
            </div>
          </section>
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszony', meta: '01.12, z Erli', state: 'done' },
              { label: 'Anulowany przez Erli', meta: '15.12, brak nadania', state: 'done' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ---------- 4. Allegro claim: does the item come back, then the decision ---------- */
const BACK_OPTS = [
  { value: 'smart', label: 'Tak, darmowa etykieta Allegro', hint: 'Kupujący ze Smart generuje ją sam' },
  { value: 'mine', label: 'Tak, nasza etykieta', hint: 'Dołączasz etykietę do wiadomości' },
  { value: 'custom', label: 'Tak, inny sposób', hint: 'Opisujesz w wiadomości' },
  { value: 'no', label: 'Nie musi wracać', hint: 'Decyzja bez paczki' },
] as const;
const CLAIM_DEC = [
  { value: 'repair', label: 'Naprawa' },
  { value: 'exchange', label: 'Wymiana' },
  { value: 'partial', label: 'Częściowy zwrot pieniędzy' },
  { value: 'refund', label: 'Zwrot pieniędzy' },
  { value: 'reject', label: 'Odrzucenie' },
] as const;

function AllegroClaim({ go, decide }: { go: Go; decide: boolean }): ReactElement {
  const [ret, setRet] = useState<(typeof BACK_OPTS)[number]['value'] | null>(decide ? 'smart' : null);
  const [dec, setDec] = useState<(typeof CLAIM_DEC)[number]['value'] | null>(null);
  return (
    <div className="rv">
      <PageHead back={back(go)} title={<>Reklamacja #A-4588-R1 <NewPin n={23} /></>} sub={<>Tomasz Nowicki, zamówienie <a className="rv-link" href="#po-zmianie">#A-4588</a> z Allegro, rękojmia</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          <section className="rv-card rv-now" aria-labelledby="rv-ac-t">
            <header className="rv-now__head">
              <h2 id="rv-ac-t">{decide ? 'Podejmij decyzję' : 'Czy towar ma wrócić?'}</h2>
              <span className="rv-due">do 30.12, za 9 dni</span>
            </header>
            <p className="rv-after-line">Termin decyzji podaje Allegro.</p>
            <p className="rv-claim"><b>Aparat Canon PowerShot SX740 HS</b><span>1 449,00 zł, kupiony 20.10</span></p>
            <blockquote className="rv-quote">„Obiektyw nie wysuwa się po włączeniu, na ekranie błąd E18.”<cite>Klient chce naprawy, 20.12</cite></blockquote>
            {!decide ? (
              <>
                <Choice name="ret" label="Czy towar ma wrócić" hideLegend options={BACK_OPTS} value={ret} onChange={setRet} cols={2} />
                <footer className="rv-now__foot rv-now__foot--end">
                  <Button tone="primary" disabled={!ret} onClick={() => go('claim-allegro-decide')}>Wyślij do kupującego</Button>
                </footer>
              </>
            ) : (
              <>
                <p className="rv-hint">Towar wraca: darmowa etykieta Allegro, wysłane 21.12. Paczka dotarła 23.12.</p>
                <Choice name="dec" label="Decyzja" options={CLAIM_DEC} value={dec} onChange={setDec} cols={2} />
                <label className="rv-field">
                  <span>Wiadomość do kupującego (wymagana)</span>
                  <Textarea rows={3} placeholder={dec === 'reject' ? 'Napisz, dlaczego nie uznajesz reklamacji' : 'Napisz, co kupujący dostanie i kiedy'} />
                </label>
                <footer className="rv-now__foot rv-now__foot--end">
                  <Button tone="primary" disabled={!dec} onClick={() => go('list')}>Wyślij decyzję</Button>
                </footer>
              </>
            )}
          </section>
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszona', meta: '20.12, pobrana z Allegro', state: 'done' },
              { label: 'Czy towar wraca', meta: decide ? '21.12, darmowa etykieta' : 'Teraz', state: decide ? 'done' : 'now' },
              { label: 'Paczka', meta: decide ? '23.12, przyjęta' : 'Po odpowiedzi', state: decide ? 'done' : 'next' },
              { label: 'Decyzja', meta: decide ? 'Teraz, do 30.12' : 'Do 30.12', state: decide ? 'now' : 'next' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ---------- 5. PrestaShop: return recorded in OL, shop also keeps stock ---------- */
function PsReturn({ go }: { go: Go }): ReactElement {
  return (
    <div className="rv">
      <PageHead back={back(go)} title={<>Zwrot #PS-1042-Z1 <NewPin n={17} /></>} sub={<>Karolina Sowa, zamówienie <a className="rv-link" href="#po-zmianie">#PS-1042</a> z PrestaShop, dodany w OL</>} />
      <div className="rv-page">
        <div className="rv-page__main">
          <section className="rv-card rv-now" aria-labelledby="rv-ps-t">
            <header className="rv-now__head">
              <h2 id="rv-ps-t">Rozlicz zwrot</h2>
              <span className="rv-due">do 29.12</span>
            </header>
            <p className="rv-flag">Stan prowadzi PrestaShop. OL dodał 2 szt. na stan 16.12. Przy zwrocie pieniędzy w PrestaShop odznacz „Przywróć na stan”, inaczej towar wejdzie na stan drugi raz. <NewPin n={24} /></p>
            <ul className="rv-lines">
              <li><Thumb src={SOAP} size={44} /><span className="rv-lines__text"><b>Mydło naturalne, klasyczne × 2</b><small>Na stan, 16.12</small></span><span className="rv-lines__amt">39,80 zł</span></li>
            </ul>
            <footer className="rv-now__foot">
              <span className="rv-total">Do zwrotu <b>39,80 zł</b></span>
              <div className="rv-actions"><Button tone="primary">Potwierdź zwrot pieniędzy</Button></div>
            </footer>
          </section>
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Dodany w OL', meta: '14.12, zgłoszenie e-mailem', state: 'done' },
              { label: 'Paczka przyjęta', meta: '16.12, 2 szt. na stan', state: 'done' },
              { label: 'Zwrot pieniędzy', meta: 'Teraz, w PrestaShop', state: 'now' },
              { label: 'Korekta faktury', meta: 'Po decyzji o towarze', state: 'next' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}
