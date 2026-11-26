import { LinkDownloader } from './link-downloader.service';
describe('retained linked PDF limits',()=>{
 it('allows an over-page-limit PDF through to retained storage',async()=>{
  const bytes=Buffer.from('%PDF-synthetic');const service=new LinkDownloader({} as any,{} as any,{inspect:async()=>({kind:'limit'})} as any);
  expect(await service.checked(bytes)).toBe(bytes);
 });
 it('still rejects invalid PDF bytes',async()=>{
  const service=new LinkDownloader({} as any,{} as any,{inspect:async()=>({kind:'invalid'})} as any);
  await expect(service.checked(Buffer.from('invalid'))).rejects.toThrow();
 });
});
