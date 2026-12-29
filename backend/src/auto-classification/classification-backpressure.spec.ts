import { EventEmitter } from 'node:events';
import { classificationDiagnostic, flushClassificationLogs } from './classification-telemetry';

let mockSink: any;
jest.mock('node:worker_threads', () => ({
  Worker: class extends require('node:events').EventEmitter {
    batches: any[][] = [];
    constructor() { super(); mockSink = this; }
    postMessage(batch) { this.batches.push(batch); }
    ref() {}
    unref() {}
    async terminate() {}
  },
}));

it('a stalled writer never gates the caller, snapshots are immutable and overload is observable', async () => {
  const env=jest.replaceProperty(process,'env',{...process.env,NODE_ENV:'development',DB_DATABASE:'keepintax-dev',K_SERVICE:''});
  const warning=jest.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    const emit=classificationDiagnostic('synthetic','business')!;
    const row={transactionId:1};
    emit('worker.item',()=>row);
    row.transactionId=5;
    for(let i=1;i<4097;i++) emit('worker.item',()=>row);
    expect(mockSink).toBeUndefined();
    expect(warning).toHaveBeenCalledWith('ONBOARDING_CLASSIFICATION_LOCAL_LOG_UNAVAILABLE');
    let drained=false;
    const flush=flushClassificationLogs().then(()=>{drained=true;});
    await new Promise(resolve=>setImmediate(resolve));
    expect(mockSink).toBeInstanceOf(EventEmitter);
    expect(JSON.parse(mockSink.batches[0][0].data).transactionId).toBe(1);
    expect(drained).toBe(false);
    mockSink.emit('error',new Error('simulated disk failure'));
    await flush;
    expect(drained).toBe(true);
    expect(()=>emit('worker.item',()=>row)).not.toThrow();
    await flushClassificationLogs();
  } finally {warning.mockRestore();env.restore();}
});
