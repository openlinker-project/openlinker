/**
 * Guide
 *
 * One slot above the map that says one thing at a time: a fault, a choice that
 * is still open, or that everything works. A chosen account takes the slot; on
 * a phone it slides in from the bottom, so the map never moves.
 *
 * @module features/firms/components
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Button, Input, useMediaQuery } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import type { ServiceChoices } from '../api/firms.types';
import { useFirmCopy } from '../hooks/use-firm-copy';
import type { CheckAnswer } from '../hooks/use-connection-check';
import {
  CELLS,
  PLACES,
  activityOf,
  channelsOf,
  connectedIn,
  fold,
  isBroken,
  isComplete,
  isDecided,
  itemName,
  missingPlaces,
  servedBy,
  troublesOf,
  unusedOf,
  waitingItems,
  type Account,
  type Cell,
  type Place,
} from '../lib/firm-view';
import { cx, reducedMotion, Tick } from './bits';
import { choiceGroups, Choose } from './choose';
import { Connect } from './connect';
import { useFirmsPage, type FirmsPageValue } from './firms-page-context';
import { Queue } from './queue';
import { Tiles } from './tiles';

export const PHONE = '(max-width: 900px)';
const MOST_ANSWERS = 4;

export function Guide({ onReplay }: { onReplay: () => void }): ReactElement {
  const page = useFirmsPage();
  const phone = useMediaQuery(PHONE);
  const key = page.view === 'map' ? page.selected : undefined;
  const account = key ? page.list.find((a) => a.id === key.split(':').at(-1)) : undefined;

  // The chosen account must stay in sight above the sheet.
  useEffect(() => {
    if (!phone || !key) return;
    const node = document.querySelector('.m-node.is-on')?.getBoundingClientRect();
    const map = document.querySelector('.m-map')?.getBoundingClientRect();
    const sheet = document.querySelector('.g-chosen')?.getBoundingClientRect();
    if (!node || !map || !sheet) return;
    const over = Math.min(map.bottom - sheet.top + 8, node.top - 76);
    if (over > 4 || node.top < 72) {
      window.scrollBy({ top: over, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }, [phone, key]);

  if (!account || !key || asks(page)) return <Say />;
  const chosen = <Chosen account={account} helper={key.includes(':')} onReplay={onReplay} />;
  if (!phone) return chosen;
  return (
    <>
      <Say />
      {createPortal(<div className="c-page g-sheet">{chosen}</div>, document.body)}
    </>
  );
}

/** Opens and closes by height, so what is below slides instead of jumping. */
function Fold({ children }: { children: ReactNode }): ReactElement {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [out, content] = [outer.current, inner.current];
    if (!out || !content || typeof ResizeObserver === 'undefined') return undefined;
    const fit = (): void => {
      out.style.height = `${content.offsetHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="g-fold" ref={outer}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

/** The open question of the setup: the step on screen, or the first place with nothing in it. */
export function stepOf(page: FirmsPageValue): Place | undefined {
  const { firm } = page;
  if (firm.draft || !page.canAdd) return undefined;
  return firm.plan.step ?? missingPlaces(firm, page.accounts)[0];
}

/** Is the guide asking? Then a click on the map lights the way and the question stays. */
function asks(page: FirmsPageValue): boolean {
  if (page.adding || page.connecting || page.firm.draft || page.check.running) return true;
  if (!page.canAdd) return false;
  const missing = missingPlaces(page.firm, page.accounts).length > 0;
  const broke = troublesOf(page.list).some(({ account }) => account.since !== null);
  return page.firm.plan.step !== undefined || (missing && !broke);
}

/** What the firm needs now: one thing at a time. */
function Say(): ReactElement {
  const page = useFirmsPage();
  const texts = useFirmCopy();
  const { copy, format, names, when, fault, count } = texts;
  const { list, firm, check, connecting } = page;
  const { plan } = firm;
  const phone = useMediaQuery(PHONE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const trouble = troublesOf(list)[0];
  const channels = channelsOf(list).filter((a) => a.live !== 'off');
  const open = (cell: Cell): Account[] => channels.filter((a) => !isDecided(firm, a, cell));
  const answers = (cell: Cell): { id: string; label: string }[] =>
    (choiceGroups(texts, list, open(cell), cell, firm.id)[0]?.options ?? [])
      .filter((o) => o.id !== 'none' && o.id !== 'self' && !o.disabled)
      .slice(0, MOST_ANSWERS);
  const cell = page.canWrite
    ? CELLS.find((c) => open(c).length > 0 && answers(c).length > 0)
    : undefined;

  const missing = missingPlaces(firm, page.accounts);
  const waiting = page.canAdd ? waitingItems(firm) : [];
  const step = stepOf(page);
  const ticked = (place: Place): number =>
    connectedIn(list, place).length +
    waiting.filter((item) => item.roles.includes(place)).length +
    (place === 'shipping' && plan.marketplaceLabels ? 1 : 0);
  const answered = (place: Place): boolean =>
    ticked(place) > 0 ||
    firm.skipped.includes(place) ||
    (!missing.includes(place) && (!step || PLACES.indexOf(place) < PLACES.indexOf(step)));
  const start =
    waiting.length > 1
      ? interpolate(copy.guide.connectAll, { n: waiting.length })
      : copy.guide.connect;

  const steps = plan.guide && page.canAdd && (
    <ol className="g-steps" aria-label={copy.guide.steps}>
      <li className={firm.draft ? 'is-now' : 'is-done'}>
        {!firm.draft && <Tick />}
        <span>{copy.guide.stepFirm}</span>
      </li>
      {PLACES.map((place) => {
        const done = !firm.draft && answered(place);
        const now = step === place && !connecting;
        return (
          <li key={place} className={cx(done && 'is-done', now && 'is-now')}>
            <button
              type="button"
              disabled={firm.draft || connecting !== undefined}
              aria-current={now ? 'step' : undefined}
              onClick={() => {
                page.changeFirm({ plan: { step: place } });
                page.fold();
              }}
            >
              {done && <Tick />}
              <span>{copy.places[place].step}</span>
            </button>
          </li>
        );
      })}
      <li
        className={cx(
          connecting && 'is-now',
          !firm.draft && !step && !connecting && waiting.length === 0 && 'is-done'
        )}
      >
        {!firm.draft && !step && !connecting && waiting.length === 0 && <Tick />}
        <span>{copy.guide.stepConnect}</span>
      </li>
    </ol>
  );

  let tone: string | undefined = 'is-ask';
  let head: string;
  let text: string;
  let act: ReactElement | null = null;
  let below: ReactElement | null = null;
  // Announced again only when the question changes, not when an answer does.
  let id = '';
  let picks: number | undefined;
  if (firm.draft && page.canWrite) {
    id = 'name';
    head = page.firms.length > 1 ? copy.guide.nameNext : copy.guide.nameFirst;
    text = copy.guide.nameHint;
    act = <NameForm />;
  } else if (connecting) {
    id = `connect-${connecting.id}`;
    const got = page.accounts.find((a) => a.id === connecting.connectionId);
    const left = waiting.some((item) => item.id !== connecting.id);
    head = got
      ? interpolate(copy.queue.connected, { name: got.name })
      : interpolate(copy.queue.connect, { name: itemName(firm, connecting, page.platforms) });
    text =
      got && !left
        ? copy.queue.allOnMap
        : plan.items.length > 1
          ? interpolate(copy.queue.position, {
              i: plan.items.indexOf(connecting) + 1,
              n: plan.items.length,
            })
          : copy.queue.fill;
    act = got ? null : (
      <Button
        tone="secondary"
        onClick={() => {
          if (plan.guide) page.changeFirm({ plan: { step: 'sales' } });
          if (plan.guide) page.fold();
          else page.add(null);
        }}
      >
        {copy.queue.change}
      </Button>
    );
    below = (
      <>
        {plan.items.length > 1 && <Queue current={connecting} />}
        <Connect key={connecting.id} item={connecting} />
      </>
    );
  } else if (page.adding) {
    id = 'add';
    head = copy.guide.what;
    text = copy.guide.whatHint;
    picks = waiting.length;
    below = <Tiles />;
    act = (
      <>
        <Button tone="secondary" onClick={page.fold}>
          {copy.map.close}
        </Button>
        <Button
          tone="primary"
          disabled={waiting.length === 0}
          onClick={() => page.connect(waiting[0])}
        >
          {start}
        </Button>
      </>
    );
  } else if (check.running && check.firmId === firm.id) {
    id = 'check';
    const asked = Object.keys(check.answers).length;
    const now = list.find((a) => a.id === check.asking[0]);
    head = copy.guide.checking;
    text = now
      ? interpolate(copy.guide.checkingOne, {
          i: asked + 1,
          n: list.filter((a) => a.live === 'ok').length,
          name: now.name,
        })
      : '';
  } else if (trouble && (!step || trouble.account.since !== null)) {
    const said = fault(trouble, page.firms, true);
    const busy = page.repairing === trouble.account.id;
    tone = 'is-bad';
    head = said.title;
    text =
      page.repairFailed?.accountId === trouble.account.id ? page.repairFailed.reason : said.text;
    act = page.canWrite ? (
      <Button tone="primary" disabled={busy} onClick={() => page.repair(trouble)}>
        {busy ? copy.faults.waiting : said.fix}
      </Button>
    ) : null;
  } else if (step) {
    const rest = missing.filter((place) => place !== step);
    // On the first pass every question comes in turn, whatever was ticked before.
    const next =
      list.length > 0 && rest.length === 0
        ? undefined
        : PLACES[PLACES.indexOf(step) + 1] ?? rest[0];
    id = step;
    head = copy.places[step].ask;
    text = copy.places[step].hint;
    picks = ticked(step);
    below = <Tiles key={step} step={step} />;
    act = (
      <Button
        tone="primary"
        disabled={!answered(step)}
        onClick={() => {
          page.changeFirm({ plan: { step: next } });
          if (!next && waiting.length > 0) page.connect(waiting[0]);
        }}
      >
        {next ? copy.places[next].next : waiting.length > 0 ? start : copy.guide.done}
      </Button>
    );
  } else if (waiting.length > 0) {
    head = interpolate(copy.guide.toConnect, {
      names:
        waiting.length > 3
          ? count(waiting.length)
          : format.list(waiting.map((item) => itemName(firm, item, page.platforms))),
    });
    text = copy.guide.toConnectHint;
    act = (
      <>
        <Button
          tone="secondary"
          onClick={() =>
            page.changeFirm({
              plan: { items: plan.items.filter((item) => item.connectionId !== undefined) },
            })
          }
        >
          {copy.guide.remove}
        </Button>
        <Button tone="primary" onClick={() => page.connect(waiting[0])}>
          {start}
        </Button>
      </>
    );
  } else if (cell) {
    const accounts = open(cell);
    const words = {
      products: [copy.guide.askProducts, copy.guide.askProductsHint],
      shipping: [copy.guide.askShipping, copy.guide.askShippingHint],
      invoices: [copy.guide.askInvoices, copy.guide.askInvoicesHint],
    }[cell];
    const choicesFor = (answer: string): ServiceChoices =>
      cell === 'products'
        ? { shop: answer }
        : cell === 'shipping'
          ? { locker: answer, courier: answer }
          : { invoice: answer };
    const choose = async (answer: string): Promise<void> => {
      setSaving(true);
      setError('');
      try {
        await page.actions.choose(
          accounts.map((a) => a.id),
          choicesFor(answer)
        );
      } catch (cause) {
        setError(describeApiError(cause, 'connections'));
      } finally {
        setSaving(false);
      }
    };
    head = words[0];
    text = interpolate(copy.guide.askHint, { names: names(accounts, 3), hint: words[1] });
    act = (
      <div className="g-opts">
        {answers(cell).map((o) => (
          <Button key={o.id} tone="secondary" disabled={saving} onClick={() => void choose(o.id)}>
            {o.label}
          </Button>
        ))}
      </div>
    );
  } else if (plan.guide && page.canWrite && isComplete(firm, page.accounts)) {
    const working = list.filter((a) => a.live === 'ok');
    const said = (answer: CheckAnswer): Account[] =>
      check.firmId === firm.id ? working.filter((a) => check.answers[a.id] === answer) : [];
    const [silent, untested] = [said('silent'), said('untested')];
    const passed = working.length > 0 && said('ok').length === working.length;
    const asked = passed || silent.length > 0 || untested.length > 0;
    const finish = (): void => page.changeFirm({ plan: { guide: false } });
    head = passed ? copy.guide.allRespond : copy.guide.allConnected;
    text = passed
      ? copy.guide.allRespondHint
      : silent.length > 0 && untested.length > 0
        ? interpolate(copy.guide.silentAndUntested, {
            silent: names(silent),
            untested: names(untested),
          })
        : silent.length > 0
          ? interpolate(copy.guide.silent, { names: names(silent) })
          : untested.length > 0
            ? interpolate(copy.guide.untested, { names: names(untested) })
            : copy.guide.allConnectedHint;
    const first = channels.find((a) => a.places.includes('sales')) ?? channels[0];
    act = (
      <>
        {passed && first && (
          <Button
            tone="secondary"
            onClick={() => {
              finish();
              page.showWay(first.id);
            }}
          >
            {copy.guide.showWay}
          </Button>
        )}
        {!passed && (
          <Button
            tone={asked ? 'secondary' : 'primary'}
            onClick={() =>
              void check.askAll(
                firm.id,
                working.map((a) => a.id)
              )
            }
          >
            {copy.guide.check}
          </Button>
        )}
        {asked && (
          <Button tone="primary" onClick={finish}>
            {copy.guide.finish}
          </Button>
        )}
      </>
    );
  } else {
    const { today, lastAt } = activityOf(list);
    const spare = channels.length > 0 ? unusedOf(list).filter((a) => a.live === 'ok') : [];
    const last = lastAt
      ? interpolate(today > 0 ? copy.guide.lastOrder : copy.page.lastOrder, { at: when(lastAt) })
      : copy.page.waiting;
    tone = undefined;
    head = list.length > 0 ? copy.guide.allWorks : copy.guide.nothing;
    text =
      page.view === 'list'
        ? last
        : spare.length > 0
          ? interpolate(copy.guide.spare, { names: format.list(spare.map((a) => a.name)) })
          : copy.guide.clickMap;
  }
  // The tiles are taller than a phone, so what comes next stays under the thumb.
  const foot = phone && picks !== undefined;
  return (
    <section className={cx('g-box', below && 'is-open')} aria-label={copy.guide.label}>
      <div className={cx('g-bar', tone, id === 'name' && 'is-name')}>
        <div className="g-say" aria-live="polite" key={id || head}>
          <b>{head}</b>
          <span>{text}</span>
          {error && (
            <span role="alert" className="is-bad">
              {error}
            </span>
          )}
        </div>
        {!foot && <div className="g-act">{act}</div>}
        {steps}
      </div>
      <Fold>{below}</Fold>
      {foot && (
        <div className="g-foot">
          <span>
            {picks
              ? interpolate(copy.guide.ticked, { n: picks })
              : step && !page.adding && firm.skipped.includes(step)
                ? copy.guide.skipping
                : copy.guide.tickOne}
          </span>
          <div>{act}</div>
        </div>
      )}
    </section>
  );
}

/** A firm exists from the moment it has a name. */
function NameForm(): ReactElement {
  const page = useFirmsPage();
  const { copy, firmName } = useFirmCopy();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted) return setError(copy.guide.nameMissing);
    if (page.firms.some((f) => !f.draft && fold(firmName(f)) === fold(wanted))) {
      return setError(copy.guide.nameTaken);
    }
    setSaving(true);
    try {
      await page.nameFirm(wanted);
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
      setSaving(false);
    }
  };
  return (
    <form className="g-name" onSubmit={(event) => void save(event)}>
      <span>
        <Input
          autoFocus
          aria-label={copy.page.firmName}
          aria-invalid={error !== ''}
          placeholder={copy.page.firmName}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        <small role="alert">{error}</small>
      </span>
      <Button type="submit" tone="primary" disabled={saving}>
        {copy.guide.next}
      </Button>
    </form>
  );
}

interface ChosenProps {
  account: Account;
  /** Clicked as something that serves accounts, not as a sales account. */
  helper: boolean;
  onReplay: () => void;
}

function Chosen({ account, helper, onReplay }: ChosenProps): ReactElement {
  const page = useFirmsPage();
  const { copy, names, answerLine, answer, still } = useFirmCopy();
  const { list } = page;
  const close = (
    <>
      <Button tone="ghost" onClick={() => page.showDetails(account.id)}>
        {copy.map.details}
      </Button>
      <Button
        tone="ghost"
        className="g-x"
        aria-label={copy.map.close}
        onClick={() => page.select(undefined)}
      >
        <span aria-hidden="true">×</span>
      </Button>
    </>
  );
  if (helper) {
    const from = servedBy(list, account.id);
    return (
      <section className="g-bar g-chosen" aria-live="polite">
        <div className="g-say">
          <b>{account.name}</b>
          <span>
            {account.live === 'off' && `${copy.map.off}. `}
            {from.length > 0
              ? interpolate(copy.map.worksFor, { names: names(from) })
              : copy.map.worksForNobody}
          </span>
        </div>
        <div className="g-act">{close}</div>
      </section>
    );
  }
  return (
    <section className="g-bar g-bar--way g-chosen" aria-live="polite">
      <div className="g-say">
        <b>{account.name}</b>
        <span>
          {isBroken(account)
            ? copy.map.noOrders
            : account.live === 'off'
              ? copy.map.off
              : copy.map.way}
        </span>
      </div>
      <ol className="g-way">
        {CELLS.map((cell) => {
          const { by, none } = answer(list, account, cell);
          const label = by.length > 0 || none ? answerLine(list, account, cell) : copy.choose.pick;
          const fixed = still(account, cell);
          return (
            <li key={cell} data-step={cell}>
              <small>{copy.places[cell].title}</small>
              {fixed !== null || !page.canWrite ? (
                <span>{fixed ?? answerLine(list, account, cell)}</span>
              ) : (
                <Choose accounts={[account]} cell={cell}>
                  <button type="button" className="g-swap">
                    {label}
                    <i className="c-chev" aria-hidden="true" />
                  </button>
                </Choose>
              )}
            </li>
          );
        })}
      </ol>
      <div className="g-act">
        {account.live === 'ok' && (
          <Button tone="ghost" className="g-again" onClick={onReplay}>
            {copy.map.again}
          </Button>
        )}
        {close}
      </div>
    </section>
  );
}
