import { pipelineTimed, pipelineTrace } from '../email-pipeline.telemetry';
import { emailBrowserConcurrency } from '../email-pull-capacity';
import { linkFailure, unsupportedBrowserSandbox } from './link-failure';
import { Injectable } from '@nestjs/common';
import { parse } from 'parse5';
import * as puppeteer from 'puppeteer-core';
import { existsSync } from 'fs';
import { execFile } from 'child_process';
import { chown, mkdtemp, readdir, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { PdfInspectionService } from '../../protected-pdf/pdf-inspection.service';
import { LinkNetwork } from './link-network';
import { LinkMetrics, LinkSelector } from './link-selector';
import {
  chooseDeterministically,
  LinkCandidate,
  LinkDownloadError,
  LINK_MAX_BYTES,
  LINK_TIMEOUT_MS,
  publicLink,
  unsafeAction,
  unrelatedAction,
  classifyDiscoveredLink,
  isDocumentCandidate,
} from './link-policy';

// Match a challenge, not an incidental mention of codes in the footer.
function accessChallenge(text: string, title: string, hasFormInput: boolean) {
  const clean = (value: string) => value.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
  if (/^(?:זיהוי משתמש|אימות זהות|כניסה למערכת|sign in|log in)(?:$|\s*[-–—|:])/i.test(clean(title)))
    return true;
  if (!hasFormInput) return false;
  const prompt = clean(text);
  return /(?:יש לאמת את זהותך|לאימות זהותך|לקבלת גישה|לפתיחת המכתב|כדי לצפות|על מנת לצפות).{0,160}(?:קוד חד[ ־-]?פעמי|הקלד את הסיסמה|(?:הזן|הזינו) את הסיסמה)/.test(prompt) ||
    /(?:הזן|הזינו|הקלד|הקלידו|שלח לי) (?:את )?ה?קוד (?:ה?חד[ ־-]?פעמי|האימות)|(?:enter|send me) (?:your |a |the )?(?:one[- ]time|verification) (?:code|password)/i.test(prompt);
}

export function staticCandidates(html: string, base: string) {
  const candidates: LinkCandidate[] = [];
  const texts: string[] = [];
  let title = '';
  let hasFormInput = false;
  const nodeText = (n: any, depth = 0): string =>
    depth > 100
      ? ''
      : n.nodeName === '#text'
      ? n.value
      : (n.childNodes || [])
          .map((child) => nodeText(child, depth + 1))
          .join(' ');
  const visit = (n: any, depth = 0) => {
    if (depth > 100) return;
    if (['script', 'style', 'noscript'].includes(n.tagName)) return;
    if (n.tagName === 'title') title = nodeText(n).slice(0, 180);
    if (n.tagName === 'input' && !n.attrs?.some(a =>
      a.name === 'disabled' || a.name === 'hidden' || (a.name === 'type' && /^(hidden|submit|button)$/i.test(a.value))))
      hasFormInput = true;
    if (n.nodeName === '#text') texts.push(n.value);
    if (['a', 'iframe', 'embed', 'object'].includes(n.tagName)) {
      const value = n.attrs?.find((a) =>
        ['href', 'src', 'data'].includes(a.name),
      )?.value;
      const label = nodeText(n).trim().slice(0, 160);
      if (value && !unsafeAction(label))
        try {
          const url = publicLink(new URL(value, base).href).href;
          if (candidates.length < 60)
            candidates.push({
              id: 'c' + candidates.length,
              text: label,
              tag: n.tagName.toUpperCase(),
              url,
            });
        } catch {}
    }
    for (const child of n.childNodes || []) visit(child, depth + 1);
  };
  visit(parse(html));
  return { candidates, text: texts.join(' ').slice(0, 1600), title, hasFormInput };
}
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Link cleanup timed out')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function closeLinkBrowser(browser: puppeteer.Browser): Promise<boolean> {
  const child = browser.process();
  const exited = () => child?.exitCode != null || child?.signalCode != null;
  let onExit: () => void;
  const exit = child?.once ? new Promise<void>(resolve => {
    onExit = resolve;
    child.once('exit', onExit);
    if (exited()) resolve();
  }) : Promise.resolve();
  try {
    if (exited()) return true;
    try {
      if (process.platform === 'win32' && child?.pid) {
        // Puppeteer's Windows fallback invokes taskkill synchronously. Send CDP close ourselves.
        const graceful = async () => {
          const session = await browser.target().createCDPSession();
          await session.send('Browser.close');
        };
        // Chrome may close the CDP connection before it replies to Browser.close.
        // The child exit, rather than that reply, confirms graceful shutdown.
        void graceful().catch(() => {});
        await within(exit, 3000);
      } else {
        await within(browser.close().then(() => exit), 1500);
      }
      return true;
    } catch {
      if (!exited() && process.platform === 'win32' && child?.pid) {
        await new Promise<void>(resolve => {
          execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'],
            {timeout:1500, windowsHide:true}, () => resolve());
        });
      }
      if (!exited()) {
        try { child?.kill('SIGKILL'); } catch {}
      }
      await within(exit, 1500).catch(() => {});
      return false;
    }
  } finally {
    if (onExit) child.removeListener('exit', onExit);
    if (process.platform === 'win32' && child?.pid) {
      try { browser.disconnect(); } catch {}
    }
  }
}

export interface LinkDownloadContext {
  costOwner?: import('../../ai-costs/ai-costs.service').CostOwner;
  costParentId?: string;
  assertAllowed: () => Promise<void>;
  reserveModel: () => Promise<void>;
  reserveBrowserAction?: () => Promise<void>;
  onBrowserFallback?: (signal: AbortSignal) => Promise<void>;
}
@Injectable()
export class LinkDownloader {
  private active = 0;
  private sandboxUnavailable = false;
  constructor(
    readonly network: LinkNetwork,
    readonly selector: LinkSelector,
    readonly pdf: PdfInspectionService,
  ) {}
  async download(url: string, context: LinkDownloadContext) {
    const metrics: LinkMetrics = {
      calls: 0,
      input: 0,
      output: 0,
      reservedUSD: 0,
    };
    const controller = new AbortController();
    const signal = controller.signal;
    const budgetStarted = performance.now();
    const timeout = setTimeout(() => controller.abort(), LINK_TIMEOUT_MS);
    const start = Date.now();
    let stage = 'direct_fetch';
    let httpStatus: number | undefined;
    try {
      await context.assertAllowed();
      publicLink(url);
      let current = url;
      for (let step = 0; step < 3; step++) {
        stage = 'direct_fetch';
        httpStatus = undefined;
        const response = await pipelineTimed('LINK_HTTP_FETCH', () => this.network.get(current, signal));
        httpStatus = response.status;
        if ([401, 403].includes(response.status))
          throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
        if ([404, 410].includes(response.status))
          throw new LinkDownloadError('LINK_EXPIRED');
        if (response.status !== 200)
          throw new LinkDownloadError('LINK_DOWNLOAD_UNAVAILABLE');
        if (response.bytes.subarray(0, 5).toString() === '%PDF-')
          return {
            bytes: await this.checked(response.bytes),
            metrics,
            ms: Date.now() - start,
          };
        if (response.type.includes('application/pdf'))
          throw new LinkDownloadError('LINK_INVALID_FILE');
        if (
          !response.type.includes('text/html') ||
          response.bytes.length > 1024 * 1024
        )
          throw new LinkDownloadError('LINK_INVALID_FILE');
        stage = 'static_selection';
        const data = staticCandidates(
          response.bytes.toString('utf8'),
          response.url,
        );
        this.assertPageAccessible(data.text);
        const embedded = data.candidates.filter((c) =>
          ['IFRAME', 'EMBED', 'OBJECT'].includes(c.tag),
        );
        const selected =
          embedded.length === 1
            ? embedded[0].id
            : chooseDeterministically(data.candidates);
        const candidate = data.candidates.find((c) => c.id === selected);
        if (!candidate?.url) {
          // Keep real downloads available even on pages with an optional sign-in.
          if (!data.candidates.some(isDocumentCandidate) &&
              accessChallenge(data.text, data.title, data.hasFormInput))
            throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
          current = response.url;
          break;
        }
        await context.assertAllowed();
        current = candidate.url;
      }
      stage = 'browser_wait';
      await context.onBrowserFallback?.(signal);
      httpStatus = undefined;
      const cleanup = { failed: false };
      return {
        bytes: await this.browserDownload(current, context, metrics, signal, cleanup),
        ...(cleanup.failed ? { diagnostic: { stage: 'cleanup', cleanupFailed: true } } : {}),
        metrics,
        ms: Date.now() - start,
      };
    } catch (error) {
      const safe =
        error instanceof LinkDownloadError
          ? error
          : new LinkDownloadError('LINK_DOWNLOAD_UNAVAILABLE');
      const diagnostic = linkFailure(stage, error, httpStatus);
      if (signal.aborted && safe.code === 'LINK_DOWNLOAD_UNAVAILABLE' && !diagnostic.reason) {
        diagnostic.reason = 'OVERALL_TIMEOUT';
      }
      if (signal.aborted) await pipelineTrace.getStore()?.record('DEPENDENCY_FAILED', {
        reason: 'LINK_DOWNLOAD_BUDGET_EXPIRED', elapsedMs: performance.now() - budgetStarted, budgetMs: LINK_TIMEOUT_MS,
      });
      Object.assign(safe, {
        metrics,
        ms: Date.now() - start,
        diagnostic,
      });
      throw safe;
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }
  private assertPageAccessible(text: string) {
    if (
      /link (?:has )?expired|(?:תוקף הקישור פג|הקישור פג(?: תוקף)?|הקישור אינו בתוקף|הקישור אינו תקין או שפג תוקפו)|document (?:was )?removed/i.test(
        text,
      )
    )
      throw new LinkDownloadError('LINK_EXPIRED');
    if (
      /sign in to|log in to|access denied|permission required|התחבר.*(?:לצפייה|להורדה)|אין.*הרשאה|captcha/i.test(
        text,
      )
    )
      throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
  }
  async checked(bytes: Buffer) {
    if (!bytes.length || bytes.length > LINK_MAX_BYTES)
      throw new LinkDownloadError('LINK_INVALID_FILE');
    const inspection = await pipelineTimed('LINK_PDF_INSPECTION', () => this.pdf.inspect(bytes));
    if (!['readable', 'password_required', 'limit'].includes(inspection.kind))
      throw new LinkDownloadError('LINK_INVALID_FILE');
    return bytes;
  }
  private executable() {
    return [
      process.env.EMAIL_LINK_BROWSER_EXECUTABLE,
      '/usr/local/bin/keepintax-link-browser',
      process.env.PUPPETEER_EXECUTABLE_PATH,
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ].find((p) => p && existsSync(p));
  }
  private async browserDownload(
    url: string,
    context: LinkDownloadContext,
    metrics: LinkMetrics,
    signal: AbortSignal,
    cleanup: { failed: boolean },
  ) {
    const waiting = performance.now();
    while (this.active >= emailBrowserConcurrency() && !signal.aborted)
      await new Promise((r) => setTimeout(r, 100));
    const waitMs = performance.now() - waiting;
    if (signal.aborted) {
      await pipelineTrace.getStore()?.record('WAIT_FINISHED', { reason:'LINK_CHROME_QUEUE', waitMs });
      throw Object.assign(new LinkDownloadError('LINK_DOWNLOAD_UNAVAILABLE'), {
        diagnostic: { stage: 'browser_wait', reason: 'BROWSER_SLOT_TIMEOUT' },
      });
    }
    if (this.sandboxUnavailable)
      throw Object.assign(new LinkDownloadError('LINK_BROWSER_UNAVAILABLE'), {
        diagnostic: { stage: 'browser_start', reason: 'SANDBOX_UNSUPPORTED' },
      });
    this.active++;
    let browser: puppeteer.Browser;
    let proxy: Awaited<ReturnType<LinkNetwork['proxy']>>;
    let directory: string;
    let abort: () => void;
    let stage = 'browser_start';
    let failure: LinkDownloadError | undefined;
    let closing: Promise<boolean>;
    const closeBrowser = () => closing ??= closeLinkBrowser(browser);
    try {
      await pipelineTrace.getStore()?.record('WAIT_FINISHED', { reason:'LINK_CHROME_QUEUE', waitMs });
      const executablePath = this.executable();
      if (!executablePath)
        throw Object.assign(new LinkDownloadError('LINK_BROWSER_UNAVAILABLE'), {
          diagnostic: { stage: 'browser_start', reason: 'EXECUTABLE_MISSING' },
        });
      proxy = await this.network.proxy(signal);
      directory = await mkdtemp(join(tmpdir(), 'keepintax-link-'));
      // The image's node user has UID/GID 1000; only its browser may write downloads.
      if (process.platform === 'linux' && process.getuid?.() === 0)
        await chown(directory, 1000, 1000);
      // Separate process/profile; Chromium sandbox stays enabled. Never use the PDF renderer's browser.
      browser = await pipelineTimed('LINK_CHROME_START', () => puppeteer.launch({
        executablePath,
        headless: true,
        userDataDir: join(directory, 'profile'),
        // Fail closed for the default context and any unexpected new context.
        // Only the explicit per-job context below may write to its private temp dir.
        downloadBehavior: { policy: 'deny' },
        timeout: 10000,
        env: {
          PATH: process.env.PATH,
          HOME: tmpdir(),
          TMPDIR: tmpdir(),
          LANG: 'C.UTF-8',
          ...(process.platform === 'win32'
            ? { SYSTEMROOT: process.env.SYSTEMROOT, WINDIR: process.env.WINDIR }
            : {}),
        },
        args: [
          '--proxy-server=' + proxy.url,
          '--proxy-bypass-list=<-loopback>',
          '--disable-quic',
          '--disable-background-networking',
          '--disable-dev-shm-usage',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        ],
      }));
      abort = () => {
        void closeBrowser().catch(() => {});
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) throw Error();
      const isolated = await browser.createBrowserContext({
        proxyServer: proxy.url,
        proxyBypassList: ['<-loopback>'],
        downloadBehavior: { policy: 'allowAndName', downloadPath: directory },
      });
      const page = await isolated.newPage();
      stage = 'browser_navigation';
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      let requests = 0,
        postOrigin: string | null = null,
        postRemaining = 0;
      let captured: Buffer | null = null;
      page.on('request', (request) => {
        void (async () => {
          if (
            request.url().startsWith('blob:') &&
            request.url().startsWith('blob:' + new URL(page.url()).origin + '/')
          )
            return request.continue();
          const u = publicLink(request.url());
          if (
            signal.aborted ||
            ++requests > 100 ||
            unsafeAction(decodeURIComponent(u.pathname)) ||
            ['image', 'media', 'font'].includes(request.resourceType())
          )
            return request.abort();
          if (request.method() !== 'GET' && request.method() !== 'HEAD') {
            if (
              request.method() !== 'POST' ||
              u.origin !== postOrigin ||
              postRemaining-- <= 0
            )
              return request.abort();
          }
          await request.continue();
        })().catch(() => {
          if (!request.isInterceptResolutionHandled())
            void request.abort().catch(() => {});
        });
      });
      page.on('response', (response) => {
        if (response.headers()['content-type']?.includes('application/pdf'))
          void (async () => {
            if (Number(response.headers()['content-length']) > LINK_MAX_BYTES)
              return;
            const bytes = await response.buffer();
            if (bytes.length <= LINK_MAX_BYTES) captured = bytes;
          })().catch(() => {});
      });
      const navigate = async (target: string) => {
        await pipelineTimed('LINK_CHROME_NAVIGATION', () =>
          page.goto(target, { waitUntil: 'domcontentloaded', timeout: 10000 })).catch(() => {});
        await new Promise((r) => setTimeout(r, 350));
      };
      await navigate(url);
      const downloaded = async () => {
        if (captured?.length) return this.checked(captured);
        for (const file of await readdir(directory)) {
          const path = join(directory, file);
          const info = await stat(path).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (!info) continue;
          if (info.size > LINK_MAX_BYTES)
            throw new LinkDownloadError('LINK_INVALID_FILE');
          if (!file.endsWith('.crdownload') && info.isFile()) {
            const bytes = await readFile(path).catch((error) => {
              if (error.code === 'ENOENT') return null;
              throw error;
            });
            if (bytes) return this.checked(bytes);
          }
        }
        return null;
      };
      let waitedForControls = false;
      for (let step = 0; step < 3;) {
        const existing = await downloaded();
        if (existing) return existing;
        if (signal.aborted) throw Error();
        stage = 'browser_selection';
        const data = await pipelineTimed('LINK_CHROME_DOM_READ', () => page.evaluate(() => {
          const visible = [
            ...document.querySelectorAll('a[href],button,input[type=submit]'),
          ]
            .filter(
              (n: HTMLElement) =>
                n.getClientRects().length &&
                getComputedStyle(n).visibility !== 'hidden',
            )
            .slice(0, 60);
          return {
            text: document.body.innerText.slice(0, 1600),
            title: document.title.slice(0, 180),
            hasFormInput: !!document.querySelector('input:not([type=hidden]):not([disabled]):not([hidden])'),
            candidates: visible.map((node: HTMLElement, i) => {
              node.setAttribute('data-keepintax-download', 'c' + i);
              return {
                id: 'c' + i,
                text: (
                  node.innerText ||
                  node.getAttribute('value') ||
                  node.getAttribute('aria-label') ||
                  ''
                )
                  .trim()
                  .slice(0, 160),
                tag: node.tagName,
                url: node.getAttribute('href') || undefined,
              };
            }),
          };
        }));
        this.assertPageAccessible(data.text);
        if (await page.$('input[type=password]'))
          throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
        const candidates = data.candidates.filter(
          (c) =>
            !unsafeAction(c.text) &&
            !unrelatedAction(c.text) &&
            !classifyDiscoveredLink(c.url ? c.url : '', c.text).skip &&
            (!c.url || !/^javascript:/i.test(c.url)),
        );
        const documentActions = candidates.filter(isDocumentCandidate);
        if (!documentActions.length &&
            accessChallenge(data.text, data.title || '', data.hasFormInput))
          throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
        const trace = pipelineTrace.getStore();
        if (trace) {
          await trace.record('LINK_CHROME_OBSERVATION', {
            reason: /הורדת מסמך pdf/i.test(data.text) ? 'LINK_CHROME_PDF_DOWNLOAD_PAGE' : 'LINK_CHROME_CONTROL_COUNTS',
            count: data.candidates.length,
            eligibleCount: candidates.length, documentActionCount: documentActions.length,
            downloadControlCount: candidates.filter(c => /download|להורדה|הורדת|הורד/i.test(c.text)).length,
          });
        }
        if (!documentActions.length) {
          // A model cannot select an action that passes the post-selection guard.
          // Allow one late render/download without repeating any clicks.
          if (!waitedForControls) {
            waitedForControls = true;
            await new Promise(resolve => setTimeout(resolve, 500));
            continue;
          }
          throw Object.assign(new LinkDownloadError('LINK_MANUAL_REQUIRED'), {
            diagnostic: { stage, reason: 'NO_SAFE_CANDIDATE' },
          });
        }
        step++;
        let choice = chooseDeterministically(candidates);
        if (!choice) {
          choice = await pipelineTimed('LINK_CHROME_MODEL_SELECTION', () => this.selector.choose(
            documentActions,
            data.text,
            metrics,
            signal,
            async () => {
              await context.assertAllowed();
              await context.reserveModel();
            },
            context,
          ));
        }
        const selected = candidates.find((c) => c.id === choice);
        if (
          !selected ||
          !isDocumentCandidate(selected) ||
          unsafeAction(selected.text)
        )
          throw Object.assign(new LinkDownloadError('LINK_MANUAL_REQUIRED'), {
            diagnostic: { stage: 'browser_selection', reason: choice === 'manual' ? 'MODEL_REQUESTED_MANUAL' : 'NO_SAFE_CANDIDATE' },
          });
        await context.assertAllowed();
        if (selected.url) publicLink(new URL(selected.url, page.url()).href);
        await context.reserveBrowserAction?.();
        postOrigin = new URL(page.url()).origin;
        postRemaining = 1;
        stage = 'browser_download';
        const file = await pipelineTimed('LINK_CHROME_DOWNLOAD_ACTION', async () => {
          await page
            .$eval(
              '[data-keepintax-download="' + choice + '"]',
              (node: HTMLElement) => node.click(),
            )
            .catch(() => {});
          for (let n = 0; n < 15 && !signal.aborted; n++) {
            await new Promise((r) => setTimeout(r, 100));
            const bytes = await downloaded();
            if (bytes) return bytes;
          }
          return null;
        });
        if (file) return file;
        postOrigin = null;
      }
      throw Object.assign(new LinkDownloadError('LINK_MANUAL_REQUIRED'), {
        diagnostic: { stage, reason: signal.aborted ? 'OVERALL_TIMEOUT' : 'NO_FILE_AFTER_SELECTION' },
      });
    } catch (error) {
      if (stage === 'browser_start' && unsupportedBrowserSandbox(error)) {
        this.sandboxUnavailable = true;
        failure = Object.assign(
          new LinkDownloadError('LINK_BROWSER_UNAVAILABLE'),
          {
            diagnostic: { stage, reason: 'SANDBOX_UNSUPPORTED' },
          },
        );
      } else {
        failure =
          error instanceof LinkDownloadError
            ? error
            : new LinkDownloadError(
                stage === 'browser_start'
                  ? 'LINK_BROWSER_UNAVAILABLE'
                  : 'LINK_DOWNLOAD_UNAVAILABLE',
              );
        Object.assign(failure, { diagnostic: linkFailure(stage, error) });
      }
      throw failure;
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
      try {
        if (browser) {
          try { cleanup.failed = !(await pipelineTimed('LINK_CHROME_CLOSE', closeBrowser)); } catch { cleanup.failed = true; }
        }
        if (proxy) {
          try { await within(proxy.close(), 1500); } catch { cleanup.failed = true; }
        }
        if (directory) {
          try {
            await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
          } catch { cleanup.failed = true; }
        }
      } finally {
        this.active--;
      }
      if (cleanup.failed && failure) {
        Object.assign(failure, { diagnostic: { ...linkFailure(stage, failure), cleanupFailed: true } });
      }
    }
  }
}
