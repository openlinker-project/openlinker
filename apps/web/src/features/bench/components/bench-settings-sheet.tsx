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
import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { usePermission } from '../../../shared/auth/use-permission';
import {
  getBenchSoundMode,
  playScanSound,
  setBenchSoundMode,
  type BenchSoundMode,
} from '../lib/bench-scan-sound';
import { printBlob } from '../lib/bench-print';
import { useBenchSettings, type BenchPrintMode } from '../lib/bench-settings';
import { BenchIcon } from './bench-icons';

export interface BenchSettingsSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type AutoKey = 'label' | 'document' | 'slip';
const AUTO_ICON = { label: BenchIcon.Label, document: BenchIcon.Note, slip: BenchIcon.Gift } as const;

export function BenchSettingsSheet({
  open,
  onOpenChange,
}: BenchSettingsSheetProps): ReactElement | null {
  const copy = useMessages('bench').stage.settings;
  const [settings, update] = useBenchSettings();
  const [sound, setSound] = useState<BenchSoundMode>(getBenchSoundMode);
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null);
  const isAdmin = usePermission('connections:write');

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);
  if (!open) return null;

  const setAuto = (key: AutoKey, value: boolean): void => {
    update({ ...settings, autoPrint: { ...settings.autoPrint, [key]: value } });
  };
  const printTest = (): void => {
    const page = new Blob(
      [`<!doctype html><title>${copy.testTitle}</title><body style="font:16px sans-serif"><h1>${copy.testTitle}</h1><p>${copy.testBody}</p></body>`],
      { type: 'text/html' }
    );
    setTestResult(printBlob(page) ? 'sent' : 'failed');
  };
  const on = (['label', 'document', 'slip'] as const).filter((key) => settings.autoPrint[key]);
  const names = on.map((key) => copy.auto[key].toLowerCase()).join(copy.and);
  const effect =
    on.length === 0
      ? copy.effectNone
      : interpolate(settings.printMode === 'dialog' ? copy.effectDialog : copy.effectKiosk, {
          names,
        });
  const modes = [
    { value: 'dialog', title: copy.mode.dialog.title, body: copy.mode.dialog.body, tag: null },
    { value: 'kiosk', title: copy.mode.kiosk.title, body: copy.mode.kiosk.body, tag: null },
    { value: 'printnode', title: copy.mode.printnode.title, body: copy.mode.printnode.body, tag: 'v2' },
  ] as const;

  return createPortal(
    <div
      className="bench-scrim bench-scrim--confirm"
      onClick={() => {
        onOpenChange(false);
      }}
    >
      <div
        className="bench-dialog bench-set"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bench-set-title"
        data-testid="bench-settings-sheet"
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <header className="bench-set__head">
          <span className="bench-set__ic" aria-hidden="true">
            <BenchIcon.Box size={18} />
          </span>
          <div>
            <h2 id="bench-set-title">{copy.title}</h2>
            <p>{copy.note}</p>
          </div>
          <button
            type="button"
            className="bench-icon-btn"
            onClick={() => {
              onOpenChange(false);
            }}
            aria-label={copy.done}
          >
            <BenchIcon.X size={18} />
          </button>
        </header>

        <section className="bench-set__sec" aria-labelledby="bench-set-print">
          <h3 id="bench-set-print">{copy.printHeading}</h3>
          <div className="bench-set__modes" role="radiogroup" aria-labelledby="bench-set-print">
            {modes.map((mode) => (
              <button
                key={mode.value}
                type="button"
                role="radio"
                aria-checked={settings.printMode === mode.value}
                className={`bench-set__mode bench-set__mode--${mode.value}`}
                disabled={mode.value === 'printnode'}
                onClick={() => {
                  if (mode.value !== 'printnode') {
                    update({ ...settings, printMode: mode.value as BenchPrintMode });
                    setTestResult(null);
                  }
                }}
              >
                <span className="bench-set__pic" aria-hidden="true">
                  {mode.value === 'dialog' ? (
                    <span className="bench-pic-dialog">
                      <i />
                      <i />
                      <b />
                    </span>
                  ) : mode.value === 'kiosk' ? (
                    <span className="bench-pic-printer">
                      <i />
                      <b />
                    </span>
                  ) : (
                    <span className="bench-pic-net">
                      <i />
                      <i />
                      <b />
                    </span>
                  )}
                </span>
                <b>
                  {mode.title}
                  {mode.tag === null ? null : <em>{mode.tag}</em>}
                </b>
                <small>{mode.body}</small>
              </button>
            ))}
          </div>
          <div className="bench-set__test">
            <button type="button" className="bench-btn bench-btn--quiet" onClick={printTest}>
              <BenchIcon.Printer size={15} />
              {copy.testAction}
            </button>
            <span aria-live="polite">
              {testResult === null ? null : (
                <span className="bench-set__res">
                  {testResult === 'sent' ? <BenchIcon.Check size={14} /> : null}
                  {testResult === 'sent' ? copy.testSent : copy.testFailed}
                </span>
              )}
            </span>
          </div>
        </section>

        <section className="bench-set__sec" aria-labelledby="bench-set-auto">
          <h3 id="bench-set-auto">{copy.autoHeading}</h3>
          <div className="bench-set__autos">
            {(['label', 'document', 'slip'] as const).map((key) => {
              const Icon = AUTO_ICON[key];
              const value = settings.autoPrint[key];
              return (
                <button
                  key={key}
                  type="button"
                  role="switch"
                  aria-checked={value}
                  className="bench-set__auto"
                  onClick={() => {
                    setAuto(key, !value);
                  }}
                >
                  <Icon size={16} />
                  <span>{copy.auto[key]}</span>
                  <span className="bench-set__sw" aria-hidden="true">
                    <i />
                  </span>
                </button>
              );
            })}
          </div>
          <p className="bench-set__effect">{effect}</p>
        </section>

        <section className="bench-set__sec" aria-labelledby="bench-set-sound">
          <h3 id="bench-set-sound">{copy.soundHeading}</h3>
          <div className="bench-set__sound">
            <span className="bench-hseg bench-hseg--fill" role="radiogroup" aria-labelledby="bench-set-sound">
              {(
                [
                  ['all', copy.sound.all],
                  ['errors', copy.sound.errors],
                  ['off', copy.sound.off],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={sound === value}
                  aria-pressed={sound === value}
                  onClick={() => {
                    setSound(value);
                    setBenchSoundMode(value);
                  }}
                >
                  {label}
                </button>
              ))}
            </span>
            <button
              type="button"
              className="bench-btn bench-btn--ghost"
              disabled={sound === 'off'}
              onClick={() => {
                playScanSound(sound === 'all' ? 'closed' : 'wrong-item');
              }}
            >
              <BenchIcon.Volume size={15} />
              {copy.listen}
            </button>
          </div>
        </section>

        <footer className="bench-set__foot">
          <small>
            {isAdmin ? (
              <Link
                className="bench-link"
                to="/settings/packing"
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                {copy.adminLink}
              </Link>
            ) : (
              copy.sharedRules
            )}
          </small>
          <button
            type="button"
            className="bench-btn bench-btn--primary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {copy.done}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
