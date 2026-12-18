import type { ReactElement, ReactNode } from 'react';

/** An inline note: icon plus one paragraph, toned for how much it should worry the reader. */
export function AutomationNote({
  tone = 'neutral',
  icon,
  role,
  children,
}: {
  tone?: 'neutral' | 'warn' | 'err';
  icon: ReactElement;
  role?: 'alert';
  children: ReactNode;
}): ReactElement {
  const cls = ['auto-note', tone === 'warn' ? 'auto-note--warn' : '', tone === 'err' ? 'auto-note--err' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <p className={cls} role={role}>
      {icon}
      <span>{children}</span>
    </p>
  );
}
