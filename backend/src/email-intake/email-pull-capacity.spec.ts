import { emailBrowserConcurrency,emailScanConcurrency } from './email-pull-capacity';
describe('memory-gated intake capacity',()=>{
 const before=[process.env.EMAIL_SCAN_CONCURRENCY,process.env.EMAIL_LINK_BROWSER_CONCURRENCY];
 afterEach(()=>{for(const [i,k]of ['EMAIL_SCAN_CONCURRENCY','EMAIL_LINK_BROWSER_CONCURRENCY'].entries())if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});
 it('retains default capacity and the 2GiB browser safety limit',()=>{
  delete process.env.EMAIL_SCAN_CONCURRENCY;delete process.env.EMAIL_LINK_BROWSER_CONCURRENCY;expect(emailScanConcurrency(2*1024**3)).toBe(4);expect(emailBrowserConcurrency(2*1024**3)).toBe(1);
  process.env.EMAIL_SCAN_CONCURRENCY='12';process.env.EMAIL_LINK_BROWSER_CONCURRENCY='2';expect(emailScanConcurrency(2*1024**3)).toBe(8);expect(emailBrowserConcurrency(2*1024**3)).toBe(1);expect(emailScanConcurrency(0)).toBe(8);expect(emailBrowserConcurrency(0)).toBe(1);
 });
 it('allows only bounded extended capacity at 3GiB and rejects invalid settings',()=>{
  process.env.EMAIL_SCAN_CONCURRENCY='12';process.env.EMAIL_LINK_BROWSER_CONCURRENCY='2';expect(emailScanConcurrency(3*1024**3)).toBe(12);expect(emailBrowserConcurrency(3*1024**3)).toBe(2);
  process.env.EMAIL_SCAN_CONCURRENCY='13';process.env.EMAIL_LINK_BROWSER_CONCURRENCY='3';expect(emailScanConcurrency(4*1024**3)).toBe(4);expect(emailBrowserConcurrency(4*1024**3)).toBe(1);
 });
});

it('uses measured host memory only for local Windows jobs without a reported constraint', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const previousLocal = process.env.LOCAL_EMAIL_JOBS;
  const previousSlots = process.env.EMAIL_LINK_BROWSER_CONCURRENCY;
  const memory = jest.spyOn(process, 'constrainedMemory').mockReturnValue(0);
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    process.env.EMAIL_LINK_BROWSER_CONCURRENCY = '2';
    delete process.env.LOCAL_EMAIL_JOBS;
    expect(emailBrowserConcurrency()).toBe(1);
    process.env.LOCAL_EMAIL_JOBS = 'true';
    expect(emailBrowserConcurrency()).toBe(require('node:os').totalmem() >= 3*1024**3 ? 2 : 1);
    memory.mockReturnValue(2*1024**3);
    expect(emailBrowserConcurrency()).toBe(1);
    memory.mockReturnValue(0);
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    expect(emailBrowserConcurrency()).toBe(1);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    memory.mockRestore();
    if (previousLocal === undefined) delete process.env.LOCAL_EMAIL_JOBS;
    else process.env.LOCAL_EMAIL_JOBS = previousLocal;
    if (previousSlots === undefined) delete process.env.EMAIL_LINK_BROWSER_CONCURRENCY;
    else process.env.EMAIL_LINK_BROWSER_CONCURRENCY = previousSlots;
  }
});
