/**
 * Return receive screen (#4624 E3)
 *
 * Receiving a returned parcel: pick or scan it, check each unit, see where every
 * unit goes, close it. Closing writes the plan; the closed line offers an undo
 * for a few seconds before anything is written, because a stock write cannot
 * be taken back. Opening another parcel writes the pending one at once.
 *
 * The open parcel lives in the URL (`?return=`), so a reload or a shared link
 * reopens it.
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorState, LoadingState } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { interpolate, useMessages } from '../../../../shared/i18n';
import { useToast } from '../../../../shared/ui/toast-provider';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import type {
  ReturnReceiveApi,
  ReturnReceiveView,
  ReturnRestockRefusal,
} from '../../api/return-receive.api';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../../../shared/auth/use-session';
import {
  planReceiveWrites,
  type ReceiveUnitDecision,
  type ReceiveWrite,
} from '../../lib/receive-plan';
import { groupReceivedUnits } from '../../lib/receive-plan';
import { ReceiveInspect } from './receive-inspect';
import { ReceiveScan, type ClosedParcel } from './receive-scan';
import { ReceiveSummary } from './receive-summary';
import { ReceiveSwitcher } from './receive-switcher';
import { ReceiveUnknown } from './receive-unknown';

/** How long the closed line offers an undo before the writes go out. */
export const RECEIVE_UNDO_MS = 8000;

const keys = {
  queue: ['returns', 'receive-queue'] as const,
  view: (id: string) => ['returns', 'receive-view', id] as const,
};

interface PendingClose {
  view: ReturnReceiveView;
  decisions: ReceiveUnitDecision[];
  notes: Record<string, string>;
  timer: ReturnType<typeof setTimeout>;
}

export function ReturnReceiveScreen(): ReactElement {
  const copy = useMessages('return-receive');
  const apiClient = useApiClient();
  const api = apiClient.returnReceive;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { session } = useSession();
  // A packer cannot open the return page; the warning then says who settles it.
  const canOpenReturn = session.user?.permissions.includes('orders:read') === true;
  const reasons = useMessages('returns').restockBlocked.reasons as Record<string, string>;
  const returnId = params.get('return');

  const queue = useQuery({ queryKey: keys.queue, queryFn: () => api.queue() });
  const view = useQuery({
    queryKey: keys.view(returnId ?? ''),
    queryFn: () => api.view(returnId ?? ''),
    enabled: returnId !== null,
  });

  const [step, setStep] = useState<'inspect' | 'summary'>('inspect');
  // #4624 E5: a parcel on no list, matched to its order before it opens.
  const [unknown, setUnknown] = useState(false);
  const [decisions, setDecisions] = useState<{
    decisions: ReceiveUnitDecision[];
    notes: Record<string, string>;
  } | null>(null);
  const [closed, setClosed] = useState<ClosedParcel | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [photoCounts, setPhotoCounts] = useState<Record<string, number>>({});
  const pending = useRef<PendingClose | null>(null);

  const commit = useCallback(
    async (p: PendingClose): Promise<void> => {
      clearTimeout(p.timer);
      if (pending.current === p) pending.current = null;
      try {
        const refusals = await runWrites(
          api,
          p.view.returnId,
          planReceiveWrites(p.decisions),
          p.notes
        );
        if (refusals.length > 0) {
          // A refused restock is not an error of the close: the units are recorded,
          // the stock did not move, and the operator settles it on the return page.
          showToast({
            tone: 'warning',
            description: interpolate(
              canOpenReturn ? copy.closed.blocked : copy.closed.blockedPacker,
              {
                id: p.view.displayNumber,
                count: refusals.reduce((n, r) => n + r.quantity, 0),
                cause:
                  refusals[0]?.detail ??
                  reasons[refusals[0]?.reason ?? ''] ??
                  refusals[0]?.reason ??
                  '',
              }
            ),
            ...(canOpenReturn
              ? {
                  action: {
                    label: copy.closed.openReturn,
                    onClick: () => navigate(`/returns/${p.view.returnId}`),
                  },
                }
              : {}),
            testId: 'receive-restock-blocked',
          });
        }
      } catch (error) {
        showToast({
          tone: 'error',
          description: interpolate(copy.closed.error, {
            id: p.view.displayNumber,
            message: describeApiError(error, 'returns'),
          }),
        });
      } finally {
        void queryClient.invalidateQueries({ queryKey: ['returns'] });
      }
    },
    [
      api,
      canOpenReturn,
      copy.closed.blocked,
      copy.closed.blockedPacker,
      copy.closed.error,
      copy.closed.openReturn,
      navigate,
      queryClient,
      reasons,
      showToast,
    ]
  );

  const flush = useCallback((): void => {
    if (pending.current) void commit(pending.current);
  }, [commit]);

  // Leaving the screen writes a pending close rather than dropping it.
  useEffect(() => () => flush(), [flush]);

  const open = (id: string | null): void => {
    flush();
    setClosed(null);
    setScanError(null);
    setStep('inspect');
    setDecisions(null);
    setPhotoCounts({});
    setParams(id === null ? {} : { return: id });
  };

  const lookup = useMutation({
    mutationFn: (code: string) => api.lookup(code),
    onSuccess: (matches, code) => {
      if (matches.length === 0) setScanError(interpolate(copy.scan.noMatch, { code }));
      else open(matches[0].returnId);
    },
    onError: (error) =>
      setScanError(interpolate(copy.scan.error, { message: describeApiError(error, 'returns') })),
  });

  const photo = useMutation({
    mutationFn: ({ lineId, file }: { lineId: string; file: File }) =>
      api.addPhoto(returnId ?? '', lineId, file),
    onSuccess: (_id, { lineId }) =>
      setPhotoCounts((c) => ({ ...c, [lineId]: (c[lineId] ?? 0) + 1 })),
    onError: (error) =>
      showToast({
        tone: 'error',
        description: interpolate(copy.photo.failed, {
          message: describeApiError(error, 'returns'),
        }),
      }),
  });

  const addLine = useMutation({
    mutationFn: (input: { name: string }) =>
      api.addLine(returnId ?? '', { quantity: 1, name: input.name }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: keys.view(returnId ?? '') }),
    onError: (error) =>
      showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
  });

  const close = (): void => {
    if (!view.data || !decisions) return;
    const p: PendingClose = {
      view: view.data,
      ...decisions,
      timer: setTimeout(() => void commit(p), RECEIVE_UNDO_MS),
    };
    pending.current = p;
    const stock = groupReceivedUnits(decisions.decisions)
      .filter((g) => g.shelf === 'stock')
      .reduce((n, g) => n + g.quantity, 0);
    const aside = groupReceivedUnits(decisions.decisions)
      .filter((g) => g.shelf !== 'stock' && g.shelf !== 'dispose')
      .reduce((n, g) => n + g.quantity, 0);
    setClosed({
      displayNumber: view.data.displayNumber,
      facts: [
        stock > 0 ? interpolate(copy.closed.factStock, { count: stock }) : null,
        aside > 0 ? interpolate(copy.closed.factAside, { count: aside }) : null,
      ].filter((f): f is string => f !== null),
      onUndo: () => {
        clearTimeout(p.timer);
        pending.current = null;
        setClosed(null);
        setParams({ return: p.view.returnId });
        setStep('summary');
      },
    });
    setParams({});
  };

  const queueItems = (queue.data ?? []).filter(
    (p) => p.returnId !== pending.current?.view.returnId
  );
  const current =
    returnId === null ? null : view.data ?? queueItems.find((p) => p.returnId === returnId) ?? null;

  return (
    <div className="rv rv--receive">
      <ReceiveSwitcher
        queue={queueItems}
        current={current}
        onPick={open}
        onUnknown={() => {
          open(null);
          setUnknown(true);
        }}
      />
      {queue.isError ? (
        <ErrorState
          title={copy.page.title}
          message={interpolate(copy.page.loadError, {
            message: describeApiError(queue.error, 'returns'),
          })}
        />
      ) : null}
      {returnId === null && unknown ? (
        <ReceiveUnknown
          onRecorded={(id) => {
            setUnknown(false);
            void queryClient.invalidateQueries({ queryKey: ['returns'] });
            open(id);
          }}
          onBack={() => setUnknown(false)}
        />
      ) : returnId === null ? (
        <ReceiveScan
          closed={closed}
          next={queueItems[0] ?? null}
          error={scanError}
          pending={lookup.isPending}
          onScan={(code) => lookup.mutate(code)}
          onPick={open}
        />
      ) : view.isPending ? (
        <LoadingState title={copy.page.title} message={copy.page.loading} />
      ) : view.isError ? (
        <ErrorState
          title={copy.page.title}
          message={interpolate(copy.page.loadError, {
            message: describeApiError(view.error, 'returns'),
          })}
        />
      ) : step === 'summary' && decisions ? (
        <ReceiveSummary
          view={view.data}
          decisions={decisions.decisions}
          pending={false}
          onBack={() => setStep('inspect')}
          onClose={close}
        />
      ) : (
        <ReceiveInspect
          key={view.data.returnId}
          view={view.data}
          initial={decisions ?? undefined}
          photoCounts={photoCounts}
          onAddPhoto={(lineId, file) => photo.mutate({ lineId, file })}
          onAddLine={(input) => addLine.mutate(input)}
          onFinish={(d, notes) => {
            setDecisions({ decisions: d, notes });
            setStep('summary');
          }}
        />
      )}
    </div>
  );
}

/** One write at a time, in plan order: the server checks each against the last. */
async function runWrites(
  api: ReturnReceiveApi,
  returnId: string,
  writes: ReceiveWrite[],
  notes: Record<string, string>
): Promise<ReturnRestockRefusal[]> {
  const noted = new Set<string>();
  const refusals: ReturnRestockRefusal[] = [];
  for (const w of writes) {
    switch (w.kind) {
      case 'advise-extra':
        await api.adviseExtra(returnId, w.lineId, { quantity: w.quantity });
        break;
      case 'receive': {
        const note = noted.has(w.lineId) ? undefined : notes[w.lineId]?.trim() || undefined;
        noted.add(w.lineId);
        await api.receive(returnId, w.lineId, {
          quantity: w.quantity,
          condition: w.condition,
          ...(note ? { note } : {}),
        });
        break;
      }
      case 'dispose': {
        const refused = await api.dispose(returnId, w.lineId, {
          quantity: w.quantity,
          disposition: w.disposition,
          ...(w.returnedVariantIds ? { returnedVariantIds: w.returnedVariantIds } : {}),
        });
        if (refused) refusals.push(refused);
        break;
      }
      case 'set-aside':
        await api.setAside(returnId, w.lineId, { quantity: w.quantity, reason: w.reason });
        break;
    }
  }
  return refusals;
}
