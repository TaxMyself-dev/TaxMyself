import { DataSource } from 'typeorm';
import { DocumentAiStore } from './document-ai.store';
import { DocumentAiWorker } from './document-ai.worker';
import { CapacityProfile } from './document-ai.capacity';
import { AnalysisJob, AnalysisResultFenceError } from './document-ai.types';

// Opt-in only. Never load dotenv, AppModule or shared database configuration.
const enabled = process.env.DOCUMENT_AI_MYSQL_LOCK_TEST_PORT === '33422';
(enabled ? describe : describe.skip)(
  'capacity row lock upgrade regression (disposable MySQL 8)',
  () => {
    let db: DataSource;
    let store: DocumentAiStore;
    let initialized = false;
    const previousScope = process.env.EMAIL_WORKER_SCOPE;
    const p: CapacityProfile = {
      provider: 'anthropic',
      model: 'synthetic',
      key: 'lock-test',
      concurrency: 6,
      rpm: 100,
      itpm: 10000,
      otpm: 10000,
      pdfPageTokens: 100,
      imageTokens: 100,
      maxOutputTokens: 10,
    };
    const outcome = {
      invoices: [],
      rawResponse: 'synthetic already-returned answer',
      providerRequestId: 'fake-request',
      usage: { input: 50, output: 5 },
    };
    const jobName = (i: number) => 'job-' + i;
    function errno(error: any): number | undefined {
      for (let n = 0; error && n < 8; n++, error = error.cause) {
        if (error.driverError?.errno) return error.driverError.errno;
        if (error.errno) return error.errno;
      }
    }
    async function seed(n: number, state = 'PREPARING') {
      for (let i = 0; i < n; i++)
        await db.query(
          'INSERT INTO document_processing_jobs (id,owner,business,provider,capacity_key,content_hash,policy_version,state,lease_token,lease_expires_at,attempt_id,reserved_input,reserved_output) VALUES (?,?,?,?,?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 3 MINUTE),?,?,?)',
          [
            jobName(i),
            'owner',
            'business',
            p.provider,
            p.key,
            'hash-' + i,
            'policy',
            state,
            state === 'READY' || state === 'RESULT_SAVED' ? null : 'lease-' + i,
            state === 'IN_FLIGHT' ? 'attempt-' + i : null,
            100,
            10,
          ],
        );
      if (state === 'READY' || state === 'RESULT_SAVED')
        await db.query(
          'UPDATE document_processing_jobs SET lease_expires_at=NULL',
        );
    }
    async function frozenCapacity(
      requests = p.rpm,
      input = p.itpm,
      output = p.otpm,
    ) {
      // Future at freezes refill while concurrent reservations/refunds are checked exactly.
      await db.query('INSERT INTO document_ai_capacity VALUES (?,?)', [
        p.key,
        JSON.stringify({
          at: Date.now() + 60000,
          requests,
          input,
          output,
          lastBulkTenant: 'preserved',
        }),
      ]);
    }
    async function capacity() {
      const [row] = await db.query(
        'SELECT state_json FROM document_ai_capacity WHERE capacity_key=?',
        [p.key],
      );
      return typeof row.state_json === 'string'
        ? JSON.parse(row.state_json)
        : row.state_json;
    }
    beforeAll(async () => {
      delete process.env.EMAIL_WORKER_SCOPE;
      db = new DataSource({
        type: 'mysql',
        host: '127.0.0.1',
        port: 33422,
        username: 'root',
        password: '',
        database: 'document_ai_lock_test',
        timezone: 'Z',
        synchronize: false,
        extra: { connectionLimit: 16 },
      });
      await db.initialize();
      const [identity] = await db.query(
        'SELECT DATABASE() db,VERSION() version,@@hostname hostname,@@global.innodb_deadlock_detect detect',
      );
      if (
        identity.db !== 'document_ai_lock_test' ||
        !identity.version.startsWith('8.') ||
        identity.hostname !== 'kt-ai-lock-test' ||
        Number(identity.detect) !== 1
      )
        throw Error('Unsafe disposable MySQL test target');
      await db.query(
        'CREATE TABLE document_ai_capacity (capacity_key VARCHAR(90) PRIMARY KEY,state_json JSON NULL) ENGINE=InnoDB',
      );
      await db.query(`CREATE TABLE document_processing_jobs (
      id VARCHAR(36) PRIMARY KEY, sequence BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
      owner VARCHAR(90),business VARCHAR(90),provider VARCHAR(20),capacity_key VARCHAR(90),model VARCHAR(90) DEFAULT 'synthetic',
      filename VARCHAR(90) DEFAULT 'synthetic.pdf',mime_type VARCHAR(90) DEFAULT 'application/pdf',
      content_hash VARCHAR(90),policy_version VARCHAR(90),purpose VARCHAR(32) DEFAULT 'DOCUMENT',
      state VARCHAR(32),interactive TINYINT DEFAULT 0,attempts INT DEFAULT 0,completion_attempts INT DEFAULT 0,
      lease_token VARCHAR(36),lease_expires_at DATETIME(3),attempt_id VARCHAR(36),
      reserved_input INT,reserved_output INT,next_at DATETIME(3),expires_at DATETIME(3),
      started_at DATETIME(3),ai_started_at DATETIME(3),finished_at DATETIME(3),created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
      error_code VARCHAR(100),claim_id INT,result_json JSON,usage_json JSON,timings_json JSON,completion_json JSON,context_json JSON
    ) ENGINE=InnoDB`);
      initialized = true;
      store = new DocumentAiStore(db);
    }, 30000);
    beforeEach(async () => {
      await db.query('DELETE FROM document_processing_jobs');
      await db.query('DELETE FROM document_ai_capacity');
    });
    afterAll(async () => {
      if (initialized) {
        await db.query('DROP TABLE document_processing_jobs');
        await db.query('DROP TABLE document_ai_capacity');
      }
      if (db?.isInitialized) await db.destroy();
      if (previousScope === undefined) delete process.env.EMAIL_WORKER_SCOPE;
      else process.env.EMAIL_WORKER_SCOPE = previousScope;
    });
    it('reproduces error1213 with the old INSERT IGNORE then shared-to-exclusive upgrade', async () => {
      await frozenCapacity();
      let arrived = 0,
        release: () => void;
      const barrier = new Promise<void>((r) => (release = r));
      const results = await Promise.allSettled(
        [0, 1].map(async () => {
          const q = db.createQueryRunner();
          await q.connect();
          await q.query('SET SESSION innodb_lock_wait_timeout=5');
          await q.startTransaction();
          try {
            await q.query(
              'INSERT IGNORE INTO document_ai_capacity (capacity_key,state_json) VALUES (?,NULL)',
              [p.key],
            );
            if (++arrived === 2) release();
            await barrier;
            await q.query(
              'SELECT state_json FROM document_ai_capacity WHERE capacity_key=? FOR UPDATE',
              [p.key],
            );
            await q.commitTransaction();
          } catch (error) {
            if (q.isTransactionActive) await q.rollbackTransaction();
            throw error;
          } finally {
            await q.release();
          }
        }),
      );
      expect(
        results.filter(
          (x) => x.status === 'rejected' && errno(x.reason) === 1213,
        ),
      ).toHaveLength(1);
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    });
    it.each([4, 6, 12])(
      'saves %i simultaneous returned results repeatedly without deadlock or lost refunds',
      async (n) => {
        for (let round = 0; round < 5; round++) {
          await db.query('DELETE FROM document_processing_jobs');
          await db.query('DELETE FROM document_ai_capacity');
          await frozenCapacity(80, 8000, 8000);
          await seed(n, 'IN_FLIGHT');
          const jobs = await db.query(
            'SELECT * FROM document_processing_jobs ORDER BY sequence',
          );
          await Promise.all(
            jobs.map((j: AnalysisJob) => store.saveResult(j, p, outcome, {})),
          );
          const rows = await db.query(
            'SELECT state,result_json FROM document_processing_jobs',
          );
          expect(rows).toHaveLength(n);
          expect(
            rows.every(
              (r: any) => r.state === 'RESULT_SAVED' && r.result_json !== null,
            ),
          ).toBe(true);
          const state = await capacity();
          expect(state.requests).toBe(80);
          expect(state.input).toBe(8000 + n * 50);
          expect(state.output).toBe(8000 + n * 5);
          expect(state.lastBulkTenant).toBe('preserved');
        }
      },
    );
    it('adopts the same saved result after acknowledgement loss without refunding twice', async () => {
      await frozenCapacity(80, 8000, 8000);
      await seed(1, 'IN_FLIGHT');
      const [j] = await db.query('SELECT * FROM document_processing_jobs');
      await Promise.all(
        [{ ...j }, { ...j }].map((job) =>
          store.saveResult(job, p, outcome, {}),
        ),
      );
      expect((await capacity()).input).toBe(8050);
      expect((await capacity()).output).toBe(8005);
    });
    it('keeps the attempt fence and existing capacity state when a stale save is rejected', async () => {
      await frozenCapacity(80, 8000, 8000);
      await seed(1, 'IN_FLIGHT');
      const [j] = await db.query('SELECT * FROM document_processing_jobs');
      await expect(
        store.saveResult({ ...j, attempt_id: 'stale' }, p, outcome, {}),
      ).rejects.toBeInstanceOf(AnalysisResultFenceError);
      const [row] = await db.query(
        'SELECT state,result_json FROM document_processing_jobs',
      );
      expect(row.state).toBe('IN_FLIGHT');
      expect(row.result_json).toBeNull();
      expect((await capacity()).input).toBe(8000);
    });
    it('initializes an absent profile once without replacing concurrent state', async () => {
      await seed(6, 'IN_FLIGHT');
      const jobs = await db.query('SELECT * FROM document_processing_jobs');
      await Promise.all(
        jobs.map((j: AnalysisJob) => store.saveResult(j, p, outcome, {})),
      );
      const rows = await db.query(
        'SELECT * FROM document_ai_capacity WHERE capacity_key=?',
        [p.key],
      );
      expect(rows).toHaveLength(1);
      const [count] = await db.query(
        "SELECT COUNT(*) n FROM document_processing_jobs WHERE state='RESULT_SAVED'",
      );
      expect(Number(count.n)).toBe(6);
    });
    it.each(['READY', 'RESULT_SAVED'])(
      'serializes global %s admission and preserves the six-job ceiling',
      async (state) => {
        await seed(12, state);
        const claims = await Promise.all(
          Array.from({ length: 12 }, () =>
            state === 'READY' ? store.claimNext(p) : store.claimCompletion(p),
          ),
        );
        const admitted = claims.filter(Boolean);
        expect(admitted).toHaveLength(6);
        expect(new Set(admitted.map((j) => (j as AnalysisJob).id)).size).toBe(
          6,
        );
        const [row] = await db.query(
          "SELECT COUNT(*) n FROM document_processing_jobs WHERE state IN ('PREPARING','COMPLETING')",
        );
        expect(Number(row.n)).toBe(6);
      },
    );
    it('runs six real workers with simultaneous mock AI replies, saving each reply with one provider call', async () => {
      await frozenCapacity();
      await seed(6);
      const jobs = await db.query('SELECT * FROM document_processing_jobs');
      let count = 0,
        release: () => void;
      const barrier = new Promise<void>((r) => (release = r));
      const provider = {
        id: p.provider,
        analyze: jest.fn(async () => {
          if (++count === 6) release();
          await barrier;
          return outcome;
        }),
      };
      const executor: any = {
        prepareQueuedAnalysis: jest.fn(async () => ({
          bytes: Buffer.from('synthetic'),
          mimeType: 'application/pdf',
          catalog: [],
          gmailPolicy: false,
          estimatedInput: 100,
          maxOutputTokens: 10,
        })),
        completeQueuedAnalysis: jest.fn(async () => ({ ok: true })),
        recordQueuedFailure: jest.fn(),
      };
      const worker = new DocumentAiWorker(store, executor, [provider]);
      const saves = jest.spyOn(store, 'saveResult');
      await Promise.all(jobs.map((j: AnalysisJob) => worker.run(j, p)));
      const rows = await db.query(
        'SELECT state,result_json FROM document_processing_jobs',
      );
      expect(
        rows.every(
          (r: any) => r.state === 'COMPLETED' && r.result_json !== null,
        ),
      ).toBe(true);
      expect(provider.analyze).toHaveBeenCalledTimes(6);
      expect(saves).toHaveBeenCalledTimes(6);
      expect(executor.recordQueuedFailure).not.toHaveBeenCalled();
      saves.mockRestore();
    });
  },
);
