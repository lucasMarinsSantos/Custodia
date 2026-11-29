// Dicas e avisos por RSS (US-3.13): XML hostil, HTML removido, links só HTTPS
import { NewsService, parseFeed, plainText, randomTip } from '../services/NewsService';
import { SECURITY_TIPS } from '../data/tips';
import { __setFetch } from '../services/SafeHttp';

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>X</title>
<item><title><![CDATA[Falha <b>crítica</b> no navegador]]></title><link>https://exemplo.com/a</link><pubDate>Wed, 25 Nov 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Atualize já&lt;/p&gt; &amp; reinicie</description></item>
<item><title>Link perigoso</title><link>javascript:alert(1)</link></item>
</channel></rss>`;

describe('RSS', () => {
  it('lê RSS 2.0 com texto limpo e data', () => {
    const items = parseFeed(RSS, 'Teste');
    expect(items[0]).toMatchObject({ title: 'Falha crítica no navegador', link: 'https://exemplo.com/a', summary: 'Atualize já & reinicie' });
    expect(items[0].date).toBe('2026-11-25T10:00:00.000Z');
    expect(items[1].link).toBeNull();
  });

  it('lê Atom', () => {
    const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><link href="https://x.com/1"/><updated>2026-11-20T00:00:00Z</updated><summary>s</summary></entry></feed>';
    expect(parseFeed(atom, 'A')[0]).toMatchObject({ title: 'A', link: 'https://x.com/1' });
  });

  it('recusa DTD/entidades (XXE), não-feed e gigante', () => {
    expect(() => parseFeed('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><rss><item><title>&e;</title></item></rss>', 'x')).toThrow('DTD');
    expect(() => parseFeed('<html>oi</html>', 'x')).toThrow('não é um feed');
    expect(() => parseFeed('<rss>' + 'x'.repeat(600 * 1024) + '</rss>', 'x')).toThrow('grande');
  });

  it('feed hostil não congela o app (custo linear)', () => {
    const t0 = Date.now();
    const open = '<rss>' + '<item >'.repeat(70000);
    expect(parseFeed(open.slice(0, 500000), 'X')).toEqual([]);
    const tags = '<rss><item><title>' + '<'.repeat(60000) + '</title></item></rss>';
    expect(parseFeed(tags, 'X')[0].title.length).toBeLessThanOrEqual(200);
    // Item gigante é descartado
    expect(parseFeed('<rss><item><title>' + 'a'.repeat(100000) + '</title></item></rss>', 'X')).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('texto limpo: entidades numéricas e sem controles', () => {
    expect(plainText('&#65;&#x42;\u0000C<script>x</script>')).toBe('AB C x');
  });

  it('busca os feeds configurados e segue mesmo se um falhar', async () => {
    __setFetch((async (url: string) => {
      if (url.includes('quebrado')) return { status: 500, ok: false, headers: { get: () => null }, text: async () => '' } as any;
      return { status: 200, ok: true, headers: { get: () => null }, text: async () => RSS } as any;
    }) as any);
    const r = await NewsService.fetchAll({ enabled: true, feeds: [{ name: 'Bom', url: 'https://bom.com/feed' }, { name: 'Ruim', url: 'https://quebrado.com/feed' }] });
    expect(r.items).toHaveLength(2);
    expect(r.errors[0]).toContain('Ruim');
    expect((await NewsService.fetchAll({ enabled: false, feeds: [] })).items).toEqual([]);
    expect(() => NewsService.validateUrl('http://x.com/feed')).toThrow();
    __setFetch(null);
  });

  it('dica aleatória vem da lista', () => {
    expect(SECURITY_TIPS).toContain(randomTip());
  });
});
