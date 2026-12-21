import { extractDocumentLinks, nonDocumentLinkReason } from './link-policy';
import { GmailReaderService } from '../../integrations/services/gmail-reader.service';
import { EmailIntakeStore } from '../email-intake.store';

const filtered = [
  'https://apps.apple.com/il/app/example/id123',
  'https://apps.apple.com/app/id456',
  'https://play.google.com/store/apps/details?id=com.example.app',
  'https://www.instagram.com/example/',
  'https://www.facebook.com/example',
  'https://www.linkedin.com/company/example/',
];
const retained = [
  'https://www.facebook.com/l.php?u=https%3A%2F%2Fdocs.example.org%2Fa.pdf',
  'https://www.facebook.com/example?redirect=invoice',
  'https://www.facebook.com/files/document.pdf',
  'https://www.facebook.com/invoice.pdf',
  'https://www.instagram.com/p/abc',
  'https://www.linkedin.com/posts/example',
  'https://apps.apple.com.evil.example/app/example/id123',
  'https://example.org/apps.apple.com/app/example/id123',
  'https://apps.apple.com/il/app/example/id123?redirect=invoice',
  'https://play.google.com/store/apps/details?redirect=invoice',
  'https://acrobat.adobe.com/a',
  'https://adobeacrobat.app.link/a',
  'https://59.email.stripe.com/a',
  'https://drive.google.com/file/d/123/view',
  'https://unknown.example.org/opaque',
  'https://docs.example.org/a.pdf',
  'not a URL',
];
const mail = (urls: string[], plain = false): any => ({id:'m',payload:{
  mimeType:plain?'text/plain':'text/html',
  headers:[{name:'Subject',value:'Your invoice'},{name:'From',value:'supplier@example.org'}],
  body:{data:Buffer.from(urls.map(u=>plain?`Download invoice ${u}`:`<a href="${u.replace(/&/g,'&amp;')}">Download invoice</a>`).join('\n')).toString('base64url')},
}});

describe('narrow non-document link filtering',()=>{
  it.each(filtered)('recognizes an explicit app/profile URL: %s',url=>{
    expect(nonDocumentLinkReason(url)).toMatch(/^LINK_(APP_LISTING|SOCIAL_PROFILE)$/);
  });
  it.each(retained)('retains uncertain/document/tracking URL: %s',url=>{
    expect(nonDocumentLinkReason(url)).toBeUndefined();
  });
  it.each([false,true])('marks filtered links in HTML/plain discovery (%s)',plain=>{
    const links=extractDocumentLinks(mail([...filtered,'https://docs.example.org/a.pdf'],plain));
    expect(links.filter(l=>l.skip)).toHaveLength(6);
    expect(links.filter(l=>!l.skip).map(l=>l.url)).toEqual(['https://docs.example.org/a.pdf']);
    expect(new Set(links.map(l=>l.path)).size).toBe(7);
  });
  it('does not consume the ten-document limit, bounds filtered entries and preserves identity',()=>{
    const noise=Array.from({length:15},(_,i)=>`https://www.instagram.com/profile${i}`);
    const docs=Array.from({length:12},(_,i)=>`https://docs.example.org/${i}.pdf`);
    const links=extractDocumentLinks(mail([...noise,...docs,...noise]));
    expect(links.filter(l=>l.skip)).toHaveLength(10);
    expect(links.filter(l=>!l.skip).map(l=>l.url)).toEqual(docs.slice(0,10));
    expect(links[0].path).toBe(extractDocumentLinks(mail([docs[0]]))[0].path);
  });
  it('keeps social URLs with fragments uncertain before fragment normalization',()=>{
    const links=extractDocumentLinks(mail(['https://www.instagram.com/example/#document']));
    expect(links[0].skip).toBeUndefined();
  });
  it('persists recognized sources as FILTERED rather than queued download work',async()=>{
    const provider:any={getMessage:jest.fn(async()=>mail([...filtered,'https://docs.example.org/a.pdf']))};
    const reader=new GmailReaderService({} as any,provider);
    const integration:any={status:'ACTIVE',connectionBackend:'COMPOSIO',connectedAccountId:'ca',firebaseId:'owner'};
    const parts=await reader.durableParts(integration,'m');
    expect(parts.filter(p=>p.skip)).toHaveLength(6);
    const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT')?[]:{affectedRows:1});
    const store=new EmailIntakeStore({} as any);
    (store as any).transaction=async(fn:any)=>fn({});
    (store as any).fencedRun=async()=>{};
    (store as any).query=query;
    await store.recordParts({id:'run',firebase_id:'owner',integration_id:1} as any,'token',{id:'message',message_id:'m'} as any,parts);
    const inserts=query.mock.calls.filter(([sql])=>sql.startsWith('INSERT')) as any[];
    expect(inserts).toHaveLength(7);
    expect(inserts.filter(([,args])=>args[4]==='FILTERED')).toHaveLength(6);
    expect(inserts.filter(([,args])=>args[4]==='DISCOVERED')).toHaveLength(1);
    for(const [,args] of inserts.filter(([,args])=>args[4]==='FILTERED'))expect(args[7]).toMatch(/^LINK_(APP_LISTING|SOCIAL_PROFILE)$/);
    expect(provider.getMessage).toHaveBeenCalledTimes(1);
  });
});
