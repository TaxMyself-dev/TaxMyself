import { GoogleDriveService } from './google-drive.service';
it('bounds both Drive account attempts and disables implicit retries',async()=>{
 const update=jest.fn().mockRejectedValue(new Error('temporary'));
 const fallback=jest.fn().mockResolvedValue({});
 const service:any=Object.create(GoogleDriveService.prototype);
 service.getSystemDrive=()=>({files:{update}});service.getDrive=()=>({drive:{files:{update:fallback}}});service.logger={warn:jest.fn(),error:jest.fn()};
 await service.moveFile('file','source','target');
 for(const fn of [update,fallback])expect(fn).toHaveBeenCalledWith(expect.objectContaining({fileId:'file',addParents:'target',removeParents:'source'}),expect.objectContaining({timeout:30000,retry:false}));
});
