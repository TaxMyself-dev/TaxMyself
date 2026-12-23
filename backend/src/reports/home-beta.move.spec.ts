import { HomeFileMove } from './home-beta.move';

describe('home business transfer', () => {
  function setup() {
    const parents = new Map([['a','A'],['b','A']]);
    const docs = ['a','b'].map((driveFileId,id)=>({id,driveFileId,userId:1,businessNumber:'A'}));
    const drive = {
      getIntakeFileMetadata: jest.fn(async (file:string)=>({parents:[parents.get(file)]})),
      moveFile: jest.fn(async (file:string,_from:string,to:string)=>{parents.set(file,to);}),
    };
    const builder:any={select:()=>builder,where:()=>builder,setLock:()=>builder,getMany:jest.fn(async()=>docs)};
    const manager:any={
      findOne:jest.fn(async (_entity,query)=>({businessNumber:query.where.businessNumber,driveProcessedFolderId:query.where.businessNumber})),
      getRepository:()=>({createQueryBuilder:()=>builder}),
      query:jest.fn(async (sql:string)=>sql.startsWith('UPDATE')?{affectedRows:1}:
        sql.includes('drive_file_id')?[{id:5,content_hash:'hash',email_work_state:'AWAITING_APPROVAL'}]:[]),
    };
    const transfer=new HomeFileMove(drive);
    return { drive,parents,manager,builder,transfer,move:()=>transfer.move(manager,'owner',1,'A','B',docs as any) };
  }

  it('moves both files and reassigns the import ledger',async()=>{
    const {parents,manager,move}=setup();
    await move();
    expect([...parents.values()]).toEqual(['B','B']);
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE imported_documents'),['B','B',5,'owner','A']);
  });
  it('restores both files on a late Drive failure, including a write that timed out after applying',async()=>{
    const {parents,move,drive,transfer}=setup();
    drive.moveFile.mockImplementation(async(file,_from,to)=>{
      parents.set(file,to);
      if(file==='b' && to==='B') throw Error('timeout');
    });
    await expect(move()).rejects.toThrow('timeout');
    await transfer.restore();
    expect([...parents.values()]).toEqual(['A','A']);
  });
  it('blocks a file that contains another document before moving anything',async()=>{
    const {move,drive,builder}=setup();
    builder.getMany.mockResolvedValue([{id:0},{id:1},{id:3}]);
    await expect(move()).rejects.toThrow();
    expect(drive.moveFile).not.toHaveBeenCalled();
  });
});
