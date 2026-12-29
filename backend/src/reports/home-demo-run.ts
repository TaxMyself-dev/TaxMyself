import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { DemoRecord, OnboardingDemoConnections, decodeDemoPayload } from '../demo-data/onboarding/connection.service';
import { DemoAttempt } from '../demo-data/onboarding/connection.domain';
import { webinar } from '../demo-data/onboarding/webinar-scenario';
import { fileKey } from '../demo-data/onboarding/webinar-links';
import { OnboardingSession } from '../shared/onboarding-isolation';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { summarizeHome } from './home-beta.model';

// The existing demo attempt owns the cursor, receipt ids and reset generation.
// Never pass synthetic ids to a real email worker or create a real owner lock.
export function demoIntroduction(db: DataSource, req: AuthenticatedRequest, business: string,
    acknowledge?: {key: string}) {
  const connections = new OnboardingDemoConnections(db);
  return connections.withOwner(req, async (manager, root) => {
    if (root.business_number !== business) throw new ForbiddenException();
    const [row]: DemoRecord[] = await manager.query(
      `SELECT * FROM demo_connection_attempt WHERE owner_uid=? AND business_number=?
       AND generation=? AND record_kind='attempt'
       AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.provider'))='gmail'
       AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.authorization'))='verified'
       ORDER BY created_at DESC,id DESC LIMIT 1`, [root.owner_uid, business, root.generation]);
    if (!row) return null;
    const attempt: DemoAttempt & { homeAcknowledged?: boolean } = decodeDemoPayload(row);
    if (attempt.origin !== 'onboarding' || attempt.generation !== root.generation || attempt.mailboxKey !== 'primary' ||
        attempt.imported === 'not_started') return null;
    const scenario = webinar(root);
    const session: OnboardingSession = {
      key: row.id, business, startDate: scenario.from, endDate: scenario.to,
      state: attempt.imported === 'running' ? 'running' : attempt.imported === 'failed' ? 'failed' : 'completed',
      saving: false, acknowledged: !!attempt.homeAcknowledged, runIds: [],
    };
    if (acknowledge) {
      if (acknowledge.key !== row.id || session.state === 'running') throw new ConflictException();
      attempt.homeAcknowledged = true;
      await connections.save(manager, row, attempt);
    }
    return {session, root, attempt, scenario};
  });
}

export function demoHomeMailRun(demo: Awaited<ReturnType<typeof demoIntroduction>>,
    docs: ExtractedDocument[], rows: ReturnType<typeof summarizeHome>['rows']) {
  const {session, root, attempt, scenario} = demo;
  const active = session.state === 'running';
  const collected = new Set(attempt.documents);
  const stored = new Map(docs.filter(d => collected.has(d.id)).map(d => [d.driveFileId, d]));
  const matches = new Set(rows.flatMap(row => row.documentIds));
  const fixtures = scenario.documents.filter(d => d.documentDate >= (attempt.from ?? scenario.from)
    && d.documentDate <= (attempt.to ?? scenario.to));
  const offset = attempt.progress?.completed ?? 0;
  const processed = fixtures.slice(0, offset).flatMap(f => {
    const doc = stored.get(fileKey(root, f.fixtureId));
    if (!doc) return [];
    return [{key: f.fixtureId, id: doc.id, name: doc.supplier || f.supplier,
      amount: Number(doc.amount), currency: doc.currency, hasFile: true,
      state: matches.has(doc.id) ? 'matched' as const : 'unmatched' as const}];
  });
  // Only the next synthetic batch is in flight. A match requires a persisted Home link.
  const stages = ['analyzing', 'matching', 'saving', 'queued'] as const;
  const pending = active ? fixtures.slice(offset, offset + 4).map((f, i) => ({
    key: f.fixtureId, id: null, name: f.supplier, amount: f.amount, currency: f.currency,
    hasFile: false, state: 'processing' as const, stage: i === 0 ? stages[Math.floor(offset / 4) % stages.length] : 'queued' as const,
  })) : [];
  return {ids: [session.key], active, scanning: active && offset + pending.length < fixtures.length,
    attention: session.state === 'failed', documents: [...processed, ...pending]};
}
