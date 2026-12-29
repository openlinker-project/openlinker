import { describe, expect, it } from 'vitest';
import { appendMergeField, emailBodyHasText, emailBodySnippet, renderEmailPreview, textToEditorHtml } from './email-body';

describe('email body (#4472)', () => {
  it('should open a text body as paragraphs and escape markup', () => {
    expect(textToEditorHtml('Hi <b>\nline\n\nBye')).toBe('<p>Hi &lt;b&gt;<br>line</p><p>Bye</p>');
    expect(textToEditorHtml('  ')).toBe('');
  });

  it('should read an empty paragraph as no text', () => {
    expect(emailBodyHasText('<p></p>')).toBe(false);
    expect(emailBodyHasText('<p>&nbsp;</p>')).toBe(false);
    expect(emailBodyHasText('<p>Hi</p>')).toBe(true);
  });

  it('should fill every merge field in the preview and keep unknown ones', () => {
    expect(renderEmailPreview('{order.reference} {rule.name} {foo}')).toBe('SHOP-4821 Rule {foo}');
  });

  it('should append a field inside the last paragraph', () => {
    expect(appendMergeField('<p>Hi</p>', '{buyer.name}')).toBe('<p>Hi {buyer.name}</p>');
    expect(appendMergeField('', '{buyer.name}')).toBe('<p>{buyer.name}</p>');
  });

  it('should summarise the body as one plain line', () => {
    expect(emailBodySnippet('<p>Hello <strong>you</strong>,</p><p>bye &amp; thanks</p>')).toBe('Hello you, bye & thanks');
    expect(emailBodySnippet('<p>abcdefghij</p>', 5)).toBe('abcd…');
  });
});
