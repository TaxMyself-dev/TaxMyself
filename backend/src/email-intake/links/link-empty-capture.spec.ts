jest.mock('puppeteer-core',()=>({launch:jest.fn()}));
jest.mock('../../ai-quota/openai-fetch',()=>({createQuotaFetch:()=>global.fetch}));
import * as puppeteer from 'puppeteer-core';
import {writeFile} from 'fs/promises';
import {join} from 'path';
import {LinkDownloader} from './link-downloader.service';
import {pipelineTrace} from '../email-pipeline.telemetry';

describe('empty browser response capture',()=>{
 it.each(['initial','click'])('falls back to the actual download file after an empty capture (%s)',async phase=>{
  const expected=Buffer.from('%PDF-fixture');
  const handlers:any={};let directory:string;
  const page:any={setBypassServiceWorker:jest.fn(),setRequestInterception:jest.fn(),on:(event:string,fn:any)=>handlers[event]=fn,
   goto:async()=>{handlers.response({headers:()=>({'content-type':'application/pdf'}),buffer:async()=>Buffer.alloc(0)});if(phase==='initial')await writeFile(join(directory,'download-id'),expected);},
   evaluate:async()=>({text:'הורדת מסמך PDF',candidates:[{id:'c0',text:'להורדה',tag:'BUTTON'}]}),$:async()=>null,
   url:()=> 'https://docs.example.org/view',$eval:async()=>{await writeFile(join(directory,'download-id'),expected);}};
  (puppeteer.launch as jest.Mock).mockResolvedValue({createBrowserContext:async(o:any)=>{directory=o.downloadBehavior.downloadPath;return {newPage:async()=>page};},close:jest.fn(),process:()=>({kill:jest.fn()})});
  const network:any={get:async()=>({url:'https://docs.example.org/view',status:200,type:'text/html',bytes:Buffer.from('Invoice')}),proxy:async()=>({url:'http://127.0.0.1:1',close:async()=>{}})};
  const inspect=jest.fn(async()=>({kind:'readable'}));const selector:any={choose:jest.fn()};
  const service=new LinkDownloader(network,selector,{inspect} as any);(service as any).executable=()=>'/fixture/chromium';
  const reserveModel=jest.fn(), reserveBrowserAction=jest.fn(async()=>{}), record=jest.fn(async()=>{});
  const result=await pipelineTrace.run({runId:'run',stage:'LINKS',record},()=>service.download('https://docs.example.org/view',{assertAllowed:async()=>{},reserveModel,reserveBrowserAction}));
  if(phase==='click'){
   expect(reserveBrowserAction).toHaveBeenCalledTimes(1);
   expect(record).toHaveBeenCalledWith('LINK_CHROME_OBSERVATION',{reason:'LINK_CHROME_PDF_DOWNLOAD_PAGE',count:1,eligibleCount:1,documentActionCount:1,downloadControlCount:1});
  }
  expect(result.bytes).toEqual(expected);expect(inspect).toHaveBeenCalledWith(expected);expect(reserveModel).not.toHaveBeenCalled();expect(selector.choose).not.toHaveBeenCalled();expect((service as any).active).toBe(0);
 });
 it('rechecks a late shell once and never pays a selector for ineligible actions',async()=>{
  const page:any={setBypassServiceWorker:jest.fn(),setRequestInterception:jest.fn(),on:jest.fn(),
   goto:jest.fn(),$:async()=>null,
   evaluate:jest.fn().mockResolvedValueOnce({text:'Loading',candidates:[]}).mockResolvedValue({
    text:'Ready',candidates:[{id:'c0',text:'Download',url:'/unsubscribe/x',tag:'A'}],
   })};
  (puppeteer.launch as jest.Mock).mockResolvedValue({createBrowserContext:async()=>({newPage:async()=>page}),close:jest.fn(),process:()=>({kill:jest.fn()})});
  const selector:any={choose:jest.fn()};
  const service=new LinkDownloader({get:async()=>({url:'https://supplier.example/view',status:200,type:'text/html',bytes:Buffer.from('Invoice')}),proxy:async()=>({url:'http://127.0.0.1:1',close:async()=>{}})} as any,selector,{} as any);
  (service as any).executable=()=>'/fixture/chromium';
  const reserveModel=jest.fn(),reserveBrowserAction=jest.fn();
  await expect(service.download('https://supplier.example/view',{assertAllowed:async()=>{},reserveModel,reserveBrowserAction})).rejects.toMatchObject({code:'LINK_MANUAL_REQUIRED',diagnostic:{reason:'NO_SAFE_CANDIDATE'}});
  expect(page.evaluate).toHaveBeenCalledTimes(2);
  expect(selector.choose).not.toHaveBeenCalled();
  expect(reserveModel).not.toHaveBeenCalled();
  expect(reserveBrowserAction).not.toHaveBeenCalled();
 });
 it('does not bypass PDF validation for a nonempty invalid capture',async()=>{
  let response:any;
  const page:any={setBypassServiceWorker:jest.fn(),setRequestInterception:jest.fn(),on:(event:string,fn:any)=>{if(event==='response')response=fn;},goto:async()=>response({headers:()=>({'content-type':'application/pdf'}),buffer:async()=>Buffer.from('invalid')})};
  (puppeteer.launch as jest.Mock).mockResolvedValue({createBrowserContext:async()=>({newPage:async()=>page}),close:jest.fn(),process:()=>({kill:jest.fn()})});
  const service=new LinkDownloader({get:async()=>({url:'https://docs.example.org/view',status:200,type:'text/html',bytes:Buffer.from('Invoice')}),proxy:async()=>({url:'http://127.0.0.1:1',close:async()=>{}})} as any,{} as any,{inspect:async()=>({kind:'invalid'})} as any);
  (service as any).executable=()=>'/fixture/chromium';
  await expect(service.download('https://docs.example.org/view',{assertAllowed:async()=>{},reserveModel:async()=>{}})).rejects.toMatchObject({code:'LINK_INVALID_FILE'});
 });
});
