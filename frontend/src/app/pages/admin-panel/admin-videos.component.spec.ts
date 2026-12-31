import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { AdminVideosModule, AdminVideosComponent } from './admin-videos.component';

describe('Admin video publishing', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports:[AdminVideosModule,NoopAnimationsModule],
      providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(AdminVideosComponent);
    const c = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(c.endpoint).flush([{title:'מקורי',slug:'expenses',path:'/watch',views:9,needsImport:true,version:"0"}]);
    c.expanded = true;
    fixture.detectChanges();
    const choose = (kind:string, type:string) => {
      const file = new File(['sample'],kind,{type});
      const input = fixture.nativeElement.querySelector('input[title="'+kind+'"]') as HTMLInputElement;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    };
    c.form.patchValue({slug:'summer-1',title:'קיץ'});
    choose('בחירת סרטון','video/mp4');
    choose('בחירת פלייר','image/png');
    return {c,fixture,http,choose};
  }
  it('sends only the selected replacement after confirmation and refreshes the existing row',()=>{
    const {c,fixture,http,choose}=setup();
    const row=c.rows[0];
    const url=c.endpoint+'/replace-original';
    c.toggleReplacement();
    fixture.detectChanges();
    choose('בחירת סרטון חלופי','image/png');
    c.replaceOriginal(row);
    http.expectNone(url);
    choose('בחירת סרטון חלופי','video/mp4');
    http.expectNone(url);
    c.replaceOriginal(row);
    c.replaceOriginal(row);
    const req=http.expectOne(url);
    const data=req.request.body as FormData;
    expect(data.get('version')).toBe('0');
    expect(data.get('video')).toBe(c.replacement!);
    expect(data.has('flyer')).toBeFalse();
    req.flush(null,{status:204,statusText:'No Content'});
    http.expectOne(c.endpoint).flush([{...row,version:'2'}]);
    expect(c.replacing).toBeFalse();
    expect(c.rows[0].views).toBe(9);
    expect(c.rows[0].path).toBe('/watch');
    http.verify();
  });
  it('cancels without uploading and stops on a stale replacement',()=>{
    const {c,fixture,http,choose}=setup();
    c.toggleReplacement();
    fixture.detectChanges();
    choose('בחירת סרטון חלופי','video/mp4');
    c.toggleReplacement();
    expect(c.replacement).toBeUndefined();
    c.toggleReplacement();
    fixture.detectChanges();
    choose('בחירת סרטון חלופי','video/mp4');
    c.replaceOriginal({...c.rows[0],path:'/watch/other'});
    http.expectNone(c.endpoint+'/replace-original');
    c.replaceOriginal(c.rows[0]);
    http.expectOne(c.endpoint+'/replace-original').flush({}, {status:409,statusText:'Conflict'});
    expect(c.error).toContain('השתנה');
    expect(c.replacing).toBeFalse();
    http.verify();
  });
  it('imports the original once and retains its URL and views',()=>{
    const {c,fixture,http}=setup();
    const row=c.rows[0];
    expect(fixture.nativeElement.textContent).toContain('העברת הסרטון והפלייר');
    c.importOriginal(row); c.importOriginal(row);
    const req=http.expectOne(c.endpoint+'/import-original');
    expect(req.request.method).toBe('POST');
    req.flush(null,{status:204,statusText:'No Content'});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('העברת הסרטון והפלייר');
    expect(row.path).toBe('/watch');
    expect(row.views).toBe(9);
    c.importOriginal(row);
    http.verify();
  });
  it('publishes both files once and displays the new permanent URL',()=>{
    const {c,fixture,http}=setup();
    expect(c.ready).toBeTrue();
    c.publish();c.publish();
    const req=http.expectOne(c.endpoint);
    expect(req.request.method).toBe('POST');
    const data = req.request.body as FormData;
    expect(data.get('slug')).toBe('summer-1');
    expect(data.get('video')).toBeInstanceOf(File);
    expect(data.get('flyer')).toBeInstanceOf(File);
    req.flush({slug:'summer-1',title:'קיץ',path:'/watch/summer-1',views:0});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('https://keepintax.co.il/watch/summer-1');
    expect(fixture.nativeElement.textContent).toContain('9 צפיות');
    expect(c.ready).toBeFalse();
    http.verify();
  });
  it('blocks reserved and invalid links and keeps uploads on conflict',()=>{
    const {c,http}=setup();
    for(const slug of ['expenses','../oops','a/b','BAD','']) {
      c.form.controls.slug.setValue(slug); c.publish(); http.expectNone(c.endpoint);
    }
    c.form.controls.slug.setValue('new');
    c.publish();
    http.expectOne(c.endpoint).flush({}, {status:409,statusText:'Conflict'});
    expect(c.error).toContain('בשימוש');
    expect(c.video).toBeDefined();
    expect(c.publishing).toBeFalse();
    http.verify();
  });
});
