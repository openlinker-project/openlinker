// SCRATCH - untracked. Returns settings that live behind the list: automation rules, the reasons report and
// the customer return form.
import { useState, type ReactElement } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, SegmentedControl, Switch } from '@openlinker/ui';

import { REASON_CODES } from './rma-data';
import { NewPin, PageHead, Thumb, type Go } from './rma-shared';

const back = (go: Go) => ({ label: 'Zwroty i reklamacje', onClick: () => go('list') });

const RULES = [
  { id: 'r1', when: 'Allegro, stan „Nowy” albo „Otwarty”, kwota do 300 zł', then: 'Zwrot pieniędzy po zamknięciu paczki', on: true, used: '41 razy w grudniu' },
  { id: 'r2', when: 'każdy kanał, brak sztuki w paczce', then: 'Kwota za brakującą sztukę nie jest zwracana', on: true, used: '6 razy w grudniu' },
  { id: 'r3', when: 'Shoper i WooCommerce, zgłoszenie po 14 dniach od doręczenia', then: 'Odrzucenie zgłoszenia', on: false, used: 'Wyłączona' },
];

export function RulesDialog({ go }: { go: Go }): ReactElement {
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(RULES.map((r) => [r.id, r.on])));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) go('list'); }}>
      <DialogContent className="rv-dialog rv-dialog--wide" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>Reguły <NewPin n={14} /></DialogTitle>
        <DialogDescription>Reguły działają w kolejności z listy. Zwrot, do którego nie pasuje żadna, czeka w „Do zrobienia”.</DialogDescription>
        <ol className="rv-rules">
          {RULES.map((r) => (
            <li key={r.id} data-off={!on[r.id] || undefined}>
              <span className="rv-rules__text">
                <span><span className="rv-muted">Gdy</span> {r.when}</span>
                <span><span className="rv-muted">Wtedy</span> <b>{r.then}</b></span>
                <small>{on[r.id] ? r.used : 'Wyłączona'}</small>
              </span>
              <Switch checked={!!on[r.id]} onCheckedChange={(v) => setOn({ ...on, [r.id]: v })} aria-label={`Reguła: ${r.then}`} />
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button tone="ghost">Dodaj regułę</Button>
          <Button tone="primary" onClick={() => go('list')}>Zapisz</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const TOP = [
  { name: 'Koszulka Adidas Essentials', img: 'products/OL-ADIDAS-IA4845.jpg', returns: 12, rate: '8,1%', reason: 'Rozmiar nie pasuje' },
  { name: 'Kubek emaliowany 300 ml', img: 'products/OL-MUG-LIN-300.jpg', returns: 7, rate: '4,4%', reason: 'Uszkodzony w transporcie' },
  { name: 'Wiertarko-wkrętarka Bosch GSR 12V-15', img: 'products/OL-BOSCH-GSR12V15.jpg', returns: 4, rate: '2,9%', reason: 'Wada produktu' },
];

export function ReasonsReport({ go }: { go: Go }): ReactElement {
  const [range, setRange] = useState<'30' | '90'>('30');
  return (
    <div className="rv">
      <PageHead back={back(go)} title={<>Raport powodów <NewPin n={14} /></>} sub="138 zwrotów i reklamacji, 1,9% sprzedanych sztuk" actions={
        <SegmentedControl aria-label="Okres" value={range} onChange={setRange} options={[{ value: '30', label: '30 dni' }, { value: '90', label: '90 dni' }]} />
      } />
      <div className="rv-page">
        <section className="rv-card rv-page__main" aria-labelledby="rv-rep-reasons">
          <h2 id="rv-rep-reasons">Powody</h2>
          <ul className="rv-bars">
            {REASON_CODES.map((r) => (
              <li key={r.label}>
                <span className="rv-bars__label">{r.label}</span>
                <span className="rv-bars__track" aria-hidden="true"><i style={{ transform: `scaleX(${r.share / 40})` }} /></span>
                <span className="rv-bars__n">{r.share}%</span>
              </li>
            ))}
          </ul>
        </section>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>Najczęściej zwracane</h2>
            <ul className="rv-top">
              {TOP.map((t) => (
                <li key={t.name}>
                  <Thumb src={t.img} size={36} />
                  <span className="rv-lines__text"><b>{t.name}</b><small>{t.reason}</small></span>
                  <span className="rv-top__n"><b>{t.returns}</b><small>{t.rate}</small></span>
                </li>
              ))}
            </ul>
          </section>
          <section className="rv-card rv-side">
            <h2>Czas</h2>
            <dl className="rv-facts">
              <div><dt>Od doręczenia do przyjęcia paczki</dt><dd>1,4 dnia</dd></div>
              <div><dt>Od przyjęcia do zwrotu pieniędzy</dt><dd>0,8 dnia</dd></div>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}
