import { ONBOARDING_IDENTITIES } from '../demo-data/onboarding/access';
import { AutoClassificationService } from './auto-classification.service';
import { overview } from './continuation';

describe('webinar display after grouping', () => {
  const old = 'פיט פלוס – כרמל';
  const current = 'גלי הכרמל – מועדון ספורט';
  const previous = process.env.DB_DATABASE;
  beforeAll(() => { process.env.DB_DATABASE = 'keepintax-dev'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.DB_DATABASE;
    else process.env.DB_DATABASE = previous;
  });

  function scenario(key: 'licensed' | 'exempt' = 'licensed', name = old) {
    const identity = ONBOARDING_IDENTITIES[key];
    const business = identity.id;
    const user = {firebaseId:'onboarding-demo-' + key + '-v1'};
    const items = [1,2,3].map(n => ({
      id:'item' + n, state:'waiting', merchant:name, question:'האם זה מנוי אישי?', reason:'',
      updated:new Date(), amount:-159, currency:'ILS', date:'2026-11-11', account:'card',
      eligible:1, label:'clarification', progress:n === 1 ? {draft:old} : null,
    }));
    const ids = items.map((item,i) => ({cacheId:i+1,itemId:item.id,fixtureId:'TA' + (i+1) + '-25'}));
    const rows = items.map((item,i) => ({id:i+1,itemId:item.id,modelLabel:item.label,
      state:item.state,merchantName:name,amount:item.amount,transactionDate:item.date,question:item.question}));
    const db = {query:async (sql:string) => {
      if (sql.includes('SELECT DATABASE()')) return [{...identity, db:'keepintax-dev', generation:3,
        fixture_key:key,role:'REGULAR',businessNumber:business,businessType:key.toUpperCase(),
        proprietorRole:'PRIMARY',payload:{fixtureVersion:1,syntheticOpenBanking:true,webinarMonth:'2026-12'}}];
      if (sql.includes('AS fixtureId')) return ids;
      if (sql.includes('AS eligible')) return items;
      if (sql.includes('AS itemId')) return rows;
      return [{count:0}];
    }};
    const service = Object.assign(Object.create(AutoClassificationService.prototype), {
      db, onboardingAnalyses:new Map(), pendingOnboardingResults:new Map(),
      check:async () => {}, connected:async () => true, domain:{resolveBusiness:async () => {}},
    });
    return {items,ids,rows,
      questions:async () => (await service.continuation(user,business,true)).items,
      results:async () => (await service.onboardingResult(user,business)).decisions};
  }
  it('preserves versions, draft, item ids and grouped payments while relabeling saved results', async () => {
    const s = scenario();
    const [before] = overview(s.items,true).items;
    expect(await s.questions()).toEqual([{...before, merchant:current, question:before.question.replace(old,current)}]);
    const results = await s.results();
    expect(results.map(r => r.merchantName)).toEqual([current,current,current]);
    expect(results.map(r => r.itemId)).toEqual(['item3','item2','item1']);
    expect(s.items[0].merchant).toBe(old);
    expect(s.rows[0].merchantName).toBe(old);
    s.ids.pop();
    expect(await s.questions()).toEqual([before]);
    expect((await s.results())[0].merchantName).toBe(old);
  });
  it('preserves current names and leaves Amit and unrelated merchants alone', async () => {
    for (const [key, name] of [['licensed',current],['exempt',old],['licensed','פיט פלוס']] as const) {
      const s = scenario(key,name);
      expect(await s.questions()).toEqual(overview(s.items,true).items);
      expect((await s.results())[0].merchantName).toBe(name);
    }
  });
});
