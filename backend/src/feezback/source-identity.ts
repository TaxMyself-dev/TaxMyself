import type { UserSourceSyncState } from '../transactions/user-source-sync-state.entity';

interface ProviderSource {
  resourceId: string;
  aspspCode?: string;
  consentId?: string;
  status?: string;
  product?: string;
  details?: string;
  iban?: string;
  maskedPan?: string;
}

function productLabel(value: unknown) {
  // Only use short product labels. Never forward numeric identifiers or raw details.
  if (typeof value !== 'string' || value.length > 80 || !/^[א-תa-zA-Z '"״׳.-]+$/.test(value)) return;
  return value.trim() || undefined;
}

function debitKind(source: ProviderSource) {
  try {
    const kind = JSON.parse(source.details || '{}')?.cardType;
    if (kind === 'DEBIT' || kind === 'CREDIT') return kind;
  } catch { /* Provider-specific descriptions may be plain text. */ }
}

export function sourceIdentities(
  rows: UserSourceSyncState[], accounts: ProviderSource[], cards: ProviderSource[],
) {
  return rows.flatMap(row => {
    const card = row.type === 'card';
    const item = (card ? cards : accounts).find(s => s?.resourceId && s.resourceId === row.resourceId);
    if (!item) return [];
    const code = String(item.aspspCode ?? '');
    const linked = card && item.consentId && code ? accounts.filter(a =>
      a?.consentId === item.consentId && String(a.aspspCode) === code && a.status !== 'deleted') : [];
    const bank = linked.length === 1 ? rows.find(r => r.type === 'bank' &&
      r.resourceId && r.resourceId === linked[0].resourceId) : undefined;
    return [{
      id: row.sourceRecordId,
      deleted: item.status === 'deleted',
      code: /^[A-Z0-9]{2,5}$/.test(code) ? code : undefined,
      last4: (card ? item.maskedPan : item.iban)?.trim().match(/\d{4}$/)?.[0],
      product: card ? productLabel(item.product) : undefined,
      kind: card ? debitKind(item) : undefined,
      accountId: bank?.sourceRecordId,
      accountLast4: bank ? linked[0].iban?.trim().match(/\d{4}$/)?.[0] : undefined,
    }];
  });
}
