// SCRATCH - untracked. End of receiving: what each unit does to stock and what closing the parcel triggers.
import type { ReactElement, ReactNode } from 'react';
import { Button } from '@openlinker/ui';

import { MUG, UNITS } from './rma-data';
import { NewPin, Thumb, type Go } from './rma-shared';

export interface Shelf { place: string; where: string; items: { img: string; name: string; note: string }[] }
export interface Effect { text: ReactNode; sub?: ReactNode }
export interface Summary { id: string; shelves: Shelf[]; effects: Effect[]; closed: string[] }

const [SHIRT, SOAP1, SOAP2, SOAP3] = UNITS;
const mug = (n: number, note: string) => ({ img: MUG.img, name: `Kubek, biały × ${n}`, note });

export const SUMMARY: Record<'main' | 'add' | 'back' | 'hold', Summary> = {
  main: {
    id: 'A-4471-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [
        { img: SHIRT.img, name: SHIRT.short, note: 'Nowy, z metką' },
        { img: SOAP1.img, name: SOAP1.short, note: 'Nowy, z metką' },
        { img: SOAP2.img, name: SOAP2.short, note: 'Otwarty, bez śladów użycia' },
      ] },
      { place: 'Brak w paczce', where: 'bez zwrotu pieniędzy', items: [{ img: SOAP3.img, name: SOAP3.short, note: 'Zwrot obejmuje 2 z 3 mydeł' }] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+3 szt.</b></>, sub: 'Koszulka M, mydło klasyczne, mydło lawendowe' },
      { text: <>Zwrot <b>178,32 zł</b> w Allegro, od razu <NewPin n={6} /></>, sub: 'Reguła: Allegro, stan „Nowy” albo „Otwarty”, do 300 zł' },
      { text: <>Korekta faktury FV/412/12/2026 e-mailem do kupującej <NewPin n={16} /></>, sub: 'Po zwrocie pieniędzy' },
      { text: <>Zwrot #A-4471-Z1 zamknięty</>, sub: 'Znika z zakładki „Do zrobienia”' },
    ],
    closed: ['+3 szt. na stanie', 'zwrot 178,32 zł w Allegro', 'korekta faktury wysłana'],
  },
  add: {
    id: 'E-2291-Z1',
    shelves: [{ place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(3, 'Nowy, z metką, 1 szt. ponad zgłoszenie')] }],
    effects: [
      { text: <>Stan magazynowy <b>+3 szt.</b></> },
      { text: <>Zwrot pieniędzy <b>44,97 zł</b> za 3 szt. czeka na stronie zwrotu</>, sub: 'Erli: brak reguły automatycznego zwrotu' },
      { text: <>Zwrot w zakładce „Do zrobienia”: „Zwróć pieniądze”</> },
    ],
    closed: ['+3 szt. na stanie', 'zwrot 44,97 zł czeka w „Do zrobienia”'],
  },
  back: {
    id: 'E-2291-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(2, 'Nowy, z metką')] },
      { place: 'Poza stanem', where: 'do odesłania', items: [mug(1, 'Ponad zgłoszenie, do odesłania')] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+2 szt.</b></>, sub: 'Nadwyżka nie wchodzi na stan' },
      { text: <>Zwrot w zakładce „Do zrobienia”: „Utwórz etykietę”</>, sub: 'Na adres kupującego z zamówienia' },
      { text: <>Zwrot pieniędzy <b>29,98 zł</b> za 2 szt. czeka na stronie zwrotu</> },
    ],
    closed: ['+2 szt. na stanie', '1 szt. do odesłania', 'etykieta i zwrot 29,98 zł czekają w „Do zrobienia”'],
  },
  hold: {
    id: 'E-2291-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(2, 'Nowy, z metką')] },
      { place: 'Poza stanem', where: 'do decyzji', items: [mug(1, 'Ponad zgłoszenie, do decyzji')] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+2 szt.</b></>, sub: 'Nadwyżka nie wchodzi na stan' },
      { text: <>Zwrot w zakładce „Do zrobienia”: „Zdecyduj o nadwyżce, 1 szt.”</>, sub: 'Na stronie zwrotu: dopisz albo odeślij, z wiadomością do kupującego' },
      { text: <>Zwrot pieniędzy <b>29,98 zł</b> za 2 szt. można zrobić od razu</> },
    ],
    closed: ['+2 szt. na stanie', '1 szt. poza stanem', 'decyzja o nadwyżce w „Do zrobienia”'],
  },
};

export function ParcelSummary({ s, go, closeTo, backTo, extra }: { s: Summary; go: Go; closeTo: Parameters<Go>[0]; backTo: Parameters<Go>[0]; extra?: ReactNode }): ReactElement {
    return (
    <section className="rv-card rv-sum" aria-labelledby="rv-sum-title">
      <header className="rv-sum__head">
        <h2 id="rv-sum-title">Paczka #{s.id} sprawdzona</h2>
      </header>
      <div className="rv-sum__cols">
        <div>
          <h3 className="rv-sum__h">Sztuki</h3>
          {s.shelves.map((sh) => (
            <div key={sh.place} className="rv-shelf" data-missing={sh.place === 'Brak w paczce' || undefined}>
              <p className="rv-shelf__head"><b>{sh.place}</b><span className="rv-muted">{sh.where}</span></p>
              <ul>
                {sh.items.map((it) => (
                  <li key={it.name}><Thumb src={it.img} size={36} /><span><b>{it.name}</b><small>{it.note}</small></span></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div>
          <h3 className="rv-sum__h">Po zamknięciu paczki</h3>
          <ol className="rv-effects">
            {s.effects.map((e, i) => (
              <li key={i}><span>{e.text}</span>{e.sub ? <small>{e.sub}</small> : null}</li>
            ))}
          </ol>
        </div>
      </div>
      <footer className="rv-sum__foot">
        <Button tone="ghost" onClick={() => go(backTo)}>Wróć do sprawdzania</Button>
        {extra}
        <Button tone="primary" onClick={() => go(closeTo)}>Zamknij paczkę</Button>
      </footer>
    </section>
  );
}
