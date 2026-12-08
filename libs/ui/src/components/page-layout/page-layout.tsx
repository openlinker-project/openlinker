import type { PropsWithChildren, ReactElement, ReactNode } from 'react';
import { BackLink } from '../back-link/back-link';

interface PageLayoutProps extends PropsWithChildren {
  actions?: ReactNode;
  backTo?: { to: string; label: ReactNode; 'data-testid'?: string };
  description?: ReactNode;
  eyebrow?: string;
  summary?: ReactNode;
  title: ReactNode;
}

export function PageLayout({
  actions,
  backTo,
  children,
  description,
  eyebrow,
  summary,
  title,
}: PageLayoutProps): ReactElement {
  return (
    <section className="page-section page-layout">
      <div className={actions ? 'page-header page-header--split' : 'page-header'}>
        <div className="page-header__content">
          {backTo ? <BackLink to={backTo.to} label={backTo.label} data-testid={backTo['data-testid']} /> : null}
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          <h2 className="page-title">{title}</h2>
          {description ? <p className="page-description">{description}</p> : null}
        </div>

        {actions ? <div className="page-header__actions">{actions}</div> : null}
      </div>

      {summary ? <div className="toolbar page-summary">{summary}</div> : null}
      {children}
    </section>
  );
}
