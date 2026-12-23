import {hasEmailMemoryHeadroom} from './email-memory-pressure';
import {EmailIntakeRunsService} from './email-intake-runs.service';
import {EmailProcessingWorker} from './email-processing.worker';
describe('email memory backpressure',()=>{
 afterEach(()=>jest.restoreAllMocks());
 it.each([[2*1024**3,511*1024**2,false],[2*1024**3,512*1024**2,true],[1024**3,255*1024**2,false],[1024**3,256*1024**2,true],[0,0,true],[NaN,0,true]])('container limit %i available %i permits work: %s',(limit,available,expected)=>expect(hasEmailMemoryHeadroom(limit,available)).toBe(expected));
 it('defers source reads before obtaining a run lease, then resumes when memory recovers',async()=>{
  jest.spyOn(process,'constrainedMemory').mockReturnValue(2*1024**3);
  const free=jest.spyOn(process as any,'availableMemory').mockReturnValue(100*1024**2);
  const leaseRun=jest.fn(async()=>null);const store:any={enabled:()=>true,leaseRun};const reader:any={durableDownload:jest.fn()};
  const s=new EmailIntakeRunsService(store,reader,{} as any,{} as any,{} as any);
  expect(await s.step({id:'run'} as any)).toBe(false);expect(leaseRun).not.toHaveBeenCalled();expect(reader.durableDownload).not.toHaveBeenCalled();
  free.mockReturnValue(1024**3);await s.step({id:'run'} as any);expect(leaseRun).toHaveBeenCalledTimes(1);
 });
 it('does not select processing work or acquire DB slots while memory is pressured',async()=>{
  jest.spyOn(process,'constrainedMemory').mockReturnValue(2*1024**3);jest.spyOn(process as any,'availableMemory').mockReturnValue(100*1024**2);
  const store:any={enabled:()=>true,dueWork:jest.fn()};
  const s=new EmailProcessingWorker(store,{} as any,{} as any,{} as any);await s.tick();expect(store.dueWork).not.toHaveBeenCalled();
 });
});
