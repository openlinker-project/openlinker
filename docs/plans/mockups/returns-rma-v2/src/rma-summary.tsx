// SCRATCH - untracked. End of receiving: what each unit does to stock and what closing the parcel triggers.
import type { ReactElement, ReactNode } from 'react';
import { Button } from '@openlinker/ui';

import { MUG, UNITS } from './rma-data';
import { NewPin, Thumb, type Go } from './rma-shared';

export interface Shelf { place: string; where: string; items: { img: string; name: string; note: string }[] }
export interface Effect { text: ReactNode; sub?: ReactNode }
export interface Summary { id: string; shelves: Shelf[]; effects: Effect[]; closed: string[] }

const [SHIRT, SOAP1, SOAP2, SOAP3] = UNITS;
const mug = (n: number, note: string) => ({ img: MUG.img, name: `${MUG.name} × ${n}`, note });

export const SUMMARY: Record<'main' | 'add' | 'back' | 'hold', Summary> = {
  // What the close writes, as the screen states it (#4624 E7 pixel pass): stock,
  // units set aside, and the return waiting to be settled. A refund or a
  // correction is never promised here; they happen on the return page.
  main: {
    id: 'A-4471-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [
        { img: SHIRT.img, name: SHIRT.name, note: 'Nowy, z metką' },
        { img: SOAP1.img, name: SOAP1.name, note: 'Nowy, z metką' },
        { img: SOAP2.img, name: SOAP2.name, note: 'Otwarty, bez śladów użycia' },
      ] },
      { place: 'Brak w paczce', where: 'bez zwrotu pieniędzy', items: [{ img: SOAP3.img, name: SOAP3.name, note: '' }] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+3 szt.</b></>, sub: `${SHIRT.name}, ${SOAP1.name}, ${SOAP2.name}` },
      { text: <>Zwrot #A-4471-Z1 czeka na rozliczenie na stronie zwrotu</> },
    ],
    closed: ['+3 szt. na stanie'],
  },
  add: {
    id: 'E-2291-Z1',
    shelves: [{ place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(3, 'Nowy, z metką, 1 szt. ponad zgłoszenie')] }],
    effects: [
      { text: <>Stan magazynowy <b>+3 szt.</b></>, sub: MUG.name },
      { text: <>Zwrot #E-2291-Z1 czeka na rozliczenie na stronie zwrotu</> },
    ],
    closed: ['+3 szt. na stanie'],
  },
  back: {
    id: 'E-2291-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(2, 'Nowy, z metką')] },
      { place: 'Do odesłania', where: 'poza stanem, do klienta', items: [{ img: MUG.img, name: MUG.name, note: 'Nowy, z metką, 1 szt. ponad zgłoszenie' }] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+2 szt.</b></>, sub: MUG.name },
      { text: <>Poza stanem <b>1 szt.</b></> },
      { text: <>Zwrot #E-2291-Z1 czeka na rozliczenie na stronie zwrotu</> },
    ],
    closed: ['+2 szt. na stanie', '1 szt. poza stanem'],
  },
  hold: {
    id: 'E-2291-Z1',
    shelves: [
      { place: 'Na stan', where: 'wracają do sprzedaży', items: [mug(2, 'Nowy, z metką')] },
      { place: 'Do decyzji', where: 'poza stanem', items: [{ img: MUG.img, name: MUG.name, note: 'Nowy, z metką, 1 szt. ponad zgłoszenie' }] },
    ],
    effects: [
      { text: <>Stan magazynowy <b>+2 szt.</b></>, sub: MUG.name },
      { text: <>Poza stanem <b>1 szt.</b></> },
      { text: <>Zwrot #E-2291-Z1 czeka na rozliczenie na stronie zwrotu</> },
    ],
    closed: ['+2 szt. na stanie', '1 szt. poza stanem'],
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
                  <li key={it.name}><Thumb src={it.img} size={36} /><span><b>{it.name}</b>{it.note ? <small>{it.note}</small> : null}</span></li>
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
