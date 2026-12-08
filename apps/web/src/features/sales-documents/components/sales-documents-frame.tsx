/**
 * SalesDocumentsFrame (#4437)
 *
 * The frame the countries, connections, batches and gifts screens share: the guide, the shared
 * settings `PageLayout` header (back link, eyebrow, title, lead, actions - the same as every other
 * settings page, #4526), then the `sd-root` scope the stylesheet hangs off with the sub-navigation,
 * the content and the toast. The header sits outside `sd-root` so that scope's text-size zoom does
 * not shrink it next to the other settings pages. The market screen draws its own frame because
 * its header carries the view bar.
 *
 * @module features/sales-documents/components
 */
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { PageLayout } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import { GuideButton, PageGuide } from '../../../shared/ui/guide-drawer';
import { useSalesDocumentsGuide } from '../lib/use-sales-documents-guide';
import { CheckGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentsSubNav, type SalesDocumentsSubNavId } from './sales-documents-sub-nav';

const TOAST_MS = 3200;

interface Toast {
  text: string;
  warn: boolean;
  n: number;
}

export interface SalesDocumentsToast {
  say: (text: string, warn?: boolean) => void;
  toast: Toast | null;
}

export function useSalesDocumentsToast(): SalesDocumentsToast {
  const [toast, setToast] = useState<Toast | null>(null);
  const say = useCallback(
    (text: string, warn = false): void => setToast((t) => ({ text, warn, n: (t?.n ?? 0) + 1 })),
    []
  );
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return { say, toast };
}

export interface SalesDocumentsFrameProps {
  /** Where the back line leads; defaults to the settings page. */
  back?: { to: string; label: string };
  title: ReactNode;
  titleClassName?: string;
  lead: string;
  /** Header controls beside the guide button. */
  controls?: ReactNode;
  /** The guide button in the header; only the countries page draws it. */
  withHelp?: boolean;
  subNav?: SalesDocumentsSubNavId;
  toast: SalesDocumentsToast['toast'];
  /** Extra class on the page, e.g. the countries page's `sd-kraje`. */
  className?: string;
  children: ReactNode;
}

export function SalesDocumentsFrame({
  back,
  title,
  titleClassName,
  lead,
  controls,
  withHelp,
  subNav,
  toast,
  className,
  children,
}: SalesDocumentsFrameProps): ReactElement {
  const common = useMessages('sales-documents').perChannel.common;
  const guide = useSalesDocumentsGuide();
  return (
    <PageGuide
      title={guide.title}
      lede={guide.lede}
      sections={guide.sections}
      defaultOpen={guide.defaultOpen}
    >
      <PageLayout
        backTo={{ to: back?.to ?? '/settings', label: back?.label ?? common.settings }}
        eyebrow={common.settings}
        title={titleClassName ? <span className={titleClassName}>{title}</span> : title}
        description={lead}
        actions={
          controls || withHelp ? (
            <span className="page-header__actions--row">
              {controls}
              {withHelp ? <GuideButton label={common.help} /> : null}
            </span>
          ) : undefined
        }
      >
        <div className="sd-root">
          <div className="sd-view">
            <div className={['sd-page', className].filter(Boolean).join(' ')}>
              {subNav ? <SalesDocumentsSubNav current={subNav} /> : null}
              {children}
            </div>
          </div>
          <div role="status" aria-live="polite">
            {toast ? (
              <div
                key={toast.n}
                className={['sd-toast', toast.warn ? 'sd-toast--warn' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                {toast.warn ? <WarningGlyph size={16} /> : <CheckGlyph size={16} />}
                {toast.text}
              </div>
            ) : null}
          </div>
        </div>
      </PageLayout>
    </PageGuide>
  );
}
