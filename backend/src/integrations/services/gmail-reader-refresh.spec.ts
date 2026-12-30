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
