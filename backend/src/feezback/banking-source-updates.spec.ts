import {bankingRevision,publishBankingSources,waitForBankingSources} from './banking-source-updates';
describe('owner banking discovery delivery',()=>{
 afterEach(()=>jest.useRealTimers());
 it('wakes the waiting owner immediately, while another owner stays pending',async()=>{
  jest.useFakeTimers();const abort=new AbortController();let otherDone=false;
  const other=waitForBankingSources('other',bankingRevision('other'),abort.signal).then(()=>{otherDone=true;});
  const before=bankingRevision('owner');const waiting=waitForBankingSources('owner',before);
  publishBankingSources('owner');expect(await waiting).not.toBe(before);
  expect(otherDone).toBe(false);abort.abort();await other;expect(jest.getTimerCount()).toBe(0);
 });
 it('reconciles initial subscription and a change before the request was registered',async()=>{
  const before=bankingRevision('race');publishBankingSources('race');
  expect(await waitForBankingSources('race',before)).toBe(bankingRevision('race'));
  expect(await waitForBankingSources('race')).toBe(bankingRevision('race'));
 });
 it('times out idle requests without claiming a change',async()=>{
  jest.useFakeTimers();const before=bankingRevision('idle');const waiting=waitForBankingSources('idle',before);
  jest.advanceTimersByTime(25000);expect(await waiting).toBe(before);expect(jest.getTimerCount()).toBe(0);
 });
 it('cleans up a disconnected request',async()=>{
  jest.useFakeTimers();const abort=new AbortController();const waiting=waitForBankingSources('closed',bankingRevision('closed'),abort.signal);
  abort.abort();await waiting;expect(jest.getTimerCount()).toBe(0);
 });
});
