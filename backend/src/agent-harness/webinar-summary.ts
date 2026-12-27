import type { TransactionRow } from './agent-domain.types';

// Only filtered rows already returned by the owner's cache participate.
// The chat must never read dormant fixture data or the answer key.
export function webinarSummary(
  rows: TransactionRow[],
  evidence: Map<number, { personal: boolean; document: boolean }>,
) {
  const months = new Map<
    string,
    {
      month: string;
      businessIn: number;
      householdIn: number;
      businessOut: number;
      householdOut: number;
      unclassifiedOut: number;
      subscriptions: number;
      net: number;
    }
  >();
  const missingDocuments: { date: string; merchant: string; amount: number }[] =
    [];
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    const item = months.get(month) ?? {
      month,
      businessIn: 0,
      householdIn: 0,
      businessOut: 0,
      householdOut: 0,
      unclassifiedOut: 0,
      subscriptions: 0,
      net: 0,
    };
    const value = Math.round(100 * row.amount);
    item.net += value;
    const info = evidence.get(row.id);
    if (value >= 0) {
      if (row.merchant === 'משכורת עמית – חצי משרה' || row.merchant === 'משכורת – אולפני מפרץ בע״מ') item.householdIn += value;
      else item.businessIn += value;
    } else if (row.state === 'unclassified') item.unclassifiedOut -= value;
    else if (info?.personal) item.householdOut -= value;
    else {
      item.businessOut -= value;
      if (
        [
          'Adobe Premiere Pro',
          'After Effects',
          'Artlist',
          'גיבוי ענן', // Existing webinar imports
          'CloudNest Backup',
          'Dropbox Plus',
          'Dropbox Business',
          'Adobe After Effects',
          'Autodesk AutoCAD',
          'Trimble SketchUp Pro',
          'AutoCAD',
          'SketchUp',
          'Adobe Acrobat',
        ].includes(row.merchant)
      )
        item.subscriptions -= value;
      if (!info?.document)
        missingDocuments.push({
          date: row.date,
          merchant: row.merchant,
          amount: -row.amount,
        });
    }
    months.set(month, item);
  }
  return {
    currency: 'ILS',
    months: [...months.values()].map(({ month, ...fields }) => ({
      month,
      ...Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, v / 100]),
      ) as typeof fields,
    })),
    missingDocuments,
  };
}
