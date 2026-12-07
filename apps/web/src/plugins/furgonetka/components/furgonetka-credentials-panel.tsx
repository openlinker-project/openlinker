/**
 * Furgonetka Credentials Panel (#4501)
 *
 * Furgonetka authorizes OpenLinker by OAuth, so there is nothing to type or
 * rotate here: the panel says whether the account is authorized and offers to
 * sign in again through the setup flow (`?reauth=`), which rotates the stored
 * tokens on this connection. No stored value is ever shown.
 *
 * @module plugins/furgonetka/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import type { Connection } from '../../../features/connections';
import { useDemoMode } from '../../../features/system';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { useFurgonetkaMessages } from '../messages';

export function FurgonetkaCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const copy = useFurgonetkaMessages().credentials;
  const write = useWriteAccess('connections:write', useDemoMode());
  const authorized = connection.credentialsStored !== false && connection.status !== 'needs_reauth';

  return (
    <>
      <FormField label={copy.label} name="credentials" description={copy.description}>
        <Input value={authorized ? copy.authorized : copy.missing} disabled />
      </FormField>
      {write.canWrite ? (
        <div className="form-actions">
          <Link
            className="button button--secondary"
            to={`/connections/new/furgonetka?reauth=${encodeURIComponent(connection.id)}`}
          >
            {copy.reauthorize}
          </Link>
        </div>
      ) : null}
    </>
  );
}
