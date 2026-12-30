/**
 * ShopProductLinksPanel (#4729)
 *
 * Connection detail, "Products in the shop": check which products a shop already has,
 * see what they match in the catalogue and link them, so OpenLinker updates them instead
 * of adding them a second time.
 *
 * The check and "link all" run in the background. The panel follows them, and the rows
 * appear when the operator can act on them.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  TimeDisplay,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess, type WriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, renderRich, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { useDemoMode } from '../../system';
import type { ShopProductLinkOverview } from '../api/connections.types';
import { useShopProductLinkAction } from '../hooks/use-shop-product-link-action';
import { useShopProductLinksQuery } from '../hooks/use-shop-product-links-query';
import { ShopProductLinksTable } from './shop-product-links-table';

export function ShopProductLinksPanel({ connectionId }: { connectionId: string }): ReactElement {
  const copy = useMessages('connections').shopProductLinks;
  const query = useShopProductLinksQuery(connectionId);

  return (
    <section className="connection-card shop-product-links" data-testid="shop-product-links-panel">
      <header className="connection-card__head">
        <h3>{copy.title}</h3>
      </header>
      <p className="muted-text">{copy.description}</p>
      {query.isLoading ? (
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      ) : null}
      {query.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(query.error, 'connections')}
          action={
            <Button tone="secondary" onClick={() => void query.refetch()}>
              {copy.retry}
            </Button>
          }
        />
      ) : null}
      {query.data ? <PanelBody connectionId={connectionId} overview={query.data} /> : null}
    </section>
  );
}

function PanelBody({
  connectionId,
  overview: { blocker, check, counts },
}: {
  connectionId: string;
  overview: ShopProductLinkOverview;
}): ReactElement {
  const copy = useMessages('connections').shopProductLinks;
  const { showToast } = useToast();
  const write = useWriteAccess('listings:write', useDemoMode());
  const start = useShopProductLinkAction<{ resume: boolean }>(connectionId, (api, input) =>
    api.startShopProductCheck(connectionId, input)
  );

  function startCheck(resume: boolean): void {
    start.mutate(
      { resume },
      {
        onError: (error) =>
          showToast({ tone: 'error', description: describeApiError(error, 'connections') }),
      }
    );
  }
  const startButton = (label: string, resume: boolean, tone: 'primary' | 'secondary'): ReactNode =>
    write.visible ? (
      <Button
        tone={tone}
        disabled={write.demoReadOnly || start.isPending}
        onClick={() => startCheck(resume)}
      >
        {label}
      </Button>
    ) : null;

  if (blocker !== null) {
    return (
      <p>
        {renderRich(blocker === 'no-master-catalogue' ? copy.needsCatalog : copy.notSupported, {
          link: (text) => <Link to={`/connections/${connectionId}/edit`}>{text}</Link>,
        })}
      </p>
    );
  }
  if (check === null) {
    return (
      <EmptyState
        title={copy.neverCheckedTitle}
        message={copy.neverCheckedBody}
        action={startButton(copy.start, false, 'primary')}
      />
    );
  }
  if (check.failedAt !== null) {
    return (
      <Alert
        tone="warning"
        title={check.phase === 'linking' ? copy.linkingStoppedTitle : copy.stoppedTitle}
        action={
          <div className="button-group">
            {startButton(copy.resume, true, 'primary')}
            {startButton(copy.startAgain, false, 'secondary')}
          </div>
        }
      >
        {renderRich(copy.stoppedBody, {
          link: (text) => <Link to={`/connections/${connectionId}?tab=health`}>{text}</Link>,
        })}
      </Alert>
    );
  }
  if (check.phase !== 'ready') {
    return <Progress check={check} waiting={counts.suggested} />;
  }
  return (
    <>
      <div className="shop-product-links__bar">
        <span className="muted-text">
          {renderRich(copy.lastCheck, {
            when: () => <TimeDisplay iso={check.finishedAt ?? check.startedAt} />,
          })}
        </span>
        <div className="button-group">
          {startButton(copy.startAgain, false, 'secondary')}
          <LinkAllButton connectionId={connectionId} suggested={counts.suggested} write={write} />
        </div>
      </div>
      <ShopProductLinksTable
        connectionId={connectionId}
        checkId={check.checkId}
        counts={counts}
        write={write}
      />
    </>
  );
}

function Progress({
  check,
  waiting,
}: {
  check: NonNullable<ShopProductLinkOverview['check']>;
  waiting: number;
}): ReactElement {
  const copy = useMessages('connections').shopProductLinks;
  const format = useFormat();
  const plural = usePlural();
  const progress = {
    reading: plural(check.readCount, copy.reading, { n: format.number(check.readCount) }),
    comparing: copy.comparing,
    linking: plural(waiting, copy.linking, { n: format.number(waiting) }),
    ready: '',
  }[check.phase];

  return (
    <LoadingState
      title={check.phase === 'linking' ? copy.linkingTitle : copy.checkingTitle}
      message={`${progress} ${copy.leaveHint}`}
    />
  );
}

function LinkAllButton({
  connectionId,
  suggested,
  write,
}: {
  connectionId: string;
  suggested: number;
  write: WriteAccess;
}): ReactElement | null {
  const copy = useMessages('connections').shopProductLinks;
  const format = useFormat();
  const plural = usePlural();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const linkAll = useShopProductLinkAction(connectionId, (api) =>
    api.approveAllShopProductLinks(connectionId)
  );

  if (suggested === 0 || !write.visible) {
    return null;
  }
  const n = format.number(suggested);
  return (
    <>
      <Button disabled={write.demoReadOnly} onClick={() => setOpen(true)}>
        {interpolate(copy.linkAll, { n })}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={plural(suggested, copy.linkAllTitle, { n })}
        description={copy.linkEffect}
        confirmLabel={copy.link}
        isConfirming={linkAll.isPending}
        onConfirm={() =>
          linkAll.mutate(undefined, {
            onSuccess: () => setOpen(false),
            onError: (error) =>
              showToast({ tone: 'error', description: describeApiError(error, 'connections') }),
          })
        }
      />
    </>
  );
}
