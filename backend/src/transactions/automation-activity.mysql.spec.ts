import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { beginActivity, clearOldActivity, recentActivity, recordImport } from './automation-activity';
import { TransactionsController } from './transactions.controller';

it('rejects delegation, impersonation and cross-owner requests before reading activity', async () => {
  for (const extra of [{isAdminImpersonation:true},{isDelegatedAccess:true},{user:{firebaseId:'a',actorFirebaseId:'b'}},{user:{firebaseId:'a',role:'agent'}}]) {
    await expect(TransactionsController.prototype.automationActivity.call({}, { user:{firebaseId:'a'}, ...extra }))
      .rejects.toMatchObject({status:403});
  }
});

const socketPath = process.env.WEBINAR_TEST_SOCKET;
(socketPath ? describe : describe.skip)('activity on disposable MySQL', () => {
  let db: DataSource;
  beforeAll(async () => {
    if (!/^\/tmp\/wb-mysql-[\w-]+\/private\/test\.sock$/.test(socketPath)) throw Error('Disposable socket required');
    const options = {type:'mysql' as const,username:'root',extra:{socketPath},synchronize:false};
    const bootstrap = await new DataSource({...options,database:'mysql'}).initialize();
    try {
      const [server] = await bootstrap.query('SELECT @@datadir AS dir, @@skip_networking AS isolated');
      if (!server.isolated || server.dir !== socketPath.replace('test.sock','')) throw Error('Unexpected server');
      await bootstrap.query('CREATE DATABASE activity_test');
    } finally { await bootstrap.destroy(); }
    db = await new DataSource({...options,database:'activity_test'}).initialize();
    const sql = readFileSync(join(__dirname,'../../../docs/redesign/cutover.sql'),'utf8');
    const statements = sql.match(/CREATE TABLE IF NOT EXISTS automation_(?:seen|activity) [^;]+;/g);
    expect(statements).toHaveLength(2);
    for (const statement of statements) await db.query(statement);
  });
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  it('baselines unknown history and ignores cache replay, slim history and concurrent duplicate imports', async () => {
    const pull = (...keys: string[]) => recordImport(db,'a',keys.map(externalTransactionId=>({businessNumber:'biz',externalTransactionId})),new Map([['known',{}]]));
    await pull('old');
    await pull('old','known');
    expect(await recentActivity(db,'a')).toEqual([]);
    await Promise.all([pull('old','new','new'),pull('new')]);
    expect(await recentActivity(db,'a')).toMatchObject([{kind:'import',total:1,business:'biz'}]);
    expect(await recentActivity(db,'b')).toEqual([]);
  });
  it('separates concurrent runs, counts committed pairs and expires abandoned runs', async () => {
    const finish = await beginActivity(db,'b','other','match',4);
    await beginActivity(db,'b','other','classify',7);
    await finish(2);
    expect(await recentActivity(db,'b')).toMatchObject([{state:'running',total:7},{state:'done',completed:2}]);
    await db.query('UPDATE automation_activity SET changed=NOW()-INTERVAL 2 DAY');
    expect(await recentActivity(db,'b')).toEqual([]);
    await clearOldActivity(db);
    expect(await db.query('SELECT id FROM automation_activity')).toEqual([]);
  });
});
