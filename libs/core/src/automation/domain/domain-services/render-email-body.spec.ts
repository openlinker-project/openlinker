import { renderEmailBody } from './render-email-body';

describe('renderEmailBody', () => {
  const context = { buyerName: 'Anna <b>K</b>', orderReference: 'SHOP-1' };

  it('should render a text body as before, with no html part', () => {
    expect(renderEmailBody('Hi {buyer.name}', undefined, context)).toEqual({ text: 'Hi Anna <b>K</b>' });
  });

  it('should escape merge values in an html body so a buyer name cannot inject markup', () => {
    const out = renderEmailBody('<p>Hi {buyer.name}, <strong>{order.reference}</strong></p>', 'html', context);
    expect(out.html).toBe('<p>Hi Anna &lt;b&gt;K&lt;/b&gt;, <strong>SHOP-1</strong></p>');
    expect(out.text).toBe('Hi Anna <b>K</b>, SHOP-1');
  });

  it('should strip script from an html body and keep paragraphs and list items as lines', () => {
    const out = renderEmailBody('<p>A</p><script>x()</script><ul><li>one</li><li>two</li></ul>', 'html', {});
    expect(out.html).toBe('<p>A</p><ul><li>one</li><li>two</li></ul>');
    expect(out.text).toBe('A\n- one\n- two');
  });

  it('should keep a link address in the text part', () => {
    const out = renderEmailBody('<p><a href="https://x.pl/t">Track</a></p>', 'html', {});
    expect(out.text).toBe('Track (https://x.pl/t)');
  });
});
