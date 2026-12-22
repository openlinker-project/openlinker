// SCRATCH - untracked. A return page, a complaint decision and a new return: one card says what to do now.
import { useState, type ReactElement } from 'react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Input, SegmentedControl, Switch, Textarea,
} from '@openlinker/ui';

import { DECISIONS, REFUSE_REASONS, RESOLUTIONS, RETURN } from './rma-data';
import { Choice, NewPin, PageHead, Photos, Steps, Thumb, type Go } from './rma-shared';

type DetailState = 'detail-refund' | 'detail-refuse' | 'detail-resolve' | 'detail-company' | 'detail-exchange' | 'detail-exchange-other' | 'detail-done';

interface SwapItem { id: string; name: string; price: number; stock: number; qty: number }
const CATALOG: Omit<SwapItem, 'qty'>[] = [
  { id: 'L', name: 'Koszulka Adidas Essentials, szara, L', price: 129, stock: 14 },
  { id: 'XL', name: 'Koszulka Adidas Essentials, szara, XL', price: 129, stock: 3 },
  { id: 'sock-43', name: 'Skarpetki Adidas Cushioned, 43-46', price: 29.99, stock: 40 },
  { id: 'sock-39', name: 'Skarpetki Adidas Cushioned, 39-42', price: 29.99, stock: 12 },
  { id: 'cap', name: 'Czapka Adidas Daily, czarna', price: 79, stock: 6 },
];
const SHIRT_PRICE = 129;
const zl = (n: number): string => `${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} zł`;
const soapNum = (s: string): number => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;

const back = (go: Go) => ({ label: 'Zwroty i reklamacje', onClick: () => go('list') });

const MESSAGES = [
  { who: 'Anna Kowalska', when: '12.12, 18:40', text: 'Czy paczka już dotarła?', mine: false },
  { who: 'Ty', when: '13.12, 09:12', text: 'Jeszcze nie. Status przesyłki: w drodze.', mine: true },
];

export function ReturnDetail({ state, go }: { state: DetailState; go: Go }): ReactElement {
  const done = state === 'detail-done';
  const [mode, setMode] = useState<'money' | 'swap' | 'voucher'>(state.startsWith('detail-exchange') ? 'swap' : 'money');
  const [items, setItems] = useState<SwapItem[]>(state === 'detail-exchange-other' ? [{ ...CATALOG[2], qty: 2 }] : [{ ...CATALOG[0], qty: 1 }]);
  const [shipping, setShipping] = useState(true);
  const [commission, setCommission] = useState(true);
  const [soap, setSoap] = useState('39,33');
  const swap = mode === 'swap';
  const swapValue = items.reduce((n, i) => n + i.price * i.qty, 0);
  const diff = SHIRT_PRICE - swapValue;
  const shirtPart = swap ? Math.max(0, diff) : SHIRT_PRICE;
  const total = zl(shirtPart + soapNum(soap) + (shipping ? 9.99 : 0));
  const pricier = swap && diff < 0;
  return (
    <div className="rv">
      <PageHead
        back={back(go)}
        title={`Zwrot #${RETURN.id}`}
        sub={<>{RETURN.buyer}, zamówienie <a className="rv-link" href="#po-zmianie">#{RETURN.order}</a> z Allegro</>}
      />
      <div className="rv-page">
      <div className="rv-page__main">
      {done ? (
        <section className="rv-card rv-now rv-now--done">
          <h2>Zwrot zamknięty</h2>
          <p>Zwrócono 178,32 zł w Allegro, 16.12. Korekta <a className="rv-link" href="#po-zmianie">FV/412/12/2026/K</a> wysłana e-mailem 16.12. Wniosek o zwrot prowizji 14,27 zł złożony 16.12.</p>
        </section>
      ) : (
        <section className="rv-card rv-now" aria-labelledby="rv-now-title">
          <header className="rv-now__head">
            <h2 id="rv-now-title">Rozlicz zwrot</h2>
            <span className="rv-due rv-due--urgent">do 17.12, za 2 dni</span>
          </header>
          <p className="rv-after-line">Po 17.12 Allegro zwraca pieniądze automatycznie. <NewPin n={10} /></p>
          {state === 'detail-company' && (
            <p className="rv-flag">Faktura na firmę: Meblex sp. z o.o., NIP 525-224-84-81. Firmie nie przysługuje zwrot bez podania przyczyny.</p>
          )}
          <div className="rv-settle">
            <NewPin n={7} />
            <SegmentedControl aria-label="Sposób rozliczenia" value={mode} onChange={setMode} options={[
              { value: 'money', label: 'Zwrot pieniędzy' },
              { value: 'swap', label: 'Wymiana' },
              { value: 'voucher', label: 'Bon', disabled: true },
            ]} />
            <span className="rv-muted rv-small0">Bon: niedostępny w Allegro</span>
          </div>
          <ul className="rv-lines">
            <li>
              <Thumb src={RETURN.lines[0].img} size={44} />
              <span className="rv-lines__text">
                <b>{RETURN.lines[0].name}</b>
                <small>{RETURN.lines[0].state}</small>
                {swap && <SwapTo items={items} setItems={setItems} />}
              </span>
              <span className="rv-lines__amt">{zl(shirtPart)}{swap ? <small className="rv-lines__sub">różnica do zwrotu</small> : null}</span>
            </li>
            <li>
              <Thumb src={RETURN.lines[1].img} size={44} />
              <span className="rv-lines__text"><b>{RETURN.lines[1].name}</b><small>{RETURN.lines[1].state}</small></span>
              <label className="rv-money"><span className="sr-only">Kwota za mydła</span><Input value={soap} onChange={(e) => setSoap(e.target.value)} inputMode="decimal" /><span>zł</span></label>
            </li>
            <li className="rv-lines__ship">
              <Switch checked={shipping} onCheckedChange={setShipping} label="Koszt dostawy" />
              <span className="rv-lines__amt">{shipping ? RETURN.shipping : '0,00 zł'}</span>
            </li>
            <li className="rv-lines__ship">
              <Switch checked={commission} onCheckedChange={setCommission} label="Wniosek o zwrot prowizji Allegro" />
              <span className="rv-lines__amt rv-muted">{commission ? '14,27 zł' : '0,00 zł'} <NewPin n={11} /></span>
            </li>
          </ul>
          <p className="rv-hint">Zestaw mydeł: 59,00 zł za 3 sztuki, wróciły 2.{swap && !pricier ? ` Wymiana tworzy zamówienie na ${items.map((i) => `${i.name} × ${i.qty}`).join(', ')}, opłacone kwotą ${zl(swapValue)} z koszulki.` : ''}</p>
          {pricier && <p className="rv-flag">Wymiana droższa od koszulki o {zl(-diff)}. Zmniejsz wymianę albo ustal dopłatę z kupującą.</p>}
          <footer className="rv-now__foot">
            <span className="rv-total">Do zwrotu <b>{total}</b></span>
            <div className="rv-actions">
              <Button tone="ghost" onClick={() => go('detail-resolve')}>Inne rozwiązanie</Button>
              <Button tone="ghost" onClick={() => go('detail-refuse')}>Odmów</Button>
              <Button tone="primary" disabled={pricier || (swap && items.length === 0)} onClick={() => go('detail-done')}>{swap ? `Utwórz wymianę i zwróć ${total}` : 'Zwróć w Allegro'}</Button>
              <NewPin n={6} />
            </div>
          </footer>
        </section>
      )}

      <section className="rv-card rv-sec">
        <h2>Powód</h2>
        <p className="rv-reason"><span className="rv-kind">Rozmiar nie pasuje</span><span className="rv-muted">Bez podania przyczyny, 10.12</span></p>
        <blockquote className="rv-quote">„{RETURN.quote}”</blockquote>
      </section>
      <section className="rv-card rv-sec">
        <h2>Zdjęcia z przyjęcia</h2>
        <Photos items={RETURN.photos} />
        <p className="rv-muted rv-small">Marek, 15.12: „Paczka przyszła lekko rozerwana, mydła w środku całe.”</p>
      </section>
      </div>

      <aside className="rv-page__aside">
        <section className="rv-card rv-side">
          <h2>Przebieg</h2>
          <Steps items={[
            { label: 'Zgłoszony', meta: '10.12, pobrany z Allegro', state: 'done' },
            { label: 'Paczka przyjęta', meta: '15.12, koszulka i 2 mydła na stan, różanego brak', state: 'done' },
            { label: 'Zwrot pieniędzy', meta: done ? '16.12, 178,32 zł' : 'Teraz', state: done ? 'done' : 'now' },
            { label: 'Zwrot prowizji', meta: done ? 'Wniosek 16.12' : 'Razem ze zwrotem pieniędzy', state: done ? 'done' : 'next' },
            { label: 'Korekta faktury', meta: done ? '16.12, wysłana e-mailem' : 'Po zwrocie pieniędzy', state: done ? 'done' : 'next' },
          ]} />
        </section>
        <Thread messages={MESSAGES} channel="Allegro" />
        <section className="rv-card rv-side">
          <h2>Zamówienie <a className="rv-link" href="#po-zmianie">#A-4471</a></h2>
          <dl className="rv-facts">
            <div><dt>Wartość</dt><dd>217,98 zł, opłacone</dd></div>
            <div><dt>Produkty</dt><dd>3</dd></div>
            <div><dt>Przesyłka zwrotna</dt><dd><span className="rv-mono">InPost 6325 0012 8812 4471</span></dd></div>
          </dl>
        </section>
      </aside>
      </div>
      <RefuseDialog open={state === 'detail-refuse'} onClose={() => go('detail-refund')} />
      <ResolveDialog open={state === 'detail-resolve'} onClose={() => go('detail-refund')} />
    </div>
  );
}

function Thread({ messages, channel }: { messages: { who: string; when: string; text: string; mine: boolean }[]; channel: string }): ReactElement {
  return (
    <section className="rv-card rv-side">
      <h2>Wiadomości <span className="rv-muted rv-h2-note">{channel}</span> <NewPin n={9} /></h2>
      <ol className="rv-thread">
        {messages.map((m) => (
          <li key={m.when} data-mine={m.mine || undefined}>
            <small>{m.who}, {m.when}</small>
            <p>{m.text}</p>
          </li>
        ))}
      </ol>
      <Textarea rows={2} aria-label="Odpowiedź" placeholder="Odpowiedź" />
      <div className="rv-thread__foot">
        <button type="button" className="rv-link rv-link--quiet">Dołącz zdjęcia</button>
        <Button tone="secondary">Wyślij</Button>
      </div>
    </section>
  );
}

function Attachments(): ReactElement {
  const [on, setOn] = useState<Record<string, boolean>>({ [RETURN.photos[0].src]: true, [RETURN.photos[1].src]: true });
  return (
    <fieldset className="rv-choice">
      <legend>Załączniki</legend>
      <ul className="rv-attach">
        {RETURN.photos.map((p) => (
          <li key={p.src}>
            <label data-on={on[p.src] || undefined}>
              <input type="checkbox" checked={!!on[p.src]} onChange={(e) => setOn({ ...on, [p.src]: e.target.checked })} aria-label={p.alt} />
              <img src={p.src} alt="" />
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function RefuseDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const [reason, setReason] = useState<string>(REFUSE_REASONS[0]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="rv-dialog" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>Odmów zwrotu pieniędzy <NewPin n={19} /></DialogTitle>
        <DialogDescription>Zwrot #A-4471-Z1, Allegro, 178,32 zł</DialogDescription>
        <Choice name="refuse" label="Powód" options={REFUSE_REASONS.map((r) => ({ value: r, label: r }))} value={reason} onChange={setReason} cols={1} />
        <label className="rv-field">
          <span>Uzasadnienie</span>
          <Textarea rows={3} defaultValue="Koszulka ma ślady noszenia na kołnierzu. Zdjęcia w załączniku." />
        </label>
        <Attachments />
        <DialogFooter>
          <Button tone="ghost" onClick={onClose}>Anuluj</Button>
          <Button tone="danger" onClick={onClose}>Odmów zwrotu</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResolveDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const [how, setHow] = useState<(typeof RESOLUTIONS)[number]['value']>('new');
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="rv-dialog" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>Inne rozwiązanie</DialogTitle>
        <DialogDescription>Zwrot #A-4471-Z1, Allegro. Pieniądze nie zostaną zwrócone.</DialogDescription>
        <Choice name="resolve" label="Co zrobiłeś" options={RESOLUTIONS} value={how} onChange={setHow} cols={1} />
        {how !== 'fixed' && (
          <label className="rv-field">
            <span>Numer przesyłki</span>
            <Input placeholder="Np. 6325 0012 8812 5590" />
          </label>
        )}
        <label className="rv-field">
          <span>Wiadomość do kupującej</span>
          <Textarea rows={3} defaultValue="Wysłaliśmy koszulkę w rozmiarze L." />
        </label>
        <DialogFooter>
          <Button tone="ghost" onClick={onClose}>Anuluj</Button>
          <Button tone="primary" onClick={onClose}>Zapisz</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- a return the buyer escalated ---------- */
export function DisputeDetail({ go }: { go: Go }): ReactElement {
  return (
    <div className="rv">
      <PageHead back={back(go)} title="Zwrot #A-4502-Z1" sub={<>Marta Lis, zamówienie <a className="rv-link" href="#po-zmianie">#A-4502</a> z Allegro</>} />
      <div className="rv-page">
        <section className="rv-card rv-now rv-page__main" aria-labelledby="rv-disp-title">
          <header className="rv-now__head">
            <h2 id="rv-disp-title">Odpowiedz w dyskusji <NewPin n={9} /></h2>
            <span className="rv-due rv-due--urgent">do 22.12, za 1 dzień</span>
          </header>
          <p className="rv-after-line">Po 22.12 decyzję podejmuje Allegro.</p>
          <ol className="rv-thread rv-thread--wide">
            <li><small>Marta Lis, 18.12, 10:05</small><p>Odmówiliście zwrotu, a plecak był nieużywany. Proszę o zwrot 249,00 zł.</p></li>
            <li data-mine><small>Ty, 18.12, 14:30</small><p>Plecak ma przetarcie na dnie, zdjęcia w załączniku.</p></li>
            <li><small>Marta Lis, 20.12, 08:47</small><p>Przetarcie było już przy odbiorze. Zgłaszam to do Allegro.</p></li>
          </ol>
          <label className="rv-field">
            <span>Odpowiedź</span>
            <Textarea rows={3} placeholder="Odpowiedź" />
          </label>
          <footer className="rv-now__foot">
            <button type="button" className="rv-link rv-link--quiet">Dołącz zdjęcia (3 z przyjęcia)</button>
            <div className="rv-actions">
              <Button tone="ghost">Zaproponuj część kwoty</Button>
              <Button tone="primary">Wyślij odpowiedź</Button>
            </div>
          </footer>
        </section>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Przebieg</h2>
            <Steps items={[
              { label: 'Zgłoszony', meta: '12.12, pobrany z Allegro', state: 'done' },
              { label: 'Paczka przyjęta', meta: '16.12, do decyzji, przetarcie na dnie', state: 'done' },
              { label: 'Odmowa zwrotu', meta: '17.12, towar używany', state: 'done' },
              { label: 'Dyskusja', meta: 'Teraz', state: 'now' },
            ]} />
          </section>
        </aside>
      </div>
    </div>
  );
}

/* ---------- complaint ---------- */
export function Complaint({ go }: { go: Go }): ReactElement {
  const [d, setD] = useState<(typeof DECISIONS)[number]['value']>('swap');
  const dec = DECISIONS.find((x) => x.value === d)!;
  return (
    <div className="rv">
      <PageHead
        back={back(go)}
        title={<>Reklamacja #S-1088-R1 <NewPin n={8} /></>}
        sub={<>Piotr Zieliński, zamówienie <a className="rv-link" href="#po-zmianie">#1088</a> z Shopera</>}
      />
      <div className="rv-page">
      <section className="rv-card rv-now rv-page__main" aria-labelledby="rv-cmp-title">
        <header className="rv-now__head">
          <h2 id="rv-cmp-title">Podejmij decyzję</h2>
          <span className="rv-due">do 19.12, za 3 dni</span>
        </header>
        <p className="rv-after-line">Brak odpowiedzi do 19.12 oznacza uznanie reklamacji.</p>
        <p className="rv-claim"><b>Kurtka zimowa Helly Hansen, L</b><span>459,00 zł, kupiona 28.11</span></p>
        <blockquote className="rv-quote">„Zamek pękł po tygodniu noszenia, nie da się zapiąć kurtki.”<cite>Klient chce nowej kurtki, 05.12</cite></blockquote>
        <Choice name="decision" label="Decyzja" options={DECISIONS.map((x) => ({ value: x.value, label: x.label }))} value={d} onChange={setD} cols={2} />
        <p className="rv-hint" key={d}>{dec.hint}{d === 'cut' || d === 'money' ? ' Przysługuje m.in., gdy sprzedawca odmówił naprawy i wymiany, nie wykonał ich albo wada jest istotna.' : ''}</p>
        <label className="rv-field">
          <span>Wiadomość do klienta</span>
          <Textarea key={d} rows={3} defaultValue={dec.msg} placeholder={d === 'no' ? 'Napisz, dlaczego nie uznajesz reklamacji' : 'Napisz, co klient dostanie i kiedy'} />
        </label>
        <footer className="rv-now__foot rv-now__foot--end">
          <Button tone="ghost">Dopytaj klienta</Button>
          <Button tone="primary" onClick={() => go('list')}>Wyślij decyzję</Button>
        </footer>
      </section>
      <aside className="rv-page__aside">
        <section className="rv-card rv-side">
          <h2>Zgłoszenie</h2>
          <dl className="rv-facts">
            <div><dt>Wpłynęło</dt><dd>05.12, e-mailem</dd></div>
            <div><dt>Klient chce</dt><dd>Nowej kurtki</dd></div>
            <div><dt>Zamówienie</dt><dd><a className="rv-link" href="#po-zmianie">#1088</a>, 459,00 zł, opłacone</dd></div>
            <div><dt>Wysłane</dt><dd>29.11, InPost</dd></div>
          </dl>
        </section>
      </aside>
      </div>
    </div>
  );
}

/* ---------- new return, started from the list ---------- */
export function CreateDialog({ go }: { go: Go }): ReactElement {
  const [kind, setKind] = useState<'return' | 'complaint'>('return');
  const [how, setHow] = useState<'inpost' | 'self' | 'none'>('inpost');
  const [pick, setPick] = useState<Record<string, boolean>>({ jacket: true });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) go('list'); }}>
      <DialogContent className="rv-dialog" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>{kind === 'return' ? 'Nowy zwrot' : 'Nowa reklamacja'}</DialogTitle>
        <DialogDescription>Zamówienie <span className="rv-mono">#1088</span>, Piotr Zieliński, Shoper <button type="button" className="rv-link rv-link--quiet">Zmień</button></DialogDescription>
        <div className="rv-field">
          <span>Rodzaj</span>
          <NewPin n={8} />
          <SegmentedControl aria-label="Rodzaj" options={[{ value: 'return', label: 'Zwrot' }, { value: 'complaint', label: 'Reklamacja' }]} value={kind} onChange={setKind} />
        </div>
        <fieldset className="rv-choice">
          <legend>Co wraca</legend>
          <ul className="rv-pick">
            {[{ id: 'jacket', name: 'Kurtka zimowa Helly Hansen, L', amt: '459,00 zł' }, { id: 'cap', name: 'Czapka Helly Hansen', amt: '54,99 zł' }].map((p) => (
              <li key={p.id}>
                <label>
                  <input type="checkbox" checked={!!pick[p.id]} onChange={(e) => setPick({ ...pick, [p.id]: e.target.checked })} />
                  <span>{p.name}</span>
                  <span className="rv-lines__amt">{p.amt}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <NewPin n={13} />
        <Choice name="how" label="Jak towar do nas wróci" value={how} onChange={setHow} cols={1} options={[
          { value: 'inpost', label: 'Kod InPost dla klienta', hint: 'Bez drukowania, na koszt sklepu.' },
          { value: 'self', label: 'Klient wyśle sam' },
          { value: 'none', label: 'Nie musi odsyłać' },
        ]} />
        {how === 'inpost' && <div className="rv-field"><Input aria-label="Paczkomat sklepu, np. WAW01M" placeholder="Paczkomat sklepu, np. WAW01M" defaultValue="WAW01M" /></div>}
        {kind === 'complaint' && <p className="rv-hint">Termin odpowiedzi: 14 dni.</p>}
        <DialogFooter>
          <Button tone="ghost" onClick={() => go('list')}>Anuluj</Button>
          <Button tone="primary" onClick={() => go('list')}>Utwórz {kind === 'return' ? 'zwrot' : 'reklamację'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- exchange: any product from the catalogue, any quantity ---------- */
function SwapTo({ items, setItems }: { items: SwapItem[]; setItems: (v: SwapItem[]) => void }): ReactElement {
  const [q, setQ] = useState('');
  const hits = q.trim().length < 2 ? [] : CATALOG.filter((c) => !items.some((i) => i.id === c.id) && c.name.toLocaleLowerCase('pl').includes(q.toLocaleLowerCase('pl')));
  const setQty = (id: string, n: number): void => setItems(items.map((i) => (i.id === id ? { ...i, qty: Math.max(1, Math.min(i.stock, n)) } : i)));
  return (
    <div className="rv-swap">
      <span className="rv-swap__label">Wymiana na</span>
      {items.length > 0 && (
        <ul className="rv-swap__list">
          {items.map((i) => (
            <li key={i.id}>
              <span className="rv-swap__name"><b>{i.name}</b><small>{zl(i.price)}, {i.stock} szt. na stanie</small></span>
              <span className="rv-stepper">
                <button type="button" aria-label="Mniej" disabled={i.qty <= 1} onClick={() => setQty(i.id, i.qty - 1)}>−</button>
                <input type="number" inputMode="numeric" min={1} aria-label={`Ilość: ${i.name}`} value={i.qty} onChange={(e) => setQty(i.id, Number(e.target.value) || 1)} />
                <button type="button" aria-label="Więcej" disabled={i.qty >= i.stock} onClick={() => setQty(i.id, i.qty + 1)}>+</button>
              </span>
              <button type="button" className="rv-link rv-link--quiet" onClick={() => setItems(items.filter((x) => x.id !== i.id))}>Usuń</button>
            </li>
          ))}
        </ul>
      )}
      <div className="rv-swap__add">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Dodaj produkt: nazwa, SKU albo EAN" aria-label="Dodaj produkt do wymiany" />
        {hits.length > 0 && (
          <ul className="rv-swap__hits" role="listbox" aria-label="Produkty">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" role="option" aria-selected={false} onClick={() => { setItems([...items, { ...h, qty: 1 }]); setQ(''); }}>
                  <b>{h.name}</b><span className="rv-muted">{zl(h.price)}, {h.stock} szt.</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
