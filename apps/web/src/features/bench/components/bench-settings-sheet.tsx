/**
 * "To stanowisko": this bench's settings (#4359)
 *
 * How the paper comes out (print dialog or kiosk mode), what prints by itself once
 * the box closes, and what the bench sounds like. Everything is saved in THIS
 * browser only (ADR-071): another bench keeps its own. The page cannot detect
 * Chrome's `--kiosk-printing`, so the kiosk card says what it needs instead of
 * claiming to know. The company-wide packing rules are the administrator's.
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { useMessages } from '../../../shared/i18n';
import { usePermission } from '../../../shared/auth/use-permission';
import { Button } from '../../../shared/ui/button';
import { RadioCardGroup } from '../../../shared/ui/radio-card-group';
import { SegmentedControl } from '../../../shared/ui/segmented-control';
import { SidePanel } from '../../../shared/ui/side-panel';
import { Switch } from '../../../shared/ui/switch';
import {
  getBenchSoundMode,
  playScanSound,
  setBenchSoundMode,
  type BenchSoundMode,
} from '../lib/bench-scan-sound';
import { printBlob } from '../lib/bench-print';
import { useBenchSettings, type BenchPrintMode } from '../lib/bench-settings';

export interface BenchSettingsSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function BenchSettingsSheet({ open, onOpenChange }: BenchSettingsSheetProps): ReactElement {
  const copy = useMessages('bench').stage.settings;
  const [settings, update] = useBenchSettings();
  const [sound, setSound] = useState<BenchSoundMode>(getBenchSoundMode);
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null);
  const isAdmin = usePermission('connections:write');

  const setMode = (printMode: BenchPrintMode): void => {
    update({ ...settings, printMode });
  };
  const setAuto = (key: 'label' | 'document' | 'slip', value: boolean): void => {
    update({ ...settings, autoPrint: { ...settings.autoPrint, [key]: value } });
  };
  const printTest = (): void => {
    const page = new Blob(
      [`<!doctype html><title>${copy.testTitle}</title><body style="font:16px sans-serif"><h1>${copy.testTitle}</h1><p>${copy.testBody}</p></body>`],
      { type: 'text/html' }
    );
    setTestResult(printBlob(page) ? 'sent' : 'failed');
  };
  const effect = (key: 'label' | 'document' | 'slip'): string =>
    settings.autoPrint[key]
      ? settings.printMode === 'kiosk'
        ? copy.effect[key].kiosk
        : copy.effect[key].dialog
      : copy.effect[key].off;

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      kicker={copy.kicker}
      description={copy.description}
      closeLabel={copy.done}
      closeIcon={false}
      width={460}
      footer={
        <div className="bench-settings__foot">
          {isAdmin ? (
            <Link className="bench-link" to="/settings/packing">
              {copy.adminLink}
            </Link>
          ) : (
            <small>{copy.sharedRules}</small>
          )}
          <Button
            tone="primary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {copy.done}
          </Button>
        </div>
      }
    >
      <div className="bench-settings" data-testid="bench-settings-sheet">
        <section>
          <h3 className="bench-h">{copy.printHeading}</h3>
          <RadioCardGroup<BenchPrintMode | 'printnode'>
            name="bench-print-mode"
            aria-label={copy.printHeading}
            value={settings.printMode}
            onChange={(value) => {
              if (value !== 'printnode') setMode(value);
            }}
            options={[
              { value: 'dialog', title: copy.mode.dialog.title, description: copy.mode.dialog.body },
              { value: 'kiosk', title: copy.mode.kiosk.title, description: copy.mode.kiosk.body },
              {
                value: 'printnode',
                title: copy.mode.printnode.title,
                description: copy.mode.printnode.body,
                disabled: true,
                disabledReason: copy.mode.printnode.body,
              },
            ]}
          />
          <div className="bench-settings__test">
            <Button tone="secondary" onClick={printTest}>
              {copy.testAction}
            </Button>
            {testResult === null ? null : (
              <small role="status">{testResult === 'sent' ? copy.testSent : copy.testFailed}</small>
            )}
          </div>
        </section>

        <section>
          <h3 className="bench-h">{copy.autoHeading}</h3>
          {(['label', 'document', 'slip'] as const).map((key) => (
            <div key={key} className="bench-settings__auto">
              <Switch
                checked={settings.autoPrint[key]}
                onCheckedChange={(value) => {
                  setAuto(key, value);
                }}
                label={copy.auto[key]}
              />
              <small>{effect(key)}</small>
            </div>
          ))}
        </section>

        <section>
          <h3 className="bench-h">{copy.soundHeading}</h3>
          <SegmentedControl<BenchSoundMode>
            aria-label={copy.soundHeading}
            value={sound}
            onChange={(next) => {
              setSound(next);
              setBenchSoundMode(next);
            }}
            options={[
              { value: 'all', label: copy.sound.all },
              { value: 'errors', label: copy.sound.errors },
              { value: 'off', label: copy.sound.off },
            ]}
          />
          <Button
            tone="secondary"
            onClick={() => {
              playScanSound(sound === 'off' ? 'confirm' : sound === 'all' ? 'closed' : 'wrong-item');
            }}
          >
            {copy.listen}
          </Button>
        </section>
      </div>
    </SidePanel>
  );
}
