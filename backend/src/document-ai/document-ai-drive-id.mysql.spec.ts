import { DataSource, QueryRunner } from 'typeorm';
import { DocumentAiStore } from './document-ai.store';

// No dotenv/application bootstrap: only this disposable loopback database is allowed.
const enabled = process.env.DRIVE_ID_MYSQL_TEST_PORT === '33421';
(enabled ? describe : describe.skip)(
  'document repair exact Drive IDs (MySQL 8)',
  () => {
    let db: DataSource;
    let runner: QueryRunner;
    let store: DocumentAiStore;
    beforeAll(async () => {
      db = new DataSource({
        type: 'mysql',
        host: '127.0.0.1',
        port: 33421,
        username: 'root',
        password: '',
        database: 'drive_id_comparison_test',
        synchronize: false,
      });
      await db.initialize();
      runner = db.createQueryRunner();
      await runner.connect();
      const [identity] = await runner.query(
        'SELECT DATABASE() AS db, VERSION() AS version',
      );
      if (
        identity.db !== 'drive_id_comparison_test' ||
        !identity.version.startsWith('8.')
      )
        throw new Error('Unsafe MySQL test target');
      // Connection-local fixtures can never replace application tables.
      await runner.query(`CREATE TEMPORARY TABLE document_processing_jobs (
      id varchar(36) PRIMARY KEY, sequence int NOT NULL, state varchar(32), purpose varchar(32),
      owner varchar(255), business varchar(255), context_json json,
      claim_id int, drive_file_id varchar(255)
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
      await runner.query(`CREATE TEMPORARY TABLE extracted_document (
      id int PRIMARY KEY, drive_file_id varchar(255), status varchar(32)
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await runner.query(`CREATE TEMPORARY TABLE imported_documents (
      id int PRIMARY KEY, firebase_id varchar(255), business_number varchar(255), email_work_state varchar(32)
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
      store = new DocumentAiStore({
        query: (sql: string, params: any[]) => runner.query(sql, params),
      } as any);
    }, 30000);
    afterAll(async () => {
      if (runner) await runner.release();
      if (db?.isInitialized) await db.destroy();
    });
    beforeEach(async () => {
      for (const table of [
        'document_processing_jobs',
        'extracted_document',
        'imported_documents',
      ])
        await runner.query(`DELETE FROM ${table}`);
      await runner.query(`INSERT INTO document_processing_jobs VALUES
      ('job',1,'UNKNOWN','DOCUMENT','owner','business',NULL,10,'AbC_123-x')`);
      await runner.query(
        `INSERT INTO extracted_document VALUES (10,'AbC_123-x','processing')`,
      );
    });
    it('reproduces error 1267 with the original mixed-collation equality', async () => {
      await expect(
        runner.query(`SELECT j.id FROM document_processing_jobs j
      JOIN extracted_document e ON e.id=j.claim_id AND e.drive_file_id=j.drive_file_id`),
      ).rejects.toMatchObject({ driverError: { errno: 1267 } });
    });
    it.each(['DOCUMENT', 'TRANSACTION_LINK'])(
      'finds an exact %s source with mixed collations',
      async (purpose) => {
        await runner.query('UPDATE document_processing_jobs SET purpose=?', [
          purpose,
        ]);
        expect(
          (await store.unreportedGmailFailures()).map((row) => row.id),
        ).toEqual(['job']);
      },
    );
    it.each([
      'abc_123-x',
      'AbC_123-X',
      'AbC_123-x ',
      ' AbC_123-x',
      'ÁbC_123-x',
      null,
    ])(
      'does not match a different or missing source ID: %s',
      async (fileId) => {
        await runner.query('UPDATE extracted_document SET drive_file_id=?', [
          fileId,
        ]);
        expect(await store.unreportedGmailFailures()).toEqual([]);
      },
    );
    it('does not treat two missing IDs as an identity match', async () => {
      await runner.query('UPDATE extracted_document SET drive_file_id=NULL');
      await runner.query(
        'UPDATE document_processing_jobs SET drive_file_id=NULL',
      );
      expect(await store.unreportedGmailFailures()).toEqual([]);
    });
    it('preserves claim ID, source status, terminal state and purpose guards', async () => {
      for (const [sql, restore] of [
        [
          'UPDATE document_processing_jobs SET claim_id=11',
          'UPDATE document_processing_jobs SET claim_id=10',
        ],
        [
          "UPDATE extracted_document SET status='completed'",
          "UPDATE extracted_document SET status='processing'",
        ],
        [
          "UPDATE document_processing_jobs SET state='COMPLETED'",
          "UPDATE document_processing_jobs SET state='UNKNOWN'",
        ],
        [
          "UPDATE document_processing_jobs SET purpose='FORM_FILL'",
          "UPDATE document_processing_jobs SET purpose='DOCUMENT'",
        ],
      ]) {
        await runner.query(sql);
        expect(await store.unreportedGmailFailures()).toEqual([]);
        await runner.query(restore);
      }
    });
    it('preserves Gmail owner/business/source-state guards', async () => {
      await runner.query(
        `UPDATE document_processing_jobs SET purpose='GMAIL', context_json=JSON_OBJECT('importId',20)`,
      );
      await runner.query(
        `INSERT INTO imported_documents VALUES (20,'owner','business','AI_QUEUED')`,
      );
      expect(
        (await store.unreportedGmailFailures()).map((row) => row.id),
      ).toEqual(['job']);
      for (const [column, wrong, correct] of [
        ['firebase_id', 'other-owner', 'owner'],
        ['business_number', 'other-business', 'business'],
        ['email_work_state', 'COMPLETED', 'AI_QUEUED'],
      ]) {
        await runner.query(`UPDATE imported_documents SET ${column}=?`, [
          wrong,
        ]);
        expect(await store.unreportedGmailFailures()).toEqual([]);
        await runner.query(`UPDATE imported_documents SET ${column}=?`, [
          correct,
        ]);
      }
    });
  },
);
