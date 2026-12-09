import { PdfInspectionService } from './pdf-inspection.service';
import { runIsolatedPdfParser } from './pdf-parser-process';
jest.mock('./pdf-parser-process', () => ({ runIsolatedPdfParser: jest.fn() }));
const parse = runIsolatedPdfParser as jest.Mock;
afterEach(() => {
  delete process.env.PDF_INSPECTION_MAX_CONCURRENCY;
  jest.clearAllMocks();
});
function result(kind = 'readable') {
  return kind === 'readable' ? { kind, pages: 2 } : { kind };
}
function completed(kind = 'readable') {
  parse.mockImplementation(async (_b, _m, _t, _d, closed) => {
    closed();
    return result(kind);
  });
}
it('reuses same verified bytes across downloader and storage without exposing a mutable cached result', async () => {
  completed();
  const s = new PdfInspectionService(),
    b = Buffer.from('%PDF-test');
  const a = await s.inspect(b);
  (a as any).pages = 99;
  expect(await s.inspect(b)).toEqual(result());
  expect(parse).toHaveBeenCalledTimes(1);
  b[b.length - 1] = 65;
  await s.inspect(b);
  expect(parse).toHaveBeenCalledTimes(2);
  await s.inspect(Buffer.from(b));
  expect(parse).toHaveBeenCalledTimes(3);
});
it.each(['limit', 'invalid', 'unavailable'])(
  'does not retain transient or failed %s results',
  async (kind) => {
    completed(kind);
    const s = new PdfInspectionService(),
      b = Buffer.from('%PDF-test');
    await s.inspect(b);
    await s.inspect(b);
    expect(parse).toHaveBeenCalledTimes(2);
  },
);
it('coalesces overlapping checks of the same buffer', async () => {
  let done: any;
  parse.mockImplementation(() => new Promise((r) => (done = r)));
  const s = new PdfInspectionService(),
    b = Buffer.from('%PDF-test');
  const one = s.inspect(b),
    two = s.inspect(b);
  await Promise.resolve();
  done(result());
  await Promise.all([one, two]);
  expect(parse).toHaveBeenCalledTimes(1);
});
it('excludes queue wait from parser deadline and holds slot until actual child close', async () => {
  process.env.PDF_INSPECTION_MAX_CONCURRENCY = '1';
  const calls: any[] = [];
  parse.mockImplementation(
    (...args: any[]) => new Promise((resolve) => calls.push({ args, resolve })),
  );
  const s = new PdfInspectionService(),
    one = s.inspect(Buffer.from('%PDF-first')),
    two = s.inspect(Buffer.from('%PDF-second'));
  await Promise.resolve();
  expect(calls).toHaveLength(1);
  expect(calls[0].args[2]).toBe(15000);
  calls[0].resolve(result('limit'));
  await one;
  expect(calls).toHaveLength(1);
  calls[0].args[4]();
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toHaveLength(2);
  calls[1].args[4]();
  calls[1].resolve(result());
  await two;
});
