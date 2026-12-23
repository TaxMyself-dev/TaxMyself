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
