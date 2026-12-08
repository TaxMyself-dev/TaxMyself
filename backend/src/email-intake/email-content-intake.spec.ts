import { EmailIntakeStorage } from './email-intake.storage';
describe('concurrent identical content intake',()=>{
  function setup(){
    const works=new Map<string,any>();let next=0;
    const store:any={enabled:()=>true,query:jest.fn(async(sql,args)=>{
      if(sql.startsWith('INSERT IGNORE')){const fields=sql.slice(sql.indexOf('(')+1,sql.indexOf(')')).split(',');const row=Object.fromEntries(fields.map((k,i)=>[k,args[i]]));const key=JSON.stringify([row.firebase_id,row.business_number,row.content_hash]);if(!works.has(key))works.set(key,{...row,id:++next});return{affectedRows:1};}
      if(sql.startsWith('SELECT *'))return[works.get(JSON.stringify(args))];return{affectedRows:1};
    }),work:async id=>[...works.values()].find(w=>w.id===id),claimWork:async work=>{if(work.claimed)return null;work.claimed=true;return 't';},updateWork:async(work,_token,changes)=>Object.assign(work,changes)};
    const imports:any={findOneBy:async({firebaseId,businessNumber,contentHash})=>works.get(JSON.stringify([firebaseId,businessNumber,contentHash]))||null};
    const businesses:any={findOneBy:async({firebaseId,businessNumber})=>({firebaseId,businessNumber,driveFolderId:'root',driveInboxFolderId:'inbox'})};
    let finish:any;const drive:any={ensureIntakeStaging:async()=> 'staging',findProtectedUploads:async()=>[],uploadProtectedFile:jest.fn(()=>new Promise(resolve=>finish=()=>resolve('file')))};
    const service=new EmailIntakeStorage(store,businesses,imports,drive,{} as any,{inspect:async()=>({kind:'readable'})} as any);
    const accept=(owner='a',business='b')=>service.accept({id:'run',firebase_id:owner,business_number:business} as any,{mime_type:'application/pdf',filename:'a.pdf'} as any,Buffer.from('%PDF-same'));
    return{service,drive,accept,release:()=>finish(),hasUpload:()=>!!finish};
  }
  it('uploads once and reuses completed work for the concurrent duplicate without retrying',async()=>{
    const t=setup(),a=t.accept(),b=t.accept();for(let i=0;i<30&&!t.hasUpload();i++)await Promise.resolve();expect(t.drive.uploadProtectedFile).toHaveBeenCalledTimes(1);t.release();const result=await Promise.all([a,b]);expect(result.map(x=>x.duplicate)).toEqual([false,true]);expect(result[0].id).toBe(result[1].id);expect(t.drive.uploadProtectedFile).toHaveBeenCalledTimes(1);
  });
  it('never serializes or shares results across owners or businesses',async()=>{
    const t=setup();t.drive.uploadProtectedFile.mockResolvedValue('file');const result=await Promise.all([t.accept('a','b'),t.accept('a','c'),t.accept('z','b')]);expect(t.drive.uploadProtectedFile).toHaveBeenCalledTimes(3);expect(new Set(result.map(x=>x.id)).size).toBe(3);
  });
  it('releases the local slot after failure while preserving SQL recovery checks',async()=>{
    const t=setup();t.drive.uploadProtectedFile.mockRejectedValueOnce(Error('upload failed')).mockResolvedValue('file');
    await expect(t.accept()).rejects.toThrow('upload failed');
    // A new intake may enter; a still-held SQL claim is not bypassed locally.
    await expect(t.accept()).rejects.toThrow('Content intake busy');
    expect((t.service as any).contentIntakes.size).toBe(0);
  });
});
