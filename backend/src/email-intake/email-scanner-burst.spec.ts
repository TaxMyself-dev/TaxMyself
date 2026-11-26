import { EmailIntakeRunsService } from './email-intake-runs.service';
describe('ready email work drains within one bounded scanner wake-up',()=>{
 let exclusive:string|undefined;
 beforeEach(()=>{exclusive=process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;delete process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;});
 afterEach(()=>{jest.restoreAllMocks();if(exclusive===undefined)delete process.env.EMAIL_DEV_EXCLUSIVE_SCANNER;else process.env.EMAIL_DEV_EXCLUSIVE_SCANNER=exclusive;});
 function setup(){
  const runner={connect:jest.fn(),release:jest.fn(),query:jest.fn(async(sql:string)=>sql.includes('GET_LOCK')?[{acquired:1}]:[])};
  const store:any={enabled:()=>true,db:{createQueryRunner:()=>runner},runs:jest.fn(async()=>[{id:'a'}])};
  const worker=new EmailIntakeRunsService(store,{} as any,{} as any,{} as any,{} as any);
  const step=jest.spyOn(worker,'step');return {runner,store,worker,step};
 }
 it('immediately continues ready steps and reloads persisted run state',async()=>{
  const t=setup();let left=3;t.store.runs.mockImplementation(async()=>left?[{id:'a',attempts:3-left}]:[]);
  t.step.mockImplementation(async()=>{left--;return true;});await t.worker.tick();
  expect(t.step.mock.calls.map(([r])=>r.attempts)).toEqual([0,1,2]);
  expect(t.store.runs).toHaveBeenCalledTimes(4);expect(t.runner.release).toHaveBeenCalledTimes(1);
 });
 it('stops for leased or delayed work rather than spinning',async()=>{
  const t=setup();t.step.mockResolvedValue(false);await t.worker.tick();
  expect(t.step).toHaveBeenCalledTimes(1);expect(t.store.runs).toHaveBeenCalledTimes(1);
 });
 it('gives each selected run a turn before draining it again',async()=>{
  const t=setup();t.store.runs.mockResolvedValue([{id:'a'},{id:'b'}]);let calls=0;
  t.step.mockImplementation(async()=>++calls<=2);await t.worker.tick();
  expect(t.step.mock.calls.map(([r])=>r.id)).toEqual(['a','b','a','b']);
 });
 it('bounds an always-ready burst to 100 steps',async()=>{
  const t=setup();jest.spyOn(Date,'now').mockReturnValue(0);t.step.mockResolvedValue(true);await t.worker.tick();
  expect(t.step).toHaveBeenCalledTimes(100);expect(t.runner.release).toHaveBeenCalledTimes(1);
 });
 it('does not start another step after the 30 second budget',async()=>{
  const t=setup();let now=0;jest.spyOn(Date,'now').mockImplementation(()=>now);
  t.step.mockImplementation(async()=>{now=31000;return true;});await t.worker.tick();expect(t.step).toHaveBeenCalledTimes(1);
 });
 it('does not overlap scanner wake-ups while a step is running',async()=>{
  const t=setup();let finish:(value:boolean)=>void;const pending=new Promise<boolean>(r=>finish=r);
  t.step.mockReturnValue(pending);const running=t.worker.tick();
  for(let i=0;i<10&&!t.step.mock.calls.length;i++)await Promise.resolve();
  expect(t.step).toHaveBeenCalledTimes(1);await t.worker.tick();expect(t.step).toHaveBeenCalledTimes(1);
  finish!(false);await running;expect(t.runner.release).toHaveBeenCalledTimes(1);
 });
 it('never starts work without distributed scanner ownership',async()=>{
  const t=setup();t.runner.query.mockResolvedValue([{acquired:0}]);await t.worker.tick();expect(t.step).not.toHaveBeenCalled();
 });
});
