import { providerSourceDeleted } from './consent/open-banking-connection';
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

export function normalizeAspspCode(value: unknown): string | undefined {
  const code = typeof value === 'string' || typeof value === 'number' ? String(value).trim().toUpperCase() : '';
  return /^[A-Z0-9]{2,5}$/.test(code) ? code : undefined;
}

export interface SourceIdentity {
  id: number;
  deleted: boolean;
  code?: string;
  product?: string;
  kind?: 'DEBIT' | 'CREDIT';
  last4?: string;
  accountId?: number;
  accountLast4?: string;
}

export function sourceIdentities(
  rows: UserSourceSyncState[], accounts: ProviderSource[], cards: ProviderSource[],
) {
  return rows.flatMap<SourceIdentity>(row => {
    const card = row.type === 'card';
    const item = (card ? cards : accounts).find(s => s?.resourceId && s.resourceId === row.resourceId);
    const savedCode = normalizeAspspCode(row.source?.aspspCode);
    if (!item) return savedCode ? [{id: row.sourceRecordId, code: savedCode, deleted: false}] : [];
    const code = normalizeAspspCode(item.aspspCode);
    const linked = card && item.consentId && code ? accounts.filter(a =>
      a?.consentId === item.consentId && normalizeAspspCode(a.aspspCode) === code && !providerSourceDeleted(a)) : [];
    const bank = linked.length === 1 ? rows.find(r => r.type === 'bank' &&
      r.resourceId && r.resourceId === linked[0].resourceId) : undefined;
    return [{
      id: row.sourceRecordId,
      deleted: providerSourceDeleted(item),
      code: savedCode ?? code,
      last4: (card ? item.maskedPan : item.iban)?.trim().match(/\d{4}$/)?.[0],
      product: card ? productLabel(item.product) : undefined,
      kind: card ? debitKind(item) : undefined,
      accountId: bank?.sourceRecordId,
      accountLast4: bank ? linked[0].iban?.trim().match(/\d{4}$/)?.[0] : undefined,
    }];
  });
}
