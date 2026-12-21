import { drainEmailLanes } from './email-pull-lanes';
it('overlaps all lanes, wakes consumers as metadata arrives and bounds total active slots',async()=>{
 const files:any[]=[],links:any[]=[];let slow:any;const completed:string[]=[];let producer=0;
 const work=drainEmailLanes([
  {name:'metadata',slots:1,producer:true,next:async()=>producer++===0?{id:'message'}:undefined,process:async()=>{files.push({id:'file'});links.push({id:'link'});}},
  {name:'attachment',slots:2,next:async seen=>files.find(x=>!seen.has(x.id)),process:async()=>{completed.push('file');}},
  {name:'link',slots:1,next:async seen=>links.find(x=>!seen.has(x.id)),process:async()=>{await new Promise(resolve=>slow=resolve);completed.push('link');}},
 ],()=>true);
 for(let i=0;i<100&&(!slow||!completed.includes('file'));i++)await Promise.resolve();expect(completed).toEqual(['file']);slow();const r=await work;expect(r.errors).toEqual([]);expect(r.admitted).toBe(3);expect(r.peakActive).toBeLessThanOrEqual(4);expect(completed).toEqual(['file','link']);
});
it('rejects stale duplicate selections without processing a source twice',async()=>{
 const queue=[{id:'a'},{id:'b'}],done:string[]=[];
 const r=await drainEmailLanes([{name:'attachment',slots:4,next:async seen=>{const value=queue.find(x=>!seen.has(x.id));await Promise.resolve();return value;},process:async x=>{done.push(x.id);await Promise.resolve();}}],()=>true);
 expect(done.sort()).toEqual(['a','b']);expect(r.admitted).toBe(2);
});
it('stops admission on fatal failure and drains an already-started sibling',async()=>{
 let fail:any,finish:any;const starts:string[]=[];const queue=[{id:'a'},{id:'b'},{id:'c'}];
 const work=drainEmailLanes([{name:'attachment',slots:2,next:async seen=>queue.find(x=>!seen.has(x.id)),process:async x=>{starts.push(x.id);await new Promise((_r,reject)=>{if(x.id==='a')fail=reject;else finish=_r;});}}],()=>true);
 for(let i=0;i<100&&(!fail||!finish);i++)await Promise.resolve();fail(Error('fatal'));await Promise.resolve();expect(starts).toEqual(['a','b']);finish();const r=await work;expect(r.errors).toHaveLength(1);expect(starts).toEqual(['a','b']);
});
it('bounds per-step admission and exits empty lanes without polling forever',async()=>{
 const queue=Array.from({length:200},(_,i)=>({id:String(i)}));const done:string[]=[];
 const r=await drainEmailLanes([{name:'attachment',slots:8,next:async seen=>queue.find(x=>!seen.has(x.id)),process:async x=>{done.push(x.id);}}],()=>true,100);expect(r.admitted).toBe(100);expect(done).toHaveLength(100);
 const empty=await drainEmailLanes([{name:'metadata',slots:1,producer:true,next:async()=>undefined,process:async()=>{}},{name:'link',slots:1,next:async()=>undefined,process:async()=>{}}],()=>true);expect(empty.admitted).toBe(0);
});

it('keeps a sibling metadata producer available across the page boundary',async()=>{
 const queue=[{id:'a'}];let first:any,active=0,peakAfterFirst=0;
 const work=drainEmailLanes([{name:'metadata',slots:2,producer:true,next:async seen=>queue.find(x=>!seen.has(x.id)),process:async item=>{
  if(item.id==='a'){await new Promise(resolve=>first=resolve);queue.push({id:'b'},{id:'c'});}
  else{active++;peakAfterFirst=Math.max(peakAfterFirst,active);await new Promise(resolve=>setImmediate(resolve));active--;}
 }}],()=>true);
 for(let i=0;i<100&&!first;i++)await Promise.resolve();await Promise.resolve();first();const result=await work;expect(result.admitted).toBe(3);expect(peakAfterFirst).toBe(2);
});
