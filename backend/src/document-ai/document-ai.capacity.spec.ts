import {
  capacityProfile,
  chooseJob,
  refill,
  reserve,
  CapacityProfile,
} from './document-ai.capacity';
import { AnalysisJob } from './document-ai.types';
export const profile: CapacityProfile = {
  provider: 'anthropic',
  model: 'test-model',
  key: 'test-group',
  concurrency: 8,
  rpm: 60,
  itpm: 60000,
  otpm: 6000,
  pdfPageTokens: 1000,
  imageTokens: 1000,
  maxOutputTokens: 100,
};
const job = (owner: string, sequence: number, interactive = 0) =>
  ({
    id: String(sequence),
    owner,
    business: 'business',
    sequence,
    interactive,
  } as AnalysisJob);
describe('work-conserving fair document admission', () => {
  it('fails closed on corrupted persisted token counters', () => {
    expect(() =>
      refill(profile, { at: 1, requests: NaN, input: 10, output: 10 }, 2),
    ).toThrow('Invalid persisted');
  });
  it('never invents provider limits when the operational profile is absent', () => {
    expect(() => capacityProfile({})).toThrow('DOCUMENT_AI_PROVIDER');
  });
  it('allows a single tenant to occupy every available admission', () => {
    let state = refill(profile, null, 0);
    const pending = Array.from({ length: 8 }, (_, i) => job('one', i));
    for (let i = 0; i < 8; i++) {
      const choice = chooseJob([pending[i]], state);
      expect(choice.job).toBe(pending[i]);
      state = choice.state;
    }
  });
  it('serves a newly competing tenant on the next fair admission', () => {
    let state = chooseJob([job('a', 1)], refill(profile, null, 0)).state;
    expect(chooseJob([job('a', 2), job('b', 3)], state).job.owner).toBe('b');
  });
  it('round-robins three tenants rather than draining the oldest bulk import', () => {
    let state = refill(profile, null, 0);
    const seen = [];
    for (let i = 0; i < 9; i++) {
      const choice = chooseJob([job('a', 1), job('b', 2), job('c', 3)], state);
      seen.push(choice.job.owner);
      state = choice.state;
    }
    expect(seen).toEqual(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c']);
  });
  it('gives interactive work preference without starving background work', () => {
    let state = refill(profile, null, 0);
    const lanes = [];
    for (let i = 0; i < 8; i++) {
      const choice = chooseJob([job('manual', 1, 1), job('bulk', 2)], state);
      lanes.push(choice.job.interactive);
      state = choice.state;
    }
    expect(lanes).toEqual([1, 1, 1, 0, 1, 1, 1, 0]);
  });
  it('does not reserve idle slots for a missing priority lane', () => {
    const state = { ...refill(profile, null, 0), interactiveBurst: 99 };
    expect(chooseJob([job('only', 1, 1)], state).job.owner).toBe('only');
    expect(chooseJob([job('only', 2)], state).job.owner).toBe('only');
  });
  it('accounts for requests, input and output separately', () => {
    const state = refill(profile, null, 0);
    const r = reserve(profile, state, 1000, 100, 0);
    expect(r.state).toMatchObject({ requests: 59, input: 59000, output: 5900 });
    expect(r.waitMs).toBe(0);
  });
  it('waits for the most restrictive exhausted bucket', () => {
    const state = {
      ...refill(profile, null, 0),
      requests: 0,
      input: 0,
      output: 0,
    };
    expect(reserve(profile, state, 2000, 300, 0).waitMs).toBe(3000);
  });
  it('uses fractional continuous replenishment rather than minute bursts', () => {
    const state = { ...refill(profile, null, 0), requests: 0 };
    expect(reserve(profile, state, 100, 100, 500).waitMs).toBe(500);
  });
  it('honors a provider-wide Retry-After cooldown', () => {
    const state = { ...refill(profile, null, 0), blockedUntil: 12000 };
    expect(reserve(profile, state, 100, 100, 2000).waitMs).toBe(10000);
  });
  it('blocks an individually oversized estimate instead of retrying forever', () => {
    expect(
      reserve(profile, refill(profile, null, 0), 60001, 100, 0).oversized,
    ).toBe(true);
  });
  it('does not gain capacity from a backwards clock', () => {
    const state = { ...refill(profile, null, 1000), requests: 0 };
    expect(refill(profile, state, 0).requests).toBe(0);
  });
});

describe('environment-driven global concurrency',()=>{
 const env:any={DOCUMENT_AI_PROVIDER: 'anthropic', DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test', DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0', DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP:'test-group',DOCUMENT_AI_ANTHROPIC_RPM:'60',DOCUMENT_AI_ANTHROPIC_ITPM:'200000',DOCUMENT_AI_ANTHROPIC_OTPM:'100000',DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS:'5000',DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS:'5000',DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS:'8192'};
 it('rejects a fully configured legacy profile in OpenAI-only environments',()=>{
  expect(()=>capacityProfile({...env,DOCUMENT_AI_MAX_CONCURRENCY:'4',DOCUMENT_AI_OPENAI_ONLY:'true'})).toThrow('AI_CONFIG_OPENAI_ONLY');
 });
 it.each([1,4,7])('uses %i without changing request or token budgets',concurrency=>{
  const p=capacityProfile({...env,DOCUMENT_AI_MAX_CONCURRENCY:String(concurrency)});
  expect(p.concurrency).toBe(concurrency);expect(p).toMatchObject({rpm:60,itpm:200000,otpm:100000,pdfPageTokens:5000,imageTokens:5000,maxOutputTokens:8192});
 });
 it.each([undefined,'','0','-1','1.5','four','Infinity','9007199254740992'])('rejects invalid concurrency %p',value=>{
  expect(()=>capacityProfile({...env,DOCUMENT_AI_MAX_CONCURRENCY:value})).toThrow('DOCUMENT_AI_MAX_CONCURRENCY');
 });
 it('retains request/input/output and provider backoff admission limits at concurrency four',()=>{
  const p=capacityProfile({...env,DOCUMENT_AI_MAX_CONCURRENCY:'4'}),empty={...refill(p,null,1000),requests:0,input:0,output:0};
  expect(reserve(p,empty,10000,8192,1000).waitMs).toBeGreaterThan(0);
  expect(reserve(p,{...refill(p,null,1000),blockedUntil:9000},100,100,1000).waitMs).toBe(8000);
 });
});
