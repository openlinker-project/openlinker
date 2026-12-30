/**
 * useRepair
 *
 * Repairs a fault in place: a new login on the platform's own page, new login
 * data in a side panel, or the sales space an account belongs to.
 *
 * @module features/sales-spaces/components
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Button,
  ErrorState,
  FormField,
  Input,
  LoadingState,
  Select,
  SidePanel,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { usePlatforms, type Platform } from '../../../shared/plugins';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  readOAuthReauthReturn,
  useConnectionQuery,
  useOAuthReauth,
  useUpdateConnectionCredentialsMutation,
  type OAuthReauthReturnState,
} from '../../connections';
import type { ConnectionCheck } from '../hooks/use-connection-check';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceActions } from '../hooks/use-sales-spaces-overview';
import type { Account, SalesSpaceView, Trouble } from '../lib/sales-space-view';

export interface Repair {
  repairing: string | null;
  start: (trouble: Trouble) => void;
  /** Why the last login changed nothing. */
  failed: { accountId: string; reason: string } | null;
  panel: ReactElement;
}

interface RepairInput {
  salesSpaces: readonly SalesSpaceView[];
  actions: SalesSpaceActions;
  check: ConnectionCheck;
}

export function useRepair({ salesSpaces, actions, check }: RepairInput): Repair {
  const navigate = useNavigate();
  const location = useLocation();
  const platforms = usePlatforms();
  const { platformName } = useSalesSpaceCopy();
  const { outcome: outcomes } = useMessages('connections').oauthReauth;
  const [homeless, setHomeless] = useState<Account | null>(null);
  const [refused, setRefused] = useState<Trouble | null>(null);
  // Counts the clicks, so a second one after a failed start begins again.
  const [login, setLogin] = useState<{ account: Account; turn: number } | null>(null);
  const [starting, setStarting] = useState(false);

  const failed = useMemo((): Repair['failed'] => {
    const back = readOAuthReauthReturn(location.state);
    const { connectionId: accountId, platformType: type } = (location.state ??
      {}) as Partial<OAuthReauthReturnState>;
    if (!back || !accountId) return null;
    const words = {
      'account-mismatch': outcomes.accountMismatch,
      cancelled: outcomes.cancelled,
      failed: outcomes.failed,
    }[back.outcome];
    return {
      accountId,
      reason: interpolate(words, {
        message: back.message ?? '',
        platform: type ? platformName(type) : '',
      }),
    };
  }, [location.state, outcomes, platformName]);

  return {
    repairing: starting ? login?.account.id ?? null : null,
    failed,
    start: (trouble) => {
      const { account, kind } = trouble;
      const platform = platforms.find((p) => p.platformType === account.platformType);
      if (kind === 'no-sales-space') setHomeless(account);
      else if (platform?.oauthReauth && (kind === 'login' || !platform.CredentialsPanel)) {
        setLogin((old) => ({ account, turn: (old?.turn ?? 0) + 1 }));
      } else if (platform?.setupCard?.tile?.loginFields || platform?.CredentialsPanel) {
        setRefused(trouble);
      }
      // A platform with no form of its own: its data is changed on the connection's page.
      else void navigate(`/connections/${account.id}/edit`);
    },
    panel: (
      <>
        <SalesSpacePicker
          key={homeless?.id}
          account={homeless}
          salesSpaces={salesSpaces}
          onAssign={actions.assign}
          onClose={() => setHomeless(null)}
        />
        <CredentialsRepair
          trouble={refused}
          salesSpaces={salesSpaces}
          check={check}
          onClose={() => setRefused(null)}
        />
        {login && (
          <LoginRepair
            key={login.account.id}
            account={login.account}
            turn={login.turn}
            onStarting={setStarting}
          />
        )}
      </>
    ),
  };
}

/** Leaves for the platform's login page and comes back to this address. */
function LoginRepair({
  account,
  turn,
  onStarting,
}: {
  account: Account;
  turn: number;
  onStarting: (starting: boolean) => void;
}): ReactElement | null {
  const location = useLocation();
  const { showToast } = useToast();
  const login = useOAuthReauth(account, { returnTo: `${location.pathname}${location.search}` });
  const start = useRef(login?.start);
  start.current = login?.start;
  useEffect(() => start.current?.(), [turn]);
  const starting = login?.starting === true;
  useEffect(() => {
    onStarting(starting);
    return () => onStarting(false);
  }, [starting, onStarting]);
  const error = login?.startError;
  useEffect(() => {
    if (error) showToast({ tone: 'error', title: account.name, description: error });
  }, [error, account.name, showToast]);
  return login?.dialog ?? null;
}

interface CredentialsRepairProps {
  trouble: Trouble | null;
  salesSpaces: readonly SalesSpaceView[];
  check: ConnectionCheck;
  onClose: () => void;
}

/** The refused login data, typed again. Saving asks the platform, and only then says it works. */
function CredentialsRepair({
  trouble,
  salesSpaces,
  check,
  onClose,
}: CredentialsRepairProps): ReactElement {
  const { copy, fault, platformName } = useSalesSpaceCopy();
  const { showToast } = useToast();
  const account = trouble?.account;
  const platform = usePlatforms().find((p) => p.platformType === account?.platformType);
  const fields = platform?.setupCard?.tile?.loginFields;
  const update = useUpdateConnectionCredentialsMutation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const formId = useId();
  useEffect(() => {
    setValues({});
    setError('');
  }, [account?.id]);
  const said = trouble && fault(trouble, salesSpaces, true);
  const typed = (key: string): string => values[key]?.trim() ?? '';
  const lastSecret = fields?.filter((f) => f.secret).at(-1)?.key;

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!account || !fields || saving) return;
    if (fields.some((f) => typed(f.key) === '')) {
      setError(copy.faults.fillIn);
      return;
    }
    setSaving(true);
    try {
      await update.mutateAsync({
        connectionId: account.id,
        credentials: Object.fromEntries(fields.map((f) => [f.key, typed(f.key)])),
      });
      const answer = await check.ask(account.id);
      if (answer === 'refused') {
        setError(interpolate(copy.faults.still, { platform: platformName(account.platformType) }));
        return;
      }
      if (answer !== 'ok') {
        const words = answer === 'silent' ? copy.guide.silent : copy.guide.untested;
        setError(interpolate(words, { names: account.name }));
        return;
      }
      check.passed(account.id);
      const fetches = account.trouble?.effects.includes('orders-not-fetched') === true;
      showToast({
        tone: 'success',
        title: copy.page.saved,
        description: interpolate(fetches ? copy.faults.worksAgainOrders : copy.faults.worksAgain, {
          name: account.name,
        }),
      });
      onClose();
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SidePanel
      className="c-panel"
      open={trouble !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={account?.name ?? ''}
      description={account ? platformName(account.platformType) : ''}
      width={440}
      footer={
        fields && (
          <div className="c-row">
            <Button tone="primary" type="submit" form={formId} disabled={saving}>
              {saving ? copy.faults.checking : copy.faults.checkAndSave}
            </Button>
            <Button tone="ghost" onClick={onClose}>
              {copy.faults.cancel}
            </Button>
          </div>
        )
      }
    >
      {said && account && (
        <form id={formId} className="c-form" onSubmit={(event) => void save(event)}>
          <p className="c-warn">
            {`${interpolate(copy.faults.keyPlain, { platform: platformName(account.platformType) })}. ${said.text}`}
          </p>
          {fields ? (
            fields.map((f) => (
              <FormField
                key={f.key}
                name={f.key}
                label={f.label}
                error={error && (f.key === lastSecret || typed(f.key) === '') ? error : undefined}
              >
                <Input
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  value={values[f.key] ?? ''}
                  onChange={(event) => {
                    setValues({ ...values, [f.key]: event.target.value });
                    setError('');
                  }}
                />
              </FormField>
            ))
          ) : (
            <OwnLogin accountId={account.id} Panel={platform?.CredentialsPanel} />
          )}
        </form>
      )}
    </SidePanel>
  );
}

/** A platform with a login page of its own shows its own way there. */
function OwnLogin({
  accountId,
  Panel,
}: {
  accountId: string;
  Panel: Platform['CredentialsPanel'];
}): ReactElement {
  const { loading, error } = useMessages('connections').connectionsListPage;
  const connection = useConnectionQuery(accountId);
  if (connection.error) {
    return (
      <ErrorState title={error.title} message={describeApiError(connection.error, 'connections')} />
    );
  }
  if (!connection.data || !Panel) {
    return <LoadingState title={loading.title} message={loading.message} />;
  }
  return <Panel connection={connection.data} />;
}

interface SalesSpacePickerProps {
  account: Account | null;
  salesSpaces: readonly SalesSpaceView[];
  onAssign: SalesSpaceActions['assign'];
  onClose: () => void;
}

/** Whose account is this? */
function SalesSpacePicker({
  account,
  salesSpaces,
  onAssign,
  onClose,
}: SalesSpacePickerProps): ReactElement {
  const { copy, salesSpaceName } = useSalesSpaceCopy();
  const { showToast } = useToast();
  const [salesSpaceId, setSalesSpaceId] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    const salesSpace = salesSpaces.find((f) => f.id === salesSpaceId);
    if (!account || !salesSpace) {
      setError(copy.faults.whoseMissing);
      return;
    }
    setSaving(true);
    try {
      await onAssign(account.id, salesSpace.id);
      showToast({
        tone: 'success',
        title: copy.page.saved,
        description: interpolate(copy.faults.assigned, {
          name: account.name,
          salesSpace: salesSpaceName(salesSpace),
        }),
      });
      onClose();
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SidePanel
      className="c-panel"
      open={account !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={account?.name ?? ''}
      description={copy.faults.noSalesSpaceText}
      width={440}
      footer={
        <div className="c-row">
          <Button tone="primary" disabled={saving} onClick={() => void save()}>
            {copy.faults.save}
          </Button>
          <Button tone="ghost" onClick={onClose}>
            {copy.faults.cancel}
          </Button>
        </div>
      }
    >
      <form className="c-form" onSubmit={(event) => void save(event)}>
        <p className="c-lead">{copy.faults.whoseHint}</p>
        <FormField name="sales_space" label={copy.faults.whose} error={error || undefined}>
          <Select
            value={salesSpaceId}
            onChange={(event) => {
              setSalesSpaceId(event.target.value);
              setError('');
            }}
          >
            <option value="">{copy.faults.fixSalesSpace}</option>
            {salesSpaces.map((salesSpace) => (
              <option key={salesSpace.id} value={salesSpace.id}>
                {salesSpaceName(salesSpace)}
              </option>
            ))}
          </Select>
        </FormField>
      </form>
    </SidePanel>
  );
}
