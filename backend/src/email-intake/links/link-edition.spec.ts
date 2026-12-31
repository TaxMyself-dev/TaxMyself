import { inspectEdition, receiptEdition } from './link-edition';
import { extractDocumentLinks } from './link-policy';
import { extractPdfText } from '../../integrations/utils/pdf-text-extraction.util';

jest.mock('../../integrations/utils/pdf-text-extraction.util', () => ({ extractPdfText: jest.fn() }));

const body = (mark: string) => 'קבלה מספר 1234567 ' + mark +
  ' עמותה לדוגמה מספר 987654321 תאריך 15/01/2026 אמצעי תשלום אשראי סכום ששולם 120.00 שקלים';
const part = (mimeType: string, data: string) => ({
  mimeType, body: { data: Buffer.from(data).toString('base64url') },
});

it('places a direct original before a tracker and keeps the copy as fallback', () => {
  const links = extractDocumentLinks({payload: { parts: [
    part('text/html', '<a href="https://example.org/copy">להורדת עותק הקבלה שלך</a> מעוניינים להוריד את קבלת המקור? לחצו <a href="https://example.org/tracker">כאן</a>'),
    part('text/plain', 'מעוניינים להוריד את קבלת המקור?\nלחצו כאן\n(https://www.jgive.com/download_invoice/test)'),
  ]}} as any);
  expect(links.map(x => [x.url,x.edition,x.deferred])).toEqual([
    ['https://www.jgive.com/download_invoice/test','original',undefined],
    ['https://example.org/tracker','original',undefined],
    ['https://example.org/copy','copy','LINK_COPY_FALLBACK'],
  ]);
});

it('keeps a standalone copy, excludes navigation and retains explicit PDF paths', () => {
  const links = extractDocumentLinks({payload: part('text/html',
    '<a href="https://example.org/doc">להורדת עותק הקבלה שלך</a>' +
    '<a href="https://example.org/msg">view in browser</a>' +
    '<a href="https://example.org/doc.pdf">view in browser</a>')} as any);
  expect(links.find(x => x.edition === 'copy')?.deferred).toBeUndefined();
  expect(links.filter(x => !x.skip).map(x => x.url)).toEqual(['https://example.org/doc','https://example.org/doc.pdf']);
});

it('requires identical text apart from one verified marker', () => {
  const original = receiptEdition(body('מקור'),'original')!;
  expect(original.kind).toBe('original');
  expect(receiptEdition(body('עותק'),'copy')?.fingerprint).toBe(original.fingerprint);
  for (const changed of ['120.00','1234567','987654321'])
    expect(receiptEdition(body('עותק').replace(changed,'654321'),'copy')?.fingerprint).not.toBe(original.fingerprint);
  for (const marker of ['עותק', 'מקור העתק', '', 'מקורי'])
    expect(receiptEdition(body(marker),'original')).toBeUndefined();
  expect(receiptEdition('קבלה מקור','original')).toBeUndefined();
});

it('retains unverified PDFs and avoids parsing ordinary links', async () => {
  const parse = extractPdfText as jest.Mock;
  const content = Buffer.from('fixture');
  await inspectEdition(content, undefined);
  expect(parse).not.toHaveBeenCalled();
  parse.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({outcome:'EXTRACTED',pages:2,text:body('מקור')});
  expect(await inspectEdition(content,'original')).toBeUndefined();
  expect(await inspectEdition(content,'original')).toBeUndefined();
});
