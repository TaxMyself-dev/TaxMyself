import { demoResetIdentity, resetDemoClassifications } from './demo-classification-reset';
describe('explicit DEV demo classification reset', () => {
 const env={...process.env}; afterEach(()=>{process.env={...env};});
 const owner='onboarding-demo-exempt-v1',business='999410012';
 function fixture(options: {locked?:boolean;protected?:boolean;email?:string}={}) {
  process.env.DB_DATABASE='keepintax-dev';delete process.env.ONBOARDING_DEMO_ENABLED;
  const r:any={isTransactionActive:false,connect:jest.fn(),release:jest.fn(),
   startTransaction:jest.fn(async()=>{r.isTransactionActive=true;}),commitTransaction:jest.fn(async()=>{r.isTransactionActive=false;}),rollbackTransaction:jest.fn(async()=>{r.isTransactionActive=false;}),
   query:jest.fn(async(sql:string)=>{if(sql.includes('GET_LOCK'))return [{acquired:options.locked?0:1}];if(sql.includes('FROM demo_connection_attempt'))return [{
     db:'keepintax-dev',fixture_key:'exempt',generation:1,email:'demo+onboarding-exempt@keepintax.local',id:business,
     role:'REGULAR',businessNumber:business,businessType:'EXEMPT',proprietorRole:'PRIMARY',payload:{fixtureVersion:1,syntheticOpenBanking:true}
   }];if(sql.startsWith('SELECT email'))return [{email:options.email||'demo+onboarding-exempt@keepintax.local',role:'REGULAR'}];if(sql.startsWith('SELECT businessNumber'))return [{businessNumber:business}];if(sql.includes('SELECT * FROM slim'))return options.protected?[{confirmed:true}]:[{}];if(sql.includes('SELECT * FROM full'))return [{}];return [];})};
  const db:any={createQueryRunner:jest.fn(()=>r)};return {r,db};
 }
 it('rejects production and other owners before connecting',async()=>{const f=fixture();process.env.DB_DATABASE='keepintax-prod';expect(demoResetIdentity(owner,business)).toBeNull();await expect(resetDemoClassifications(f.db,owner,business)).rejects.toThrow('DEMO_RESET_ONLY');expect(f.db.createQueryRunner).not.toHaveBeenCalled();process.env.DB_DATABASE='keepintax-dev';await expect(resetDemoClassifications(f.db,'other',business)).rejects.toThrow('DEMO_RESET_ONLY');});
 it('refuses an active worker without any writes',async()=>{const {db,r}=fixture({locked:true});await expect(resetDemoClassifications(db,owner,business)).rejects.toThrow();expect(r.startTransaction).not.toHaveBeenCalled();expect(r.release).toHaveBeenCalled();});
 it('rolls back protected or wrong-identity data',async()=>{for(const options of [{protected:true},{email:'real@example.com'}]){const {db,r}=fixture(options);await expect(resetDemoClassifications(db,owner,business)).rejects.toThrow();expect(r.rollbackTransaction).toHaveBeenCalled();expect(r.query.mock.calls.some(([s]:string[])=>/^(DELETE|UPDATE)/.test(s))).toBe(false);}});
 it('pauses automation and resets only the captured owner atomically',async()=>{const {db,r}=fixture();await expect(resetDemoClassifications(db,owner,business)).resolves.toEqual({reset:true,transactions:1});const mutations=r.query.mock.calls.filter(([s]:string[])=>/^(DELETE|UPDATE)/.test(s));expect(mutations).toHaveLength(4);for(const [,params]of mutations)expect(params).toEqual([owner]);expect(mutations[0][0]).toContain('classification_started=false');expect(r.commitTransaction).toHaveBeenCalled();expect(r.query).toHaveBeenCalledWith('SELECT RELEASE_LOCK(?)',['keepintax:auto-classification:v1']);});
 it('rolls back a failed write and releases the lock',async()=>{const {db,r}=fixture();const original=r.query.getMockImplementation();r.query.mockImplementation(async(sql:string,...args:any[])=>{if(sql.startsWith('DELETE FROM slim'))throw Error('write failed');return original(sql,...args);});await expect(resetDemoClassifications(db,owner,business)).rejects.toThrow('write failed');expect(r.rollbackTransaction).toHaveBeenCalled();expect(r.commitTransaction).not.toHaveBeenCalled();expect(r.release).toHaveBeenCalled();});
});
