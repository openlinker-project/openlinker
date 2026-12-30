/**
 * What a full refresh is and which keys do it (#4466)
 *
 * The fallback for a browser that keeps showing the old build; the "Refresh"
 * button already goes past the cache. Chrome, Edge and Firefox document their
 * shortcut. Opera leaves Ctrl+Shift+R unbound, hence its own row.
 *
 * @module app/new-version
 */
import type { ReactElement } from 'react';
import { IconWithOnHoverPopoverTooltip, InfoIcon, PopoverCard, SyncIcon } from '@openlinker/ui';
import { useMessages } from '../../shared/i18n';

const MAIN_BROWSERS = 'Chrome, Edge, Firefox';

export function FullRefreshHelp(): ReactElement {
  const copy = useMessages('app').newVersion.fullRefresh;
  const shortcuts = [
    { browsers: MAIN_BROWSERS, system: copy.windowsAndLinux, keys: ['Ctrl', 'Shift', 'R'] },
    { browsers: 'Opera', system: 'Windows', keys: ['Ctrl', 'F5'] },
    { browsers: MAIN_BROWSERS, system: 'Mac', keys: ['Cmd', 'Shift', 'R'] },
    { browsers: 'Safari', system: 'Mac', keys: ['Option', 'Cmd', 'R'] },
  ];
  return (
    <IconWithOnHoverPopoverTooltip
      icon={<InfoIcon />}
      label={copy.label}
      width={340}
      className="new-version__help"
    >
      <PopoverCard
        icon={<SyncIcon />}
        title={copy.title}
        summary={copy.summary}
        footer={copy.saveFirst}
      >
        <dl className="refresh-keys">
          {shortcuts.map(({ browsers, system, keys }) => (
            <div key={`${browsers} ${system}`}>
              <dt>
                <b>{browsers}</b>
                <span>{system}</span>
              </dt>
              <dd>
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            </div>
          ))}
          <div>
            <dt>
              <b>{copy.phone}</b>
            </dt>
            <dd>{copy.phoneHint}</dd>
          </div>
        </dl>
      </PopoverCard>
    </IconWithOnHoverPopoverTooltip>
  );
}
