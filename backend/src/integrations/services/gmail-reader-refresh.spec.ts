import { EmailRuleBlockedError } from '../../email-intake/email-routing.policy';
import { gmailScan, InitialGmailReads } from '../providers/gmail-initial-scan';
import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { GmailReaderService } from './gmail-reader.service';
import { EmailProviderError } from '../providers/email-provider.error';
describe('stale attachment reference recovery',()=>{
  const integration:any={firebaseId:'owner',connectedAccountId:'ca',status:'ACTIVE',connectionBackend:'COMPOSIO',provider:'GOOGLE'};
  const previous=process.env.COMPOSIO_ENVIRONMENT;
  beforeEach(()=>{process.env.COMPOSIO_ENVIRONMENT='dev';});
  afterAll(()=>{if(previous===undefined)delete process.env.COMPOSIO_ENVIRONMENT;else process.env.COMPOSIO_ENVIRONMENT=previous;});
  function setup(error:EmailProviderError){
    const mime=(id:string)=>({id:'m',payload:{headers:[{name:'From',value:'sender@example.com'}],parts:[{filename:'a.pdf',mimeType:'application/pdf',body:{attachmentId:id}}]}});
    const getMessage=jest.fn().mockResolvedValueOnce(mime('old')).mockResolvedValue(mime('new'));
    const downloadAttachment=jest.fn().mockRejectedValueOnce(error).mockResolvedValue(Buffer.from('%PDF-data'));
    const reader=new GmailReaderService({} as any,{getMessage,downloadAttachment} as any);
    return {reader,getMessage,downloadAttachment};
  }
  it.each(['NOT_FOUND','AUTH','ACCESS','RATE_LIMIT'] as const)('uses a discovered locator once and handles %s',async category=>{
    const t=setup(new EmailProviderError(category));
    const trace={runId:'locator-'+category, stage:'READ' as const,record:jest.fn()};
    await pipelineTrace.run(trace,async()=>{
      await t.reader.durableParts(integration,'m',undefined,'attachments');
      const result=t.reader.durableDownload(integration,'m','root.0');
      if(category==='NOT_FOUND'){
        await expect(result).resolves.toEqual(Buffer.from('%PDF-data'));
        expect(t.getMessage).toHaveBeenCalledTimes(2);
        expect(t.getMessage).toHaveBeenLastCalledWith(expect.any(Object),'m',{fresh:true});
        expect(t.downloadAttachment.mock.calls.map(c=>c[2])).toEqual(['old','new']);
      }else{
        await expect(result).rejects.toMatchObject({category});
        expect(t.getMessage).toHaveBeenCalledTimes(1);
        expect(t.downloadAttachment).toHaveBeenCalledTimes(1);
      }
      expect(t.downloadAttachment.mock.calls[0][0].senderEmail).toBe('sender@example.com');
    });
  });
  it('refreshes MIME once after NOT_FOUND and downloads the new attachment ID',async()=>{
    const t=setup(new EmailProviderError('NOT_FOUND'));
    expect(await t.reader.durableDownload(integration,'m','root.0')).toEqual(Buffer.from('%PDF-data'));
    expect(t.getMessage).toHaveBeenLastCalledWith(expect.any(Object),'m',{fresh:true});
    expect(t.downloadAttachment.mock.calls.map(c=>c[2])).toEqual(['old','new']);
  });
  it.each(['AUTH','ACCESS','RATE_LIMIT','TRANSIENT'] as const)('does not immediately replay %s',async category=>{
    const t=setup(new EmailProviderError(category));
    await expect(t.reader.durableDownload(integration,'m','root.0')).rejects.toMatchObject({category});
    expect(t.getMessage).toHaveBeenCalledTimes(1);expect(t.downloadAttachment).toHaveBeenCalledTimes(1);
  });
});

it('checks each matching fresh sender and fails closed on post-fetch revocation without another body request',async()=>{
  const integration:any={firebaseId:'owner',connectedAccountId:'ca',status:'ACTIVE',connectionBackend:'COMPOSIO',provider:'GOOGLE'};
  const message=(id:string)=>({id,payload:{headers:[{name:'From',value:id+'@example.com'}],
    parts:[{filename:id+'.pdf',mimeType:'application/pdf',body:{attachmentId:id}}]}});
  const provider:any={
    getMessageBatch:jest.fn(async()=>new Map([['a',message('a')],['b',message('b')],['wrong',message('other')]])),
    assertCachedAccess:jest.fn().mockResolvedValue(undefined),
    getMessage:jest.fn(),
  };
  const reader=new GmailReaderService({} as any,provider);
  const read=()=>reader.initialAttachmentBatch(integration,['a','b','wrong','absent']);
  await expect(read()).rejects.toMatchObject({category:'ACCESS'});
  await gmailScan.run({reads:new InitialGmailReads('batch'),textOnly:new Map()},async()=>{
    const parts=await read();
    expect([...parts.keys()]).toEqual(['a','b']);
    expect(parts.get('a')?.[0].filename).toBe('a.pdf');
    expect(provider.assertCachedAccess.mock.calls.map(([a])=>a.senderEmail)).toEqual(['a@example.com','b@example.com']);
    provider.assertCachedAccess.mockRejectedValueOnce(new EmailProviderError('AUTH'));
    await expect(read()).rejects.toMatchObject({category:'AUTH'});
    expect(provider.assertCachedAccess).toHaveBeenCalledTimes(4);
    provider.assertCachedAccess.mockRejectedValueOnce(new EmailRuleBlockedError());
    expect([...(await read()).keys()]).toEqual(['b']);
    expect(provider.getMessage).not.toHaveBeenCalled();
  });
});
