import * as RadixToast from '@radix-ui/react-toast';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
  type ReactElement,
} from 'react';
import type { AlertTone } from '@openlinker/ui';
import { useMessages } from '../i18n/use-messages';
import { interpolate } from '../i18n/interpolate';

export interface ToastAction {
  label: string;
  /**
   * Returning a promise keeps the toast open with the action disabled and a
   * spinner shown until it settles, so a slow action (e.g. a lookup before
   * navigating, #4516) gives feedback and cannot be clicked twice.
   */
  onClick: () => void | Promise<unknown>;
  /** A small icon drawn before the label. Decorative: the label names the action. */
  icon?: ReactNode;
}

interface Toast {
  action?: ToastAction;
  actionPending?: boolean;
  description: string;
  durationMs: number;
  id: number;
  testId?: string;
  title?: string;
  tone: AlertTone;
  variant?: ToastVariant;
}

/**
 * `inverse` is a dark pill that drops in under the topbar and carries no
 * dismiss button: the release center's confirmation toast (ADR-086). Every
 * `bench` is the pack bench's done toast: the same dark pill, centred at the bottom of the
 * screen and rising in (the mockup's `b7-toast`), with the action as an underlined link.
 * Every other caller keeps the default tone-accented card in the corner.
 */
export type ToastVariant = 'inverse' | 'bench';

interface ShowToastOptions {
  /** An inline action (e.g. "Undo") rendered alongside the dismiss button (#3148). */
  action?: ToastAction;
  description: string;
  durationMs?: number;
  /** Test-introspection hook: lands on the toast root as `data-testid`. */
  testId?: string;
  title?: string;
  tone?: AlertTone;
  variant?: ToastVariant;
}

interface ToastContextValue {
  showToast: (options: ShowToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// In vitest happy-dom runs, Radix's auto-dismiss setTimeout can outlive the
// test if the toast is still mounted at teardown. Test env caps duration at
// the max int32 (~24.8 days) — the largest value Node's setTimeout accepts
// without coercion. Combined with `afterEach(cleanup)` in `test/setup.ts`,
// this guarantees neither the duration timer nor Radix's announce timer
// (`@radix-ui/react-toast/dist/index.mjs:477`) leaks past a test file.
// Production / dev behaviour is unchanged at the configured `durationMs`.
const IS_TEST_ENV = import.meta.env.MODE === 'test';
const TEST_ENV_DURATION_MS = 2_147_483_647;

export function ToastProvider({ children }: PropsWithChildren): ReactElement {
  const copy = useMessages('ui').toast;
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextIdRef = useRef(0);

  const removeToast = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ action, description, durationMs = 4000, testId, title, tone = 'info', variant }: ShowToastOptions) => {
      const id = nextIdRef.current++;
      const effectiveDurationMs = IS_TEST_ENV ? TEST_ENV_DURATION_MS : durationMs;
      setToasts((current) => [
        ...current,
        { action, description, durationMs: effectiveDurationMs, id, testId, title, tone, variant },
      ]);
    },
    [],
  );

  const value = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {/* swipeDirection assumes LTR. Revisit when/if OpenLinker ships an RTL locale. */}
      <RadixToast.Provider swipeDirection="right" label={copy.announcement}>
        {children}
        {toasts.map((toast) => (
          <RadixToast.Root
            key={toast.id}
            className={`toast toast--${toast.tone}${toast.variant ? ` toast--${toast.variant}` : ''}`}
            data-testid={toast.testId}
            duration={toast.durationMs}
            onOpenChange={(open) => {
              if (!open) removeToast(toast.id);
            }}
          >
            <div className="toast__content">
              {toast.title ? (
                <RadixToast.Title className="toast__title">{toast.title}</RadixToast.Title>
              ) : null}
              <RadixToast.Description className="toast__description">
                {toast.description}
              </RadixToast.Description>
            </div>
            <div className="toast__controls">
              {toast.action ? (
                <RadixToast.Action asChild altText={toast.action.label}>
                  <button
                    type="button"
                    className="toast__action"
                    disabled={toast.actionPending}
                    aria-busy={toast.actionPending || undefined}
                    onClick={(event) => {
                      const result = toast.action?.onClick();
                      if (!(result instanceof Promise)) {
                        removeToast(toast.id);
                        return;
                      }
                      // Stops Radix closing the toast so the pending state stays visible.
                      event.preventDefault();
                      setToasts((current) =>
                        current.map((t) => (t.id === toast.id ? { ...t, actionPending: true } : t)),
                      );
                      const done = (): void => removeToast(toast.id);
                      void result.then(done, done);
                    }}
                  >
                    {toast.actionPending ? (
                      <span className="button__spinner" aria-hidden="true" />
                    ) : toast.action.icon ? (
                      <>{toast.action.icon} </>
                    ) : null}
                    {toast.action.label}
                  </button>
                </RadixToast.Action>
              ) : null}
              {toast.variant === 'inverse' || toast.variant === 'bench' ? null : (
                <RadixToast.Close
                  aria-label={interpolate(copy.dismissNamed, {
                    title: toast.title ?? copy.notification,
                  })}
                  className="toast__dismiss"
                >
                  <span aria-hidden="true">&times;</span>
                  <span className="sr-only">{copy.dismiss}</span>
                </RadixToast.Close>
              )}
            </div>
          </RadixToast.Root>
        ))}
        {/* Radix fills in `{hotkey}` itself. */}
        <RadixToast.Viewport className="toast-region" label={copy.region} />
      </RadixToast.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);

  if (context === null) {
    throw new Error('useToast must be used within a ToastProvider');
  }

  return context;
}
