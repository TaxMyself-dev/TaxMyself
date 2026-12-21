import { gmailBatchBody, parseGmailMessageBatch } from './gmail-message-batch';

const type = 'multipart/mixed; boundary=sample';
const full = (id: string) => ({id, threadId:'t', payload:{mimeType:'multipart/mixed', headers:[{name:'From',value:'test@example.test'}],body:{size:0},parts:[
  {mimeType:'text/html',body:{size:1,data:'YQ'}},
  {mimeType:'application/pdf',filename:'fixture.pdf',body:{size:10,attachmentId:'opaque'}},
]}});
const part = (index: number, status: number, body: unknown) => [
  '--sample', 'Content-Type: application/http', 'Content-ID: <response-msg-' + index + '>', '',
  'HTTP/1.1 ' + status + ' Result', 'Content-Type: application/json', '', JSON.stringify(body), '',
].join('\r\n');
const end = '--sample--\r\n';

it('sends only full read requests and bounds the number of IDs', () => {
  const b = gmailBatchBody(['a','b','c','d']);
  const wire = Buffer.from(b.base64,'base64').toString();
  expect(wire.match(/GET .*\?format=full HTTP\/1.1/g)).toHaveLength(4);
  expect(() => gmailBatchBody(Array.from({length:51},(_,i)=>String(i)))).toThrow();
  expect(() => gmailBatchBody(['a','bad\r\nGET'])).toThrow();
});

it('returns full MIME, including nested links and attachments, and leaves 404 or missing responses for fallback', () => {
  const message=full('a');
  const p=parseGmailMessageBatch(['a','b','c'],type,part(1,404,{error:{code:404}})+part(0,200,message)+end);
  expect([...p.entries()]).toEqual([['a',message]]);
});

it('rejects duplicate, mismatched, truncated and incomplete responses', () => {
  const incomplete=full('a');
  incomplete.payload.parts[0].body.size=7;
  for(const body of [part(0,200,full('a'))+part(0,200,full('a'))+end,part(0,200,full('b'))+end,part(0,200,full('a')),part(0,200,incomplete)+end])
    expect(parseGmailMessageBatch(['a','b'],type,body).size).toBe(0);
});
