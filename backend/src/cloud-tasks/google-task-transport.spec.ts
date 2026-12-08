import {GoogleHttpTaskTransport} from './google-task-transport';
import {google} from 'googleapis';
jest.mock('googleapis',()=>({google:{auth:{GoogleAuth:jest.fn(),OAuth2:jest.fn()}}}));
describe('shared Google task wire transport',()=>{
 afterEach(()=>jest.resetAllMocks());
 it('does not issue a late API request if credentials complete after document enqueue abort',async()=>{
  let resolve:(client:any)=>void;const request=jest.fn();
  (google.auth.GoogleAuth as unknown as jest.Mock).mockImplementation(()=>({getClient:()=>new Promise(r=>resolve=r)}));
  const abort=new AbortController(),transport=new GoogleHttpTaskTransport();
  const result=transport.create('parent',{}, {signal:abort.signal,timeoutMs:3000});
  const rejected=expect(result).rejects.toThrow('TASK_ENQUEUE_ABORTED');abort.abort();resolve({request});await rejected;expect(request).not.toHaveBeenCalled();
 });
 it('forwards document cancellation and no-retry settings while preserving billing defaults',async()=>{
  const request=jest.fn().mockResolvedValue({});
  (google.auth.GoogleAuth as unknown as jest.Mock).mockImplementation(()=>({getClient:async()=>({request})}));
  const transport=new GoogleHttpTaskTransport(),abort=new AbortController();
  await transport.create('parent',{name:'task'},{signal:abort.signal,timeoutMs:3000});
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({signal:abort.signal,retry:false,data:{task:{name:'task'}}}));
  expect(request.mock.calls[0][0]).not.toHaveProperty('timeout');
  await transport.create('billing-parent',{});expect(request).toHaveBeenLastCalledWith({url:'https://cloudtasks.googleapis.com/v2/billing-parent/tasks',method:'POST',data:{task:{}},timeout:10000});
 });
});
