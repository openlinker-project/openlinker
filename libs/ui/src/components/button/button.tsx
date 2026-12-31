import { forwardRef, type ButtonHTMLAttributes, type ReactElement } from 'react';

export type ButtonTone = 'danger' | 'ghost' | 'primary' | 'secondary' | 'text';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `text` is a word in its line that opens something: no box, the font and colour of the text around it. */
  tone?: ButtonTone;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className = '', tone = 'primary', type = 'button', ...props }: ButtonProps,
  ref,
): ReactElement {
  // `text` leaves out `.button`: a page rule that sizes buttons must not stretch a word.
  const classes = [tone === 'text' ? '' : 'button', `button--${tone}`, className]
    .filter(Boolean)
    .join(' ');

  return <button ref={ref} type={type} className={classes} {...props} />;
});
