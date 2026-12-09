import { spawn } from 'child_process';

export type IsolatedPdfResult =
  | { kind: 'readable'; pages: number }
  | { kind: 'text'; pages: number; text: string }
  | { kind: 'password_required' | 'invalid' | 'limit' | 'unavailable' };

// This program is passed to the same Node executable, with no Nest bootstrap,
// application credentials, console output or user-controlled source code.
const PROGRAM = String.raw`
const startedAt = Date.now();
const cpuStart = process.cpuUsage();
const timings = {};
const mark = name => { timings[name] = Date.now()-startedAt; };
const chunks = [];
let length = 0;
process.stdin.on('data', bytes => {
  length += bytes.length;
  if (length > 15 * 1024 * 1024) process.exit(2);
  chunks.push(bytes);
});
process.stdin.on('end', async () => {
  mark('inputReceivedMs');
  let task, document, result;
  try {
    const pdfjs = require(process.argv[1]);
    mark('libraryLoadedMs');
    // pdf.js 1.10 reads these from PDFJS globals, NOT getDocument options.
    pdfjs.PDFJS.disableFontFace = true;
    pdfjs.PDFJS.isEvalSupported = false;
    pdfjs.PDFJS.disableWorker = true;
    pdfjs.PDFJS.verbosity = 0;
    task = pdfjs.getDocument({data: new Uint8Array(Buffer.concat(chunks)), stopAtErrors: true, nativeImageDecoderSupport: pdfjs.NativeImageDecoding.NONE});
    document = await (task.promise || task);
    mark('documentOpenedMs');
    const pages = document.numPages;
    if (!Number.isInteger(pages) || pages < 1) result = {kind:'invalid'};
    else if (process.argv[2] === 'inspect') {
      if (pages > 100) result = {kind:'limit'};
      else {
        for(let i=1;i<=pages;i++) {
          const page=await document.getPage(i);
          await page.getOperatorList();
          page.cleanup && page.cleanup();
        }
        mark('pagesCheckedMs');
        result={kind:'readable',pages};
      }
    } else {
      let text='';
      for(let i=1;i<=Math.min(pages,3) && text.length<20000;i++) {
        const page=await document.getPage(i);
        const content=await page.getTextContent({normalizeWhitespace:false,disableCombineTextItems:false});
        let lastY;
        for(const item of content.items) {
          text += lastY === undefined || lastY === item.transform[5] ? item.str : '\n'+item.str;
          lastY=item.transform[5];
          if(text.length>=20000)break;
        }
        text+='\n';
        page.cleanup && page.cleanup();
      }
      result={kind:'text',pages,text:text.slice(0,20000)};
    }
  } catch(error) {
    result={kind:error && error.name==='PasswordException'?'password_required':'invalid'};
  } finally {
    try { if(task && task.destroy) await task.destroy(); else if(document && document.destroy) await document.destroy(); } catch {}
  }
  const cpu = process.cpuUsage(cpuStart);
  const processCpu = process.cpuUsage();
  const diagnostic = {timings, childElapsedMs:Date.now()-startedAt, parseCpuMs:(cpu.user+cpu.system)/1000, processCpuMs:(processCpu.user+processCpu.system)/1000};
  if(process.send) process.send({...result,diagnostic}, () => process.disconnect());
});
`;

export interface PdfParserDiagnostic {
  mode: 'inspect' | 'text';
  elapsedMs: number;
  termination: 'closed' | 'deadline' | 'process_error';
  child?: {
    timings: Record<string, number>;
    childElapsedMs: number;
    parseCpuMs: number;
    processCpuMs: number;
  };
}

/** Crash/resource boundary, not a filesystem or network security sandbox. */
export function runIsolatedPdfParser(
  bytes: Uint8Array,
  mode: 'inspect' | 'text',
  timeoutMs = 15000,
  observe?: (diagnostic: PdfParserDiagnostic) => void,
  onProcessClosed?: () => void,
): Promise<IsolatedPdfResult> {
  if (!bytes?.length) {
    onProcessClosed?.();
    return Promise.resolve({ kind: 'invalid' });
  }
  if (bytes.length > 15 * 1024 * 1024) {
    onProcessClosed?.();
    return Promise.resolve({ kind: 'limit' });
  }
  let parser: string;
  try {
    parser = require.resolve('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js');
  } catch {
    onProcessClosed?.();
    return Promise.resolve({ kind: 'unavailable' });
  }
  const startedAt = performance.now();
  return new Promise((resolve) => {
    let diagnostic: PdfParserDiagnostic['child'];
    let done = false,
      reply: IsolatedPdfResult,
      received = false,
      timer: NodeJS.Timeout;
    let child: ReturnType<typeof spawn>;
    let killTimer: NodeJS.Timeout;
    const finish = (
      result: IsolatedPdfResult,
      terminate = false,
      termination: PdfParserDiagnostic['termination'] = 'closed',
    ) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (terminate) {
        try {
          child?.kill();
          killTimer = setTimeout(() => {
            try {
              child?.kill('SIGKILL');
            } catch {}
          }, 1000);
          killTimer.unref?.();
        } catch {}
      }
      try {
        observe?.({
          mode,
          elapsedMs: performance.now() - startedAt,
          termination,
          child: diagnostic,
        });
      } catch {}
      resolve(result);
    };
    try {
      child = spawn(
        process.execPath,
        [
          '--max-old-space-size=256',
          '--unhandled-rejections=strict',
          '-e',
          PROGRAM,
          parser,
          mode,
        ],
        {
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'ignore', 'ipc'],
          env: {
            SystemRoot: process.env.SystemRoot,
            WINDIR: process.env.WINDIR,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
          },
        },
      );
      timer = setTimeout(
        () => finish({ kind: 'limit' }, true, 'deadline'),
        timeoutMs,
      );
      child.on('message', (message: any) => {
        if (received) {
          finish({ kind: 'invalid' }, true);
          return;
        }
        received = true;
        const d = message?.diagnostic;
        if (
          d &&
          [d.childElapsedMs, d.parseCpuMs, d.processCpuMs].every(
            (v) => Number.isFinite(v) && v >= 0,
          ) &&
          d.timings &&
          typeof d.timings === 'object'
        ) {
          const timings: Record<string, number> = {};
          for (const key of [
            'inputReceivedMs',
            'libraryLoadedMs',
            'documentOpenedMs',
            'pagesCheckedMs',
          ]) {
            if (Number.isFinite(d.timings[key]) && d.timings[key] >= 0)
              timings[key] = d.timings[key];
          }
          diagnostic = {
            timings,
            childElapsedMs: d.childElapsedMs,
            parseCpuMs: d.parseCpuMs,
            processCpuMs: d.processCpuMs,
          };
        }
        if (
          message &&
          ['password_required', 'invalid', 'limit'].includes(message.kind)
        )
          reply = { kind: message.kind };
        else if (
          message &&
          Number.isInteger(message.pages) &&
          message.pages > 0
        ) {
          if (
            mode === 'inspect' &&
            message.kind === 'readable' &&
            message.pages <= 100
          )
            reply = { kind: 'readable', pages: message.pages };
          if (
            mode === 'text' &&
            message.kind === 'text' &&
            typeof message.text === 'string' &&
            message.text.length <= 20000
          )
            reply = { kind: 'text', pages: message.pages, text: message.text };
        }
      });
      // A payload alone is not success: a late parser crash must still fail closed.
      child.once('close', (code) => {
        clearTimeout(killTimer);
        onProcessClosed?.();
        finish(code === 0 && reply ? reply : { kind: 'invalid' });
      });
      child.once('error', () =>
        finish({ kind: 'unavailable' }, true, 'process_error'),
      );
      child.stdin.on('error', () => finish({ kind: 'invalid' }, true));
      child.stdin.end(bytes);
    } catch {
      if (!child) onProcessClosed?.();
      finish({ kind: 'unavailable' }, true, 'process_error');
    }
  });
}
