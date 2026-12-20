jest.mock('puppeteer-core', () => ({ launch: jest.fn() }));
jest.mock('../../ai-quota/openai-fetch', () => ({
  createQuotaFetch: () => global.fetch,
}));
import * as puppeteer from 'puppeteer-core';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { EventEmitter } from 'events';
import { LinkDownloader } from './link-downloader.service';
import { linkFailure } from './link-failure';
import { pipelineTrace } from '../email-pipeline.telemetry';

const launch = puppeteer.launch as jest.Mock;
function fixture() {
  launch.mockReset();
  const close = jest.fn(async () => {});
  const network: any = {
    get: jest.fn(async () => ({
      url: 'https://docs.example.org/view',
      status: 200,
      type: 'text/html',
      bytes: Buffer.from('<html>Invoice viewer</html>'),
    })),
    proxy: jest.fn(async () => ({ url: 'http://127.0.0.1:12345', close })),
  };
  const selector: any = { choose: jest.fn() };
  const pdf: any = { inspect: jest.fn(async () => ({ kind: 'readable' })) };
  const service = new LinkDownloader(network, selector, pdf);
  (service as any).executable = () => '/fixture/chromium';
  const context = {
    assertAllowed: jest.fn(async () => {}),
    reserveModel: jest.fn(async () => {}),
  };
  return { service, network, selector, close, context };
}
describe('browser startup isolation and cleanup', () => {
  it('reports an unsupported sandbox without storing stderr/URLs and skips later browser launches', async () => {
    const t = fixture();
    launch.mockRejectedValue(
      new Error(
        'Failed to move to new namespace: Operation not permitted https://private/?token=secret',
      ),
    );
    const first = await t.service
      .download('https://docs.example.org/view', t.context)
      .catch((e) => e);
    expect(first.code).toBe('LINK_BROWSER_UNAVAILABLE');
    expect(first.diagnostic).toMatchObject({
      stage: 'browser_start',
      reason: 'SANDBOX_UNSUPPORTED',
    });
    expect(JSON.stringify(first)).not.toMatch(/private|secret|namespace/);
    await expect(
      t.service.download('https://docs.example.org/next', t.context),
    ).rejects.toMatchObject({
      code: 'LINK_BROWSER_UNAVAILABLE',
      diagnostic: { reason: 'SANDBOX_UNSUPPORTED' },
    });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(t.context.reserveModel).not.toHaveBeenCalled();
    expect((t.service as any).active).toBe(0);
    const opts = launch.mock.calls[0][0];
    expect(opts.args.join(' ')).not.toMatch(
      /--no-sandbox|--disable-setuid-sandbox/,
    );
    expect(Object.keys(opts.env)).not.toContain('OPENAI_API_KEY');
  });
  it('still permits direct PDF downloads after a sandbox failure', async () => {
    const t = fixture();
    launch.mockRejectedValue(Error('No usable sandbox'));
    await expect(
      t.service.download('https://docs.example.org/view', t.context),
    ).rejects.toThrow();
    t.network.get.mockResolvedValue({
      url: 'https://docs.example.org/a.pdf',
      status: 200,
      type: 'application/pdf',
      bytes: Buffer.from('%PDF-fixture'),
    });
    const result = await t.service.download(
      'https://docs.example.org/a.pdf',
      t.context,
    );
    expect(result.bytes.toString()).toBe('%PDF-fixture');
    expect(launch).toHaveBeenCalledTimes(1);
  });
  it('does not permanently disable the browser after an unexplained transient launch failure', async () => {
    const t = fixture();
    launch.mockRejectedValue(
      Error('temporary launch failure with private credentials'),
    );
    for (let i = 0; i < 2; i++)
      await expect(
        t.service.download('https://docs.example.org/view', t.context),
      ).rejects.toMatchObject({
        code: 'LINK_BROWSER_UNAVAILABLE',
        diagnostic: { stage: 'browser_start' },
      });
    expect(launch).toHaveBeenCalledTimes(2);
    expect((t.service as any).active).toBe(0);
  });
  it('releases the browser slot even when proxy cleanup fails, preserving the original classified failure', async () => {
    const t = fixture();
    t.close.mockRejectedValueOnce(Error('private cleanup failure'));
    launch.mockRejectedValue(Error('No usable sandbox'));
    await expect(
      t.service.download('https://docs.example.org/view', t.context),
    ).rejects.toMatchObject({
      code: 'LINK_BROWSER_UNAVAILABLE',
      diagnostic: { reason: 'SANDBOX_UNSUPPORTED', cleanupFailed: true },
    });
    expect((t.service as any).active).toBe(0);
    await expect(
      t.service.download('https://docs.example.org/next', t.context),
    ).rejects.toMatchObject({ code: 'LINK_BROWSER_UNAVAILABLE' });
    expect(launch).toHaveBeenCalledTimes(1);
  });
  it('rechecks the unsupported sandbox after a queued attempt acquires the slot', async () => {
    const t = fixture();
    launch.mockRejectedValue(Error('No usable sandbox'));
    const results = await Promise.allSettled([
      t.service.download('https://docs.example.org/a', t.context),
      t.service.download('https://docs.example.org/b', t.context),
    ]);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    expect((t.service as any).active).toBe(0);
  });
  it('records static HTTP failures without starting a browser or persisting page content', async () => {
    const t = fixture();
    t.network.get.mockResolvedValue({
      url: 'https://docs.example.org/view?token=secret',
      status: 503,
      type: 'text/html',
      bytes: Buffer.from('private body'),
    });
    const result = await t.service
      .download('https://docs.example.org/view', t.context)
      .catch((e) => e);
    expect(result.diagnostic).toMatchObject({
      stage: 'direct_fetch',
      httpStatus: 503,
    });
    expect(JSON.stringify(result)).not.toMatch(/private|secret/);
    expect(launch).not.toHaveBeenCalled();
  });
  it('identifies a missing executable separately from a failed document link', async () => {
    const t = fixture();
    (t.service as any).executable = () => undefined;
    await expect(
      t.service.download('https://docs.example.org/view', t.context),
    ).rejects.toMatchObject({
      code: 'LINK_BROWSER_UNAVAILABLE',
      diagnostic: { reason: 'EXECUTABLE_MISSING' },
    });
    expect((t.service as any).active).toBe(0);
  });
  it('kills the child and releases its slot if browser.close rejects', async () => {
    const t = fixture();
    const kill = jest.fn();
    const browser = {
      createBrowserContext: jest
        .fn()
        .mockRejectedValue(Error('context failed')),
      close: jest.fn().mockRejectedValue(Error('close failed')),
      process: () => ({ kill }),
    };
    launch.mockResolvedValue(browser);
    await expect(
      t.service.download('https://docs.example.org/view', t.context),
    ).rejects.toMatchObject({
      code: 'LINK_BROWSER_UNAVAILABLE',
      diagnostic: { cleanupFailed: true },
    });
    expect(kill).toHaveBeenCalledWith('SIGKILL');
    expect((t.service as any).active).toBe(0);
    expect(t.close).toHaveBeenCalled();
  });
  it('bounds a hung browser.close and tolerates a failed kill without leaking the slot', async () => {
    const t = fixture();
    const kill = jest.fn(() => {
      throw Error('kill denied');
    });
    launch.mockResolvedValue({
      createBrowserContext: jest
        .fn()
        .mockRejectedValue(Error('context failed')),
      close: () => new Promise(() => {}),
      process: () => ({ kill }),
    });
    const error = await t.service
      .download('https://docs.example.org/view', t.context)
      .catch((e) => e);
    expect(error.diagnostic.cleanupFailed).toBe(true);
    expect((t.service as any).active).toBe(0);
    expect(kill).toHaveBeenCalled();
  });
  it('keeps a verified PDF when closing Chrome or its proxy fails', async () => {
    const t = fixture();
    const kill = jest.fn();
    t.close.mockRejectedValueOnce(Error('proxy failed'));
    const pdf = Buffer.from('%PDF-verified');
    launch.mockResolvedValue({
      createBrowserContext: async options => {
        await writeFile(join(options.downloadBehavior.downloadPath, 'invoice.pdf'), pdf);
        return {newPage: async () => ({
          setBypassServiceWorker: async () => {},
          setRequestInterception: async () => {},
          on: jest.fn(),
          goto: async () => {},
        })};
      },
      close: jest.fn().mockRejectedValue(Error('locked profile')),
      process: () => ({kill}),
    });
    await expect(t.service.download('https://docs.example.org/view', t.context)).resolves.toMatchObject({
      bytes: pdf, diagnostic: {stage:'cleanup',cleanupFailed:true},
    });
    expect(kill).toHaveBeenCalledTimes(1);
    expect((t.service as any).active).toBe(0);
    expect(launch.mock.calls[0][0].userDataDir).toMatch(/keepintax-link-.*[\\/]profile$/);
  });
  it('waits for the owned Chrome process to exit on Windows', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    try {
      const t = fixture();
      const child = Object.assign(new EventEmitter(), {pid:123,exitCode:null,signalCode:null,kill:jest.fn()});
      const send = jest.fn(async () => {
        setImmediate(() => {
          child.exitCode = 0;
          child.emit('exit', 0);
        });
        throw new Error('CDP connection closed first');
      });
      const close = jest.fn();
      const disconnect = jest.fn();
      launch.mockResolvedValue({
        createBrowserContext: jest.fn().mockRejectedValue(Error('context failed')),
        target: () => ({createCDPSession: async () => ({send})}),
        close, disconnect, process: () => child,
      });
      await expect(t.service.download('https://docs.example.org/view', t.context)).rejects.toMatchObject({
        code:'LINK_BROWSER_UNAVAILABLE',
      });
      expect(send).toHaveBeenCalledWith('Browser.close');
      expect(close).not.toHaveBeenCalled();
      expect(child.kill).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
      expect(child.listenerCount('exit')).toBe(0);
    } finally { Object.defineProperty(process, 'platform', platform); }
  });
  it('allows only fixed diagnostic fields and known operational codes', () => {
    const result = linkFailure('secret', {
      message: 'private body',
      code: 'ECONNRESET',
      diagnostic: {
        stage: 'browser_start',
        reason: 'secret reason',
        token: 'private',
        httpStatus: 503,
      },
    });
    expect(result).toMatchObject({
      stage: 'browser_start',
      systemCode: 'ECONNRESET',
      httpStatus: 503,
    });
    expect(JSON.stringify(result)).not.toMatch(/private|secret|token/);
  });
});

it('releases the direct queue and preserves the remaining execution budget while Chrome is busy', async () => {
  jest.useFakeTimers();
  try {
    const t = fixture();
    const record = jest.fn(async () => {});
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const bytes = Buffer.from('%PDF-fixture');
    const browser = jest.spyOn(t.service as any, 'browserDownload')
      .mockImplementationOnce(async () => { await firstGate; return bytes; })
      .mockImplementationOnce(async (_url, _context, _metrics, signal: AbortSignal) => {
        expect(signal.aborted).toBe(false);
        return bytes;
      });
    t.network.get.mockImplementation(async (url: string) => ({
      url, status: 200, type: url.endsWith('.pdf') ? 'application/pdf' : 'text/html',
      bytes: url.endsWith('.pdf') ? bytes : Buffer.from('<html>viewer</html>'),
    }));
    const releaseDirect = jest.fn();
    const start = (path: string) => pipelineTrace.run({runId:'run',stage:'LINKS',record},
      () => t.service.download('https://docs.example.org/' + path, {...t.context, releaseDirect}));
    const first = start('first');
    const second = start('second');
    await jest.advanceTimersByTimeAsync(0);
    expect(browser).toHaveBeenCalledTimes(1);
    expect(releaseDirect).toHaveBeenCalledTimes(2);
    await expect(start('direct.pdf')).resolves.toMatchObject({bytes});
    await jest.advanceTimersByTimeAsync(46000);
    expect(browser).toHaveBeenCalledTimes(1);
    releaseFirst();
    await expect(first).resolves.toMatchObject({bytes});
    await expect(second).resolves.toMatchObject({bytes});
    expect(record).toHaveBeenCalledWith('WAIT_FINISHED', {reason:'LINK_CHROME_QUEUE_WAIT',waitMs:46000});
    expect(record).toHaveBeenCalledWith('DEPENDENCY_SUCCEEDED', expect.objectContaining({reason:'LINK_CHROME_DOWNLOAD'}));
    expect(record).toHaveBeenCalledWith('DEPENDENCY_SUCCEEDED', expect.objectContaining({reason:'LINK_DIRECT_DOWNLOAD'}));
  } finally { jest.useRealTimers(); }
});

describe('bounded extended-memory browser slots',()=>{
 it.each([1,2])('keeps at most %i isolated launches and releases every slot after failure',async slots=>{
  const before=process.env.EMAIL_LINK_BROWSER_CONCURRENCY;process.env.EMAIL_LINK_BROWSER_CONCURRENCY=String(slots);
  const memory=jest.spyOn(process,'constrainedMemory').mockReturnValue(3*1024**3);
  const t=fixture(),release:Array<()=>void>=[];let active=0,peak=0;
  launch.mockImplementation(()=>new Promise((_resolve,reject)=>{active++;peak=Math.max(peak,active);release.push(()=>{active--;reject(Error('transient fixture launch failure'));});}));
  const waitFor=async(test:()=>boolean)=>{for(let i=0;i<400&&!test();i++)await new Promise(resolve=>setTimeout(resolve,10));expect(test()).toBe(true);};
  try{
   const work=Promise.allSettled([0,1,2].map(i=>t.service.download('https://docs.example.org/view'+i,t.context)));
   await waitFor(()=>release.length===slots);expect(peak).toBe(slots);
   for(let i=0;i<3;i++){await waitFor(()=>!!release[i]);release[i]();}
   const result=await work;expect(result.every(x=>x.status==='rejected')).toBe(true);expect((t.service as any).active).toBe(0);expect(peak).toBeLessThanOrEqual(slots);expect(t.close).toHaveBeenCalledTimes(3);
   for(const [options]of launch.mock.calls)expect(options.args.join(' ')).not.toMatch(/--no-sandbox|--disable-setuid-sandbox/);
   expect(t.context.reserveModel).not.toHaveBeenCalled();
  }finally{memory.mockRestore();if(before===undefined)delete process.env.EMAIL_LINK_BROWSER_CONCURRENCY;else process.env.EMAIL_LINK_BROWSER_CONCURRENCY=before;}
 },20000);
});
