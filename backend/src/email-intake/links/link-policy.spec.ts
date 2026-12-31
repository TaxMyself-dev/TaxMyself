import {
  chooseDeterministically,
  classifyDiscoveredLink,
  extractDocumentLinks,
  publicLink,
} from './link-policy';
import { publicAddress } from './link-network';
jest.mock('../../ai-quota/openai-fetch',()=>({createQuotaFetch:()=> (...args:Parameters<typeof fetch>)=>global.fetch(...args)}));
import { LinkSelector } from './link-selector';
import { LinkDownloader, staticCandidates } from './link-downloader.service';
import { LinkNetwork } from './link-network';
import * as dns from 'dns/promises';
import * as https from 'https';

describe('destination DNS validation', () => {
  afterEach(() => jest.restoreAllMocks());
  it('blocks DNS rebinding/mixed public-private answers before opening a socket', async () => {
    const lookup = jest.spyOn(dns, 'lookup').mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ] as any);
    await expect(
      new LinkNetwork().address('https://docs.example.org/file'),
    ).rejects.toMatchObject({ code: 'LINK_UNSAFE_DESTINATION' });
    lookup.mockResolvedValue([
      { address: '169.254.169.254', family: 4 },
    ] as any);
    await expect(
      new LinkNetwork().address('https://docs.example.org/file'),
    ).rejects.toThrow();
  });
  it.each([[401,'LINK_ACCESS_REQUIRED'],[403,'LINK_ACCESS_REQUIRED'],[404,'LINK_EXPIRED'],[410,'LINK_EXPIRED']])(
    'rejects HTTP %s from headers without reading the body or starting Chrome', async (status, code) => {
      jest.spyOn(dns, 'lookup').mockResolvedValue([{address:'8.8.8.8', family:4}] as any);
      const body = jest.fn(() => { throw Error('Error page must not be read'); });
      const response = { statusCode:status, headers:{'content-length':'999999999'}, destroy:jest.fn(), [Symbol.asyncIterator]:body };
      jest.spyOn(https, 'request').mockImplementation(((_url: URL, _options: object, callback: Function) =>
        ({on:jest.fn(),end:() => callback(response)})) as any);
      const net = new LinkNetwork(), openBrowser = jest.fn(async () => {});
      const link = new LinkDownloader(net, {} as any, {} as any);
      await expect(link.download('https://docs.example.org/file', {
        assertAllowed:async () => {}, reserveModel:async () => {}, onBrowserFallback:openBrowser,
      })).rejects.toMatchObject({code, diagnostic:{httpStatus:status}});
      expect(body).not.toHaveBeenCalled();
      expect(openBrowser).not.toHaveBeenCalled();
      expect(response.destroy).toHaveBeenCalled();
    });
  it('pins an explicitly validated public answer and prefers IPv4', async () => {
    jest.spyOn(dns, 'lookup').mockResolvedValue([
      { address: '2606:4700:4700::1111', family: 6 },
      { address: '8.8.8.8', family: 4 },
    ] as any);
    expect(
      (await new LinkNetwork().address('https://docs.example.org/file'))
        .address,
    ).toBe('8.8.8.8');
  });
  it('recognizes a generic view button when the email subject identifies an invoice', () => {
    const message: any = {
      id: 'm',
      payload: {
        mimeType: 'text/html',
        headers: [{ name: 'subject', value: 'Your invoice is ready' }],
        body: {
          data: Buffer.from(
            '<a href="https://tracking.example.org/opaque">Click here</a><a href="https://tracking.example.org/app">Download our app</a>',
          ).toString('base64url'),
        },
      },
    };
    expect(extractDocumentLinks(message).map((x) => x.url)).toEqual([
      'https://tracking.example.org/opaque',
    ]);
  });
});

describe('linked-document discovery and selection', () => {
  const mail = (html: string) => ({
    id: 'm',
    payload: {
      mimeType: 'text/html',
      body: { data: Buffer.from(html).toString('base64url') },
    },
  });
  it('extracts tracking URLs and HTML entities without executing email HTML', () => {
    const links = extractDocumentLinks(
      mail(
        '<script>fetch("https://bad.example/a.pdf")</script><a href="https://tracking.example/open?a=1&amp;b=2">הורדת חשבונית מקור</a><a href="https://tracking.example/open?a=1&amp;b=2">invoice</a>',
      ),
    );
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe('https://tracking.example/open?a=1&b=2');
    expect(links[0].path).toMatch(/^link:[a-f\d]{64}$/);
  });
  it('keeps identity stable when unrelated MIME parts reorder', () => {
    const a = extractDocumentLinks(
      mail('<a href="https://docs.example/a.pdf">Download</a>'),
    );
    expect(
      extractDocumentLinks({
        id: 'm',
        payload: {
          parts: [
            { mimeType: 'image/png' },
            mail('<a href="https://docs.example/a.pdf">Download</a>').payload,
          ],
        },
      })[0].path,
    ).toBe(a[0].path);
  });
  it('does not queue dangerous schemes or unsubscribe/payment actions', () => {
    expect(
      extractDocumentLinks(
        mail(
          '<a href="javascript:alert(1)">invoice</a><a href="https://x.example/remove">Unsubscribe</a><a href="https://x.example/pay">Pay invoice</a>',
        ),
      ),
    ).toEqual([]);
  });
  it('prefers original, handles ambiguity, and does not choose destructive actions', () => {
    const original = { id: 'a', text: 'Download original', tag: 'A' };
    const copy = { id: 'b', text: 'Download true copy', tag: 'A' };
    expect(
      chooseDeterministically([
        original,
        copy,
        { id: 'c', text: 'Delete invoice', tag: 'BUTTON' },
      ]),
    ).toBe('a');
    expect(chooseDeterministically([copy, { ...copy, id: 'c' }])).toBeNull();
  });
  it('does not follow navigation just because the host or query contains document keywords', () => {
    const navigation = {
      id: 'back',
      text: 'כל התרחישים',
      tag: 'A',
      url: 'https://email-document-test-lab.example/?token=invoice',
    };
    expect(chooseDeterministically([navigation])).toBeNull();
    expect(
      chooseDeterministically([
        navigation,
        {
          id: 'pdf',
          text: '',
          tag: 'A',
          url: 'https://docs.example/files/invoice.pdf',
        },
      ]),
    ).toBe('pdf');
  });
  it.each([
    'http://docs.example/a.pdf',
    'https://user:secret@docs.example/a.pdf',
    'https://docs.example:444/a',
    'file:///etc/passwd',
    'https://localhost/a',
  ])('rejects %s', (url) => expect(() => publicLink(url)).toThrow());
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '169.254.169.254',
    '192.168.0.1',
    '100.64.1.2',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    '2001:db8::1',
  ])('blocks private/reserved address %s', (ip) =>
    expect(publicAddress(ip)).toBe(false),
  );
  it('accepts ordinary public addresses', () => {
    expect(publicAddress('8.8.8.8')).toBe(true);
    expect(publicAddress('2606:4700:4700::1111')).toBe(true);
  });
  it('resolves relative PDF links and ignores executable HTML', () => {
    expect(
      staticCandidates(
        '<a href="/original.pdf">Download original</a><script>deleteAll()</script>',
        'https://docs.example/view',
      ).candidates[0].url,
    ).toBe('https://docs.example/original.pdf');
  });
});

describe('bounded model selection', () => {
  let fetchMock: jest.SpyInstance;
  const old = process.env.OPENAI_API_KEY;
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'synthetic-test';
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => {
    fetchMock.mockRestore();
    if (old === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = old;
  });
  it('reserves before paying and never sends signed URLs', async () => {
    let reserved = false;
    fetchMock.mockImplementation(async (_url, init) => {
      expect(reserved).toBe(true);
      expect(String(init.body)).not.toContain('secret-token');
      return {
        ok: true,
        json: async () => ({
          usage: { prompt_tokens: 200, completion_tokens: 6 },
          choices: [
            { finish_reason: 'stop', message: { content: '{"choice":"a"}' } },
          ],
        }),
      } as any;
    });
    const metrics = { calls: 0, input: 0, output: 0, reservedUSD: 0 };
    expect(
      await new LinkSelector().choose(
        [
          {
            id: 'a',
            text: 'Download invoice',
            url: 'https://docs.example/secret-token',
            tag: 'A',
          },
        ],
        'Document ready',
        metrics,
        new AbortController().signal,
        async () => {
          reserved = true;
        },
      ),
    ).toBe('a');
    expect(metrics).toMatchObject({ calls: 1, input: 200, output: 6 });
  });
  it('rejects exhausted budget and a third model call before sending', async () => {
    const selector = new LinkSelector();
    const reserve = jest.fn();
    await expect(
      selector.choose(
        [],
        '',
        { calls: 2, input: 0, output: 0, reservedUSD: 0 },
        new AbortController().signal,
        reserve,
      ),
    ).rejects.toMatchObject({ code: 'LINK_BUDGET_EXHAUSTED' });
    await expect(
      selector.choose(
        [],
        '',
        { calls: 0, input: 0, output: 0, reservedUSD: 0.01 },
        new AbortController().signal,
        reserve,
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });
  it('does not call the model if durable reservation fails', async () => {
    await expect(
      new LinkSelector().choose(
        [],
        '',
        { calls: 0, input: 0, output: 0, reservedUSD: 0 },
        new AbortController().signal,
        async () => {
          throw Error('lease lost');
        },
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('rejects invented IDs and truncated output', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        usage: { prompt_tokens: 100, completion_tokens: 6 },
        choices: [
          {
            finish_reason: 'stop',
            message: { content: '{"choice":"invented"}' },
          },
        ],
      }),
    } as any);
    await expect(
      new LinkSelector().choose(
        [],
        '',
        { calls: 0, input: 0, output: 0, reservedUSD: 0 },
        new AbortController().signal,
        async () => {},
      ),
    ).rejects.toThrow();
  });
});

describe('HTTP-first linked PDF intake', () => {
  const context = {
    assertAllowed: jest.fn(async () => {}),
    reserveModel: jest.fn(async () => {}),
  };
  it('resolves an authorized source exactly once and never fetches a denied source', async () => {
    const get = jest.fn().mockResolvedValue({status:200,bytes:Buffer.from('%PDF-fixture')});
    const service = new LinkDownloader({get} as any, {} as any, {inspect:async()=>({kind:'readable'})} as any);
    const assertAllowed = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValue(Error('revoked'));
    const guard = {assertAllowed, reserveModel:jest.fn()};
    await service.download('https://docs.example.org/a', guard);
    expect(assertAllowed).toHaveBeenCalledTimes(1);
    await expect(service.download('https://docs.example.org/a', guard)).rejects.toMatchObject({code:'LINK_DOWNLOAD_UNAVAILABLE'});
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('downloads a direct PDF without a browser/model and rejects HTML disguised as PDF', async () => {
    const network: any = {
      get: jest.fn().mockResolvedValue({
        status: 200,
        type: 'application/pdf',
        url: 'https://docs.example/a',
        bytes: Buffer.from('%PDF-fixture'),
      }),
    };
    const selector: any = { choose: jest.fn() };
    const pdf: any = {
      inspect: jest.fn().mockResolvedValue({ kind: 'readable', pages: 1 }),
    };
    const service = new LinkDownloader(network, selector, pdf);
    expect(
      (await service.download('https://docs.example/a', context)).metrics.calls,
    ).toBe(0);
    expect(selector.choose).not.toHaveBeenCalled();
    network.get.mockResolvedValue({
      status: 200,
      type: 'application/pdf',
      bytes: Buffer.from('<html>login</html>'),
    });
    await expect(
      service.download('https://docs.example/a', context),
    ).rejects.toMatchObject({ code: 'LINK_INVALID_FILE' });
  });
  it('follows an original download link without model selection', async () => {
    const network: any = {
      get: jest
        .fn()
        .mockResolvedValueOnce({
          status: 200,
          type: 'text/html',
          url: 'https://docs.example/view',
          bytes: Buffer.from(
            '<a href="/original.pdf">Original invoice</a><a href="/copy.pdf">Copy</a>',
          ),
        })
        .mockResolvedValueOnce({
          status: 200,
          type: 'application/pdf',
          bytes: Buffer.from('%PDF-fixture'),
        }),
    };
    const service = new LinkDownloader(
      network,
      {} as any,
      { inspect: async () => ({ kind: 'readable', pages: 1 }) } as any,
    );
    expect(
      (
        await service.download('https://docs.example/view', context)
      ).bytes.toString(),
    ).toBe('%PDF-fixture');
    expect(network.get.mock.calls[1][0]).toBe(
      'https://docs.example/original.pdf',
    );
  });
  it.each([
    [403, 'LINK_ACCESS_REQUIRED'],
    [410, 'LINK_EXPIRED'],
    [503, 'LINK_DOWNLOAD_UNAVAILABLE'],
  ])(
    'classifies HTTP %s without alleging permission for every failure',
    async (status, code) => {
      const service = new LinkDownloader(
        { get: async () => ({ status }) } as any,
        {} as any,
        {} as any,
      );
      await expect(
        service.download('https://docs.example/view', context),
      ).rejects.toMatchObject({ code });
    },
  );
  it('preserves encrypted PDFs for the existing password-required lifecycle', async () => {
    const bytes = Buffer.from('%PDF-encrypted');
    const service = new LinkDownloader(
      {} as any,
      {} as any,
      { inspect: async () => ({ kind: 'password_required' }) } as any,
    );
    expect(await service.checked(bytes)).toBe(bytes);
  });
});

describe('mail link relevance',()=>{
  const mail=(subject:string,body:string):any=>({id:'m',payload:{mimeType:'text/html',headers:[{name:'Subject',value:subject}],body:{data:Buffer.from(body).toString('base64url')}}});
  it.each(['לצפייה במשרה','לצפייה בכל המשרות','לצפייה בשיעור','לצפייה בדפדפן לחץ כאן'])('ignores unrelated view links: %s',label=>{
    expect(extractDocumentLinks(mail('עדכונים חדשים', '<a href="https://example.org/view?token=invoice">'+label+'</a>'))).toEqual([]);
  });
  it('retains generic view actions in accounting mail and explicit PDF paths',()=>{
    expect(extractDocumentLinks(mail('החשבונית שלך','<a href="https://example.org/view/opaque">לצפייה</a>'))).toHaveLength(1);
    expect(extractDocumentLinks(mail('מסמך','<a href="https://example.org/files/a.pdf">פתח</a>'))).toHaveLength(1);
  });
});

it('retains a generic view control within an already-discovered document page',()=>{
 expect(chooseDeterministically([{id:'view',text:'לצפייה',tag:'BUTTON'}])).toBe('view');
});

describe('discovered link priority', () => {
  it('keeps opaque actions eligible and gives document paths precedence', () => {
    expect(classifyDiscoveredLink('https://mail.example.org/go/a', 'לחצו כאן')).toEqual({ deferred: 'LINK_AMBIGUOUS_ACTION' });
    expect(classifyDiscoveredLink('https://mail.example.org/documents/view/a', 'לחצו כאן')).toEqual({});
    expect(classifyDiscoveredLink('https://mail.example.org/go/a', 'לחצו כאן', 'לצפייה בחשבונית')).toEqual({});
  });
  it('records a generic login root and preserves a deep document redirect', () => {
    expect(classifyDiscoveredLink('https://auth.example.org/', 'חשבוניות בע״מ')).toEqual({ skip: 'LINK_GENERIC_NAVIGATION' });
    expect(classifyDiscoveredLink('https://auth.example.org/?next=%2Fdocument', 'חשבוניות בע״מ')).toEqual({});
  });
  it('gives a download button precedence over a home link that mentions an invoice', () => {
    expect(chooseDeterministically([
      { id: 'home', text: 'קישור לדף הבית של חשבונית ירוקה', url: 'https://example.org/', tag: 'A' },
      { id: 'download', text: 'להורדה', tag: 'BUTTON' },
    ])).toBe('download');
  });
});

describe('mail link parity', () => {
  const discover = (html: string, subject = '') => extractDocumentLinks({
    id: 'm', payload: { mimeType: 'text/html', headers: [{name:'Subject', value:subject}],
      body: {data:Buffer.from(html).toString('base64url')} },
  } as any);
  it('blocks unsubscribe destinations before HTTP, static and relative browser actions', () => {
    const path = '/ViewerNew/pages/Y_GreeViewer_%75nsubscribe/example';
    const url = 'https://supplier.example' + path;
    expect(() => publicLink(url)).toThrow('LINK_UNSAFE_DESTINATION');
    expect(() => publicLink('https://supplier.example/?action=unsubscribe')).toThrow();
    expect(discover('<a href="' + url + '">לחץ כאן</a>')).toEqual([]);
    expect(staticCandidates('<iframe src="' + path + '"></iframe>', url).candidates).toEqual([]);
    expect(chooseDeterministically([{id:'x',url:path,text:'Download invoice',tag:'A'}])).toBeNull();
    expect(publicLink('https://supplier.example/download?token=unsubscribe').pathname).toBe('/download');
  });
  it('filters reader help, maps and bracketed image assets without discarding the invoice', () => {
    const html = ['https://www.google.com/maps/place/x','https://www.adobe.com/products/acrobat/readstep2.html','https://supplier.example/invoice.pdf']
      .map(url => '<a href="' + url + '">Download invoice</a>').join('');
    expect(discover(html).filter(link => !link.skip).map(link => link.url)).toEqual(['https://supplier.example/invoice.pdf']);
    const body = 'Download invoice [https://files.example/invoices_invoice_illustration.png]';
    expect(extractDocumentLinks({id:'m',payload:{mimeType:'text/plain',body:{data:Buffer.from(body).toString('base64url')}}} as any)[0])
      .toMatchObject({skip:'LINK_IMAGE_ASSET'});
  });
  it('requires a matching document endpoint or local receipt context for a generic button', () => {
    const anchor = (url: string) => '<a href="' + url + '">בלחיצה כאן</a>';
    expect(discover(anchor('https://files.ezcount.co.il/front/documents/get/example'))).toHaveLength(1);
    expect(discover(anchor('https://files.ezcount.co.il.other.example/front/documents/get/example'))).toEqual([]);
    expect(discover(anchor('https://files.ezcount.co.il/offers'))).toEqual([]);
    expect(discover('ניתן לצפות בקבלה ' + anchor('https://other.example/abc'))).toHaveLength(1);
  });
  it('recognizes a precise document notice without treating newsletters as documents', () => {
    const html = '<a href="https://supplier.example/read">לצפייה</a>';
    expect(discover(html,'ממתין עבורך מסמך חדש לקריאה')).toHaveLength(1);
    expect(discover(html,'ממתין עבורך עדכון חדש')).toHaveLength(0);
  });
  it('promotes originals, defers backups and preserves separate invoice and receipt URLs', () => {
    const links = discover(
      '<a href="https://supplier.example/a">כאן</a><p>מעוניינים להוריד את קבלת המקור?</p>' +
      '<span>לחצו <a href="https://supplier.example/a">כאן</a></span>' +
      '<a href="https://supplier.example/b">Download invoice</a>' +
      '<a href="https://supplier.example/c">Download receipt</a>' +
      '<p>לא מצליחים להוריד את המסמך?</p><a href="https://supplier.example/d">לחצו כאן</a>',
    );
    expect(links.map(l => l.deferred)).toEqual([undefined, undefined, undefined, 'LINK_BACKUP_ACTION']);
  });
  const download = (html: string) => {
    const service = new LinkDownloader({get:jest.fn().mockResolvedValueOnce({
      status:200, type:'text/html', bytes:Buffer.from(html), url:'https://supplier.example/view',
    }).mockResolvedValueOnce({status:200, type:'application/pdf',bytes:Buffer.from('%PDF-fixture')})} as any,
      {} as any, {inspect:async () => ({kind:'readable'})} as any);
    const fallback = jest.fn(async () => {throw Error('stop before launch');});
    const result = service.download('https://supplier.example/view', {
      assertAllowed:async()=>{}, reserveModel:async()=>{}, onBrowserFallback:fallback,
    });
    return {result,fallback};
  };
  it.each([
    '<form>על מנת לצפות במכתב, יש לאמת את זהותך על ידי קבלת קוד חד פעמי<input type="radio"></form>',
    '<title>זיהוי משתמש – חברת ביטוח</title><noscript>enable scripts</noscript>',
    '<form>כדי לצפות במידע שנשלח אליך, נא הקלד את הסיסמה<input type="password"></form>',
    '<form>Enter your verification code<input autocomplete="one-time-code"></form>',
  ])('stops access challenges before browser admission (%s)', async html => {
    const {result,fallback} = download(html);
    await expect(result).rejects.toMatchObject({code:'LINK_ACCESS_REQUIRED',diagnostic:{stage:'static_selection'}});
    expect(fallback).not.toHaveBeenCalled();
  });
  it.each([
    '<script>הזן קוד חד פעמי</script><input type="radio">',
    '<footer>הזן קוד חד פעמי</footer><input type="hidden">',
    '<div>קוד חד פעמי עשוי להידרש</div><input>',
    '<div id="app"></div><noscript>Please enable JavaScript</noscript>',
  ])('keeps ambiguous pages eligible for rendering (%s)', async html => {
    const {result,fallback} = download(html);
    await expect(result).rejects.toMatchObject({code:'LINK_DOWNLOAD_UNAVAILABLE'});
    expect(fallback).toHaveBeenCalledTimes(1);
  });
  it('recognizes an expired link even under a stale code-request heading', async () => {
    const {result,fallback} = download('<title>קבלת קוד חד פעמי</title>הקישור אינו תקין או שפג תוקפו<input type="hidden">');
    await expect(result).rejects.toMatchObject({code:'LINK_EXPIRED'});
    expect(fallback).not.toHaveBeenCalled();
  });
  it('prefers an available PDF to an optional authentication form', async () => {
    const {result,fallback} = download('<title>כניסה למערכת</title><input>הזן קוד חד פעמי<a href="/doc.pdf">Download invoice</a>');
    await expect(result).resolves.toMatchObject({bytes:Buffer.from('%PDF-fixture')});
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('mail action context', () => {
  const url = 'https://mail.example.org/go/opaque';
  function extract(html: string, subject = 'חשבונית', plain = '') {
    const part = (mimeType: string, body: string) => ({mimeType, body: {data: Buffer.from(body).toString('base64url')}});
    return extractDocumentLinks({id: 'm', payload: {
      headers: [{name: 'Subject', value: subject}],
      parts: [part('text/plain', plain), part('text/html', html)],
    }} as any);
  }
  it.each(['הטבות למעבר לרכישת כרטיסים לחצו', 'הצעה להצטרפות בשקל אחד בלבד -', 'להסרה מרשימת התפוצה', 'להסיר את עצמכם מרשימת התפוצה, אנא לחצו', 'לבטל את הכרטיס בלחיצה', 'להסרה מהמשך קבלת דברי פרסומת באמצעות דוא&quot;ל'])('blocks unsafe action even with plain alternative %s', prompt => {
    expect(extract(prompt + '<a href="' + url + '">כאן</a>', 'חשבונית', 'invoice ' + url))
      .toEqual([expect.objectContaining({skip: 'LINK_UNSAFE_ACTION'})]);
  });
  it.each(['אם אינכם רואים מייל זה אנא', 'לא ניתן לצפות במייל?', 'קיבלתם את המייל מחבר/ה?', 'להתקנת תוכנת Adobe Reader לחץ'])('recognizes footer %s', prompt => {
    expect(extract(prompt + '<a href="' + url + '">לחצו כאן</a>')[0].skip).toBe('LINK_GENERIC_NAVIGATION');
  });
  it('never downloads the text alternative of an unsubscribe button', () => {
    expect(extract('<a href="' + url + '">הסרה</a>', 'חשבונית', 'invoice ' + url)).toEqual([]);
  });
  it('does not mistake a call to donate for a receipt link', () => {
    expect(extract('<a href="' + url + '">לתרומה מהירה וקבלה מיידית לחצו</a>')[0].skip).toBe('LINK_UNSAFE_ACTION');
  });
  it('keeps a neighboring receipt on the same tracking host and a concrete PDF', () => {
    const links = extract('להסרה מרשימת התפוצה <a href="' + url + '">לחצו כאן</a>' +
      ' לצפות בקבלה <a href="' + url + '/2">כאן</a>' +
      ' אם אינכם רואים מייל זה <a href="' + url + '/3.pdf">לחצו כאן</a>');
    expect(links.filter(x => !x.skip).map(x => x.url)).toEqual([url + '/2', url + '/3.pdf']);
  });
  it('keeps an unknown action deferred and an explicit document action eligible', () => {
    const links = extract('<a href="' + url + '">לחצו כאן</a> אם אינכם רואים מייל זה <a href="' + url + '/2">הורדת קבלה</a>', 'עדכון');
    expect(links[0].deferred).toBe('LINK_AMBIGUOUS_ACTION');
    expect(links[1].skip).toBeUndefined();
  });
});
