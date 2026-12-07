/**
 * The automation run log (#2386, redesigned in #4407)
 *
 * Every run of every rule, newest first. All filters live in the URL, so a view
 * is linkable (the index banner links here pre-filtered). The text filter takes
 * the order or return NUMBER an operator reads and matches it exactly; it is
 * committed on blur or Enter, because writing through on every keystroke would
 * issue a request per character.
 *
 * Empty states say only what is known, checked in order: a log that is not
 * recording says nothing about whether anything ran; a blocked filter explains
 * itself; a filtered-empty list never reads as "nothing happened"; and "you have
 * no automations" waits for the rules read to settle.
 *
 * @module apps/web/src/pages/automations
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AccessGate } from '../../shared/ui/access-gate';
import { Button } from '../../shared/ui/button';
import { SegmentedControl } from '../../shared/ui/segmented-control';
import { useDemoMode } from '../../features/system/hooks/use-demo-mode';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { navDemoRestrictedMessage } from '../../shared/config/demo-mode';
import { interpolate, useMessages } from '../../shared/i18n';
import {
  AUTOMATION_TRIGGER_VALUES,
  AutoIcon,
  AutomationNote,
  AutomationPageHead,
  AutomationRunList,
  clearAutomationActivityFilters,
  describeTrigger,
  hasActiveAutomationActivityFilters,
  readAutomationActivityFilters,
  readAutomationActivityOffset,
  setAutomationActivityFilterParam,
  setAutomationActivityOffsetParam,
  useAllAutomationRulesQuery,
  useRuleDisplayName,
  useAutomationRunFeedQuery,
  type AutomationRunOutcome,
} from '../../features/automation';

/** Server-side cap; a numbered pager is impossible because the envelope has no `total`. */
const PAGE_SIZE = 50;

type OutcomeChoice = '' | AutomationRunOutcome;

export function AutomationActivityPage(): ReactElement {
  const denied = useMessages('automation').access;
  return (
    <AccessGate
      require="automations:read"
      fallback={
        <section className="page-section page-layout">
          <div className="auto-deny">
            <AutoIcon.Lock size={20} />
            <h1>{denied.deniedTitle}</h1>
            <p>{denied.deniedBody}</p>
          </div>
        </section>
      }
    >
      <AutomationActivityBody />
    </AccessGate>
  );
}

function AutomationActivityBody(): ReactElement {
  const messages = useMessages('automation');
  const displayName = useRuleDisplayName();
  const copy = messages.activityLog;
  const demoMode = useDemoMode();
  const write = useWriteAccess('automations:write', demoMode);
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readAutomationActivityFilters(searchParams), [searchParams]);
  const offset = readAutomationActivityOffset(searchParams);
  const isFiltered = hasActiveAutomationActivityFilters(filters);

  const feedQuery = useAutomationRunFeedQuery(filters, { limit: PAGE_SIZE, offset });
  const rulesQuery = useAllAutomationRulesQuery();

  const [referenceDraft, setReferenceDraft] = useState(filters.reference ?? '');
  useEffect(() => {
    setReferenceDraft(filters.reference ?? '');
  }, [filters.reference]);

  const runs = feedQuery.data?.runs ?? [];
  // Only an explicit `false` means "this build does not record firings".
  const recordingAvailable = feedQuery.data?.recordingAvailable;
  const rules = rulesQuery.data?.items ?? [];
  const settled = !rulesQuery.isLoading && !rulesQuery.error;

  function patch(key: Parameters<typeof setAutomationActivityFilterParam>[1], value: string): void {
    setSearchParams(setAutomationActivityFilterParam(searchParams, key, value), { replace: true });
  }

  function commitReference(): void {
    const next = referenceDraft.trim();
    if (next !== (filters.reference ?? '')) patch('reference', next);
  }

  // The chip names the rule: the frozen name on one of its runs (survives a
  // delete), else the live rule, never the id.
  const ruleName =
    filters.ruleId === undefined
      ? null
      : (runs.find((run) => run.ruleId === filters.ruleId)?.ruleName ??
        rules.find((rule) => rule.id === filters.ruleId)?.name ??
        copy.ruleChipUnknown);

  const outcomeOptions: { value: OutcomeChoice; label: string }[] = [
    { value: '', label: copy.outcomeAll },
    { value: 'done', label: copy.outcomeDone },
    { value: 'failed', label: copy.outcomeFailed },
    { value: 'nothing-to-do', label: copy.outcomeNothing },
    { value: 'blocked', label: copy.outcomeBlocked },
  ];

  const emptyState = ((): ReactElement | null => {
    if (recordingAvailable === false) return null;
    if (rulesQuery.data !== undefined && rules.length === 0 && !isFiltered && settled) {
      return (
        <div className="auto-empty">
          <AutoIcon.Bolt size={20} />
          <b>{copy.emptyNoRulesTitle}</b>
          <p>{copy.emptyNoRulesMessage}</p>
          <Link className="button auto-btn auto-btn--quiet" to="/automations">
            {copy.emptyNoRulesAction}
          </Link>
        </div>
      );
    }
    if (!isFiltered) {
      return (
        <div className="auto-empty">
          <AutoIcon.Clock size={20} />
          <b>{copy.emptyNoRunsTitle}</b>
          <p>{copy.emptyNoRunsMessage}</p>
        </div>
      );
    }
    return (
      <div className="auto-empty">
        <AutoIcon.Search size={20} />
        <b>{copy.emptyFilteredTitle}</b>
        <p>{filters.outcome === 'blocked' ? copy.emptyBlockedMessage : copy.emptyFilteredMessage}</p>
      </div>
    );
  })();

  return (
    <section className="page-section page-layout">
      <div className="auto-page">
        <Link className="auto-back" to="/automations">
          <AutoIcon.Back size={14} />
          {copy.backToIndex}
        </Link>
        <AutomationPageHead title={copy.title} description={copy.description} />

        <div className="auto-filters">
          <button
            type="button"
            className={['auto-chip', filters.attentionOnly === true ? 'is-on' : ''].filter(Boolean).join(' ')}
            aria-pressed={filters.attentionOnly === true}
            onClick={() => patch('attentionOnly', filters.attentionOnly === true ? '' : 'true')}
          >
            <AutoIcon.Alert size={13} />
            {copy.attention}
          </button>
          {ruleName === null ? null : (
            <button type="button" className="auto-chip is-on" onClick={() => patch('ruleId', '')}>
              {interpolate(copy.ruleChip, { name: displayName(ruleName) })}
              <AutoIcon.X size={12} />
            </button>
          )}
          <select
            className="auto-select"
            aria-label={copy.eventAria}
            value={filters.trigger ?? ''}
            onChange={(event) => patch('trigger', event.target.value)}
          >
            <option value="">{copy.allEvents}</option>
            {AUTOMATION_TRIGGER_VALUES.map((trigger) => (
              <option key={trigger} value={trigger}>
                {describeTrigger(trigger).label}
              </option>
            ))}
          </select>
          <SegmentedControl<OutcomeChoice>
            className="auto-hseg"
            aria-label={copy.outcomeAria}
            options={outcomeOptions}
            value={filters.outcome ?? ''}
            onChange={(value) => patch('outcome', value)}
          />
          <label className="auto-search">
            <AutoIcon.Search size={14} />
            <input
              value={referenceDraft}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchAria}
              onChange={(event) => setReferenceDraft(event.target.value)}
              onBlur={commitReference}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                commitReference();
              }}
            />
          </label>
          <label className="auto-date">
            <span>{copy.filterFrom}</span>
            <input
              type="date"
              value={(filters.from ?? '').slice(0, 10)}
              onChange={(event) => patch('from', event.target.value)}
            />
          </label>
          <label className="auto-date">
            <span>{copy.filterTo}</span>
            <input
              type="date"
              value={(filters.to ?? '').slice(0, 10)}
              onChange={(event) => patch('to', event.target.value)}
            />
          </label>
          {isFiltered ? (
            <Button
              tone="ghost"
              className="auto-link"
              onClick={() => setSearchParams(clearAutomationActivityFilters(searchParams), { replace: true })}
            >
              {copy.clearFilters}
            </Button>
          ) : null}
        </div>

        {recordingAvailable === false ? (
          <AutomationNote icon={<AutoIcon.Info size={14} />}>
            {feedQuery.data?.note ?? copy.recordingOff}
          </AutomationNote>
        ) : null}

        {feedQuery.isLoading ? (
          <div className="auto-skel" aria-busy="true">
            {[0, 1, 2].map((index) => (
              <span key={index} className="auto-sk" style={{ height: 80 }} />
            ))}
          </div>
        ) : feedQuery.error ? (
          <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
            {copy.loadError}
          </AutomationNote>
        ) : runs.length === 0 ? (
          emptyState
        ) : (
          <AutomationRunList
            runs={runs}
            canWrite={write.canWrite}
            readOnlyLocked={write.demoReadOnly}
            readOnlyMessage={navDemoRestrictedMessage()}
          />
        )}

        {runs.length > 0 ? (
          <nav className="auto-pager" aria-label={copy.pagerAria}>
            <Button
              tone="ghost"
              className="auto-btn auto-btn--ghost"
              disabled={offset <= 0}
              onClick={() =>
                setSearchParams(setAutomationActivityOffsetParam(searchParams, offset - PAGE_SIZE), {
                  replace: true,
                })
              }
            >
              {copy.previous}
            </Button>
            <Button
              tone="ghost"
              className="auto-btn auto-btn--ghost"
              disabled={feedQuery.data?.hasMore !== true}
              onClick={() =>
                setSearchParams(setAutomationActivityOffsetParam(searchParams, offset + PAGE_SIZE), {
                  replace: true,
                })
              }
            >
              {copy.next}
            </Button>
          </nav>
        ) : null}
        <p className="auto-fine auto-foot">{copy.footer}</p>
      </div>
    </section>
  );
}
