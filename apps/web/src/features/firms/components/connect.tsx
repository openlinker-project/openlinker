/**
 * Connect
 *
 * The platform's own wizard, unfolded in the guide, and what comes after it.
 * Nothing here opens another page, and nothing moves on by itself.
 *
 * @module features/firms/components
 */
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type LazyExoticComponent,
  type MouseEvent,
  type ReactElement,
} from 'react';
import type { RouteObject } from 'react-router-dom';
import { Alert, Button, LoadingState, Select } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { EmbeddedSetupContext, type EmbeddedSetup } from '../../connections';
import type { SetupPlanItem } from '../api/firms.types';
import { useFirmCopy } from '../hooks/use-firm-copy';
import { useInBackground } from '../hooks/use-in-background';
import type { CheckAnswer } from '../hooks/use-connection-check';
import { itemName, missingPlaces, nextItem, troublesOf } from '../lib/firm-view';
import { cx, show, Tick } from './bits';
import { useFirmsPage } from './firms-page-context';

/** The wizard of a setup route, loaded when it is first needed. */
const wizards = new WeakMap<RouteObject, LazyExoticComponent<ComponentType>>();
function wizardOf(route: RouteObject): LazyExoticComponent<ComponentType> {
  const known = wizards.get(route);
  if (known) return known;
  const wizard = lazy(async () => {
    const load = route.lazy as (() => Promise<{ Component?: ComponentType | null }>) | undefined;
    const Component = route.Component ?? (await load?.())?.Component;
    return { default: Component ?? (() => <>{route.element}</>) };
  });
  wizards.set(route, wizard);
  return wizard;
}

type Made = Parameters<EmbeddedSetup['onCreated']>[0];

export function Connect({ item }: { item: SetupPlanItem }): ReactElement {
  const page = useFirmsPage();
  const { copy, firmName } = useFirmCopy();
  const { loading } = useMessages('connections').connectionsListPage;
  const inBackground = useInBackground();
  const { firm, actions, loginReturn } = page;
  const [ours, setOurs] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [afterwards, setAfterwards] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const platform = page.platforms.find((p) => p.platformType === item.platformType);

  const settle = async (connection: Made, shared: boolean): Promise<void> => {
    if (!shared) return actions.refresh();
    // The server closes the plan item itself only for a connection of the firm.
    page.changeFirm({
      plan: {
        items: firm.plan.items.map((x) =>
          x.id === item.id ? { ...x, connectionId: connection.id } : x
        ),
      },
    });
    return actions.share(connection.id, firm.id);
  };
  // A contract for many firms, connected on the platform's own page.
  const { setupShared } = loginReturn;
  const shareOnce = useRef(false);
  useEffect(() => {
    if (setupShared === undefined || item.connectionId !== undefined || shareOnce.current) return;
    shareOnce.current = true;
    inBackground(settle({ id: setupShared, name: '' }, true));
    // Only once per return from the platform's page.
  }, [setupShared]);

  // A new step of the wizard starts at its top.
  useEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    const step = (): string | null | undefined =>
      root.querySelector('.setup-stepper__mobile-label')?.textContent;
    let was = step();
    const observer = new MutationObserver(() => {
      const now = step();
      if (was && now && now !== was) {
        show(window.innerWidth <= 900 ? '.w-wrap .setup-stepper' : '.g-box');
      }
      was = now;
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (!platform) return <></>;
  if (item.connectionId !== undefined && made === null) return <Connected item={item} />;

  // A link in a wizard leads to another page of the application: what is typed here must stay.
  const stay = (event: MouseEvent): void => {
    const link = (event.target as HTMLElement).closest('a');
    if (!link || link.target === '_blank' || link.origin !== window.location.origin) return;
    event.preventDefault();
    if (link.pathname === '/connections/new') page.add(null);
    else window.open(link.href, '_blank', 'noopener');
  };
  const Wizard = wizardOf(platform.tile.wizard);
  const setup: EmbeddedSetup = {
    firmId: firm.id,
    shared: ours,
    setupItemId: item.id,
    roles: item.roles,
    place: platform.tile.place,
    afterwards,
    onCreated: (connection) => {
      setMade(connection);
      inBackground(settle(connection, ours));
    },
  };
  return (
    <>
      <div className="w-wrap" ref={box} hidden={made !== null} onClickCapture={stay}>
        {loginReturn.setupLoginFailed && <Alert tone="error">{loginReturn.setupLoginFailed}</Alert>}
        {page.firms.length > 1 && platform.tile.place === 'shipping' && (
          <div className="w-for">
            <label>
              <span>{copy.queue.whose}</span>
              <Select
                value={ours ? 'ours' : ''}
                onChange={(event) => setOurs(event.target.value !== '')}
              >
                <option value="">
                  {interpolate(copy.queue.onlyFirm, { firm: firmName(firm) })}
                </option>
                <option value="ours">{copy.queue.ours}</option>
              </Select>
            </label>
          </div>
        )}
        <EmbeddedSetupContext.Provider value={setup}>
          <Suspense fallback={<LoadingState title={loading.title} message={loading.message} />}>
            <Wizard />
          </Suspense>
        </EmbeddedSetupContext.Provider>
      </div>
      {made && <Connected item={item} made={made} afterwards={setAfterwards} />}
    </>
  );
}

/** The account is on the map; checking it and going on are up to the operator. */
function Connected({
  item,
  made,
  afterwards,
}: {
  item: SetupPlanItem;
  made?: Made;
  /** Takes the place where the wizard says what is left to do. */
  afterwards?: (place: HTMLElement | null) => void;
}): ReactElement {
  const page = useFirmsPage();
  const { copy, platformName, fault } = useFirmCopy();
  const { firm, check } = page;
  const [testing, setTesting] = useState(false);
  const [answer, setAnswer] = useState<CheckAnswer | null>(null);
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show();
    go.current?.focus({ preventScroll: true });
  }, []);

  const id = item.connectionId ?? made?.id ?? '';
  const account = page.accounts.find((a) => a.id === id);
  const name = account?.name ?? made?.name ?? itemName(firm, item, page.platforms);
  const platform = platformName(item.platformType);
  const trouble = troublesOf(account ? [account] : []).find(({ kind }) => kind !== 'no-firm');
  const next = nextItem(firm, item.id);
  const works = answer === 'ok' || check.answers[id] === 'ok';
  const warnings = (made as { warnings?: string[] } | undefined)?.warnings ?? [];

  const test = async (): Promise<void> => {
    setTesting(true);
    setAnswer(await check.ask(id));
    setTesting(false);
  };
  const goOn = (): void => {
    // Connected without what it was ticked for: that was answered in the wizard, so it is not asked again.
    const again = missingPlaces(firm, page.accounts).filter((place) => item.roles.includes(place));
    if (again.length > 0) page.changeFirm({ skipped: [...firm.skipped, ...again] });
    page.setBorn(id);
    if (next) page.connect(next);
    else page.fold();
  };

  return (
    <div className={cx('w-wrap w-done', trouble && 'is-bad')} role="status">
      <span className="w-done__tick" aria-hidden="true">
        {trouble ? '!' : <Tick />}
      </span>
      <div>
        <b>
          {trouble
            ? fault(trouble, page.firms, true).title
            : interpolate(copy.queue.isConnected, { name })}
        </b>
        <p>
          {trouble
            ? copy.queue.refused
            : works
              ? interpolate(copy.queue.responds, { platform })
              : answer === 'silent'
                ? interpolate(copy.guide.silent, { names: name })
                : answer === 'untested'
                  ? interpolate(copy.guide.untested, { names: name })
                  : next
                    ? copy.queue.goOn
                    : copy.queue.last}
        </p>
        {warnings.map((warning) => (
          <p key={warning}>{warning}</p>
        ))}
      </div>
      <div className="w-done__act">
        {trouble ? (
          <Button
            tone="secondary"
            disabled={page.repairing === id}
            onClick={() => page.repair(trouble)}
          >
            {fault(trouble, page.firms, true).fix}
          </Button>
        ) : (
          <Button tone="secondary" disabled={testing || works} onClick={() => void test()}>
            {testing ? copy.faults.checking : works ? copy.queue.works : copy.queue.check}
          </Button>
        )}
        <Button ref={go} tone="primary" onClick={goOn}>
          {next
            ? interpolate(copy.queue.next, { name: itemName(firm, next, page.platforms) })
            : copy.guide.finish}
        </Button>
      </div>
      <div className="w-done__after" ref={afterwards} />
    </div>
  );
}
