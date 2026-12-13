import {
  BulkEntry,
  bulkInput,
  MAX_PREVIEW_INPUT_CHARS,
  planBulkGroups,
} from './bulk-preview.domain';

const entry = (id: number, text: string): BulkEntry => ({
  id,
  input: {
    amount: -10,
    currency: 'ILS',
    sources: [{ id: 'transaction', text }],
  },
});

it('admits the exact JSON character limit and splits before crossing it', () => {
  const head = entry(1, 'שורה "מצוטטת"\n');
  const overhead = JSON.stringify(bulkInput([head, entry(2, '')])).length;
  const tail = entry(2, 'x'.repeat(MAX_PREVIEW_INPUT_CHARS - overhead));
  const third = entry(3, 'עוד תנועה');
  expect(planBulkGroups([head, tail, third])).toEqual([
    { entries: [head, tail] },
    { entries: [third] },
  ]);
});

it('isolates an oversized single row and still admits its neighbors', () => {
  const first = entry(1, 'ראשונה');
  const oversized = entry(2, '"'.repeat(MAX_PREVIEW_INPUT_CHARS / 2));
  const last = entry(3, 'אחרונה');
  expect(planBulkGroups([first, oversized, last])).toEqual([
    { entries: [first] },
    { entries: [oversized], oversized: true },
    { entries: [last] },
  ]);
});
