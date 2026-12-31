import { CommonModule } from '@angular/common';
import { Component, NgModule, OnInit } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { environment } from 'src/environments/environment';
import { SharedModule } from '../../shared/shared.module';
import { FormTypes } from '../../shared/enums';
import { ButtonComponent } from '../../components/button/button.component';
import { InputTextComponent } from '../../components/input-text/input-text.component';

interface Campaign { updatedAt?: string | null; version?: string; needsImport?: boolean; title: string; slug: string; path: string; views: number }

@Component({
  selector: 'app-admin-videos',
  standalone: false,
  templateUrl: './admin-videos.component.html',
  styleUrls: ['./admin-videos.component.scss'],
})
export class AdminVideosComponent implements OnInit {
  readonly endpoint = environment.apiUrl + 'admin/videos';
  readonly domain = 'https://keepintax.co.il';
  readonly fileType = FormTypes.FILE;
  readonly form = new FormGroup({
    title: new FormControl('', {nonNullable:true, validators:[Validators.required,Validators.maxLength(100)]}),
    slug: new FormControl('', {nonNullable:true, validators:[Validators.required,Validators.maxLength(64),Validators.pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)]}),
    video: new FormControl(''),
    flyer: new FormControl(''),
  });
  readonly replacementForm = new FormGroup({
    title: new FormControl('', {nonNullable:true, validators:[Validators.required,Validators.maxLength(100)]}),
    file: new FormControl(''),
    poster: new FormControl(''),
  });
  editing?: Campaign;
  replacementFlyer?: File;
  private readonly invalidFiles = new Set<string>();
  replacement?: File;
  rows: Campaign[] = [];
  expanded = false;
  loading = false;
  publishing = false;
  message = '';
  error = '';
  video?: File;
  flyer?: File;
  constructor(private http: HttpClient) {}
  ngOnInit() { this.refresh(); }

  refresh() {
    if (this.loading || this.publishing) return;
    this.loading = true;
    this.error = '';
    this.http.get<Campaign[]>(this.endpoint).pipe(finalize(()=>this.loading=false)).subscribe({
      next: rows => this.rows = rows,
      error: () => this.error = 'טעינת הסרטונים נכשלה. נסו לרענן.',
    });
  }

  get slug() { return this.form.controls.slug.value; }
  get taken() { return this.slug === 'expenses' || this.rows.some(r=>r.slug===this.slug); }

  select(kind:'video'|'flyer'|'replacement'|'replacementFlyer', event:unknown) {
    const file = (event as { target: HTMLInputElement }).target.files?.[0];
    this[kind] = undefined;
    this.error = this.message = '';
    const image = kind === 'flyer' || kind === 'replacementFlyer';
    this.invalidFiles.delete(kind);
    if (!file) return;
    if (!image && (!file.size || file.type !== 'video/mp4' || file.size > 24*1024*1024)) {
      this.error = 'בחרו סרטון MP4 עד 24 מ״ב';
    } else if (image && (!file.size || !['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5*1024*1024)) {
      this.error = 'בחרו פלייר JPG, PNG או WebP עד 5 מ״ב';
    } else this[kind] = file;
    if (this.error) this.invalidFiles.add(kind);
  }

  get ready() {
    return this.form.valid && !!this.form.controls.title.value.trim() && !this.taken &&
      !!this.video && !!this.flyer && !this.publishing && !this.loading;
  }

  publish() {
    if (!this.ready) return;
    const data = new FormData();
    data.set('slug',this.slug);
    data.set('title',this.form.controls.title.value.trim());
    data.set('video',this.video!);
    data.set('flyer',this.flyer!);
    this.publishing = true;
    this.error = this.message = '';
    this.http.post<Campaign>(this.endpoint,data).pipe(finalize(()=>this.publishing=false)).subscribe({
      next: row => {
        this.rows = [row,...this.rows];
        this.expanded = false;
        this.form.reset();
        this.video = this.flyer = undefined;
        this.message = 'הסרטון פורסם. הקישור מוכן לשיתוף.';
      },
      error: (err:HttpErrorResponse) => {
        this.error = err.status === 409 ? 'הכתובת כבר בשימוש. בחרו כתובת אחרת.' :
          err.status === 400 && typeof err.error?.message === 'string' ? err.error.message :
          'לא התקבל אישור לפרסום. רעננו את הרשימה לפני ניסיון נוסף.';
      }
    });
  }

  edit(row?: Campaign) {
    if (this.loading || this.publishing) return;
    this.editing = row;
    this.replacement = this.replacementFlyer = undefined;
    this.invalidFiles.clear();
    this.replacementForm.reset({title: row?.title ?? ''});
    this.error = this.message = '';
    this.expanded = false;
  }

  get canSave() {
    const title = this.replacementForm.controls.title.value.trim();
    return !!this.editing?.version && !this.publishing && !this.loading &&
      this.replacementForm.valid && !!title && !this.invalidFiles.size &&
      (!!this.replacement || !!this.replacementFlyer || title !== this.editing.title);
  }

  saveEdit(row: Campaign) {
    if (this.editing !== row || !row.version || !this.canSave) return;
    const data = new FormData();
    const title = this.replacementForm.controls.title.value.trim();
    if (title !== row.title) data.set('title', title);
    if (this.replacement) data.set('video', this.replacement);
    if (this.replacementFlyer) data.set('flyer', this.replacementFlyer);
    data.set('version', row.version);
    this.publishing = true;
    this.error = '';
    this.message = 'שומר שינויים…';
    this.http.post<void>(this.endpoint + '/' + row.slug + '/edit', data).subscribe({
      next: () => {
        this.publishing = false;
        this.edit();
        row.title = title;
        row.needsImport = false;
        row.version = undefined;
        this.message = 'השינויים נשמרו. הקישור ומספר הצפיות נשמרו.';
        this.refresh();
      },
      error: (err: HttpErrorResponse) => {
        this.publishing = false;
        this.message = '';
        if (err.status === 409) {
          this.edit();
          this.refresh();
          this.error = 'הסרטון השתנה. בדקו את הגרסה העדכנית לפני עריכה נוספת.';
        } else {
          this.error = err.status === 400 && typeof err.error?.message === 'string' ?
            err.error.message : 'לא התקבל אישור לשמירה. בדקו את הסרטון לפני ניסיון נוסף.';
        }
      },
    });
  }

  importOriginal(row: Campaign) {
    if (!row.needsImport || this.publishing || this.loading) return;
    this.publishing = true;
    this.message = 'מעביר את הסרטון והפלייר לאחסון…';
    this.error = '';
    this.http.post<void>(this.endpoint + '/import-original', {}).pipe(
      finalize(() => this.publishing = false)
    ).subscribe({
      next: () => {
        row.needsImport = false;
        row.version = undefined;
        this.publishing = false;
        this.refresh();
        this.message = 'הסרטון והפלייר הועברו. הקישור ומספר הצפיות נשמרו.';
      },
      error: () => {
        this.message = '';
        this.error = 'ההעברה לא אושרה. רעננו את הרשימה לפני ניסיון נוסף.';
      },
    });
  }

  async copy(row: Campaign) {
    this.error = this.message = '';
    try {
      await navigator.clipboard.writeText(this.domain + row.path);
      this.message = 'הקישור הועתק';
    } catch { this.error = 'לא ניתן להעתיק אוטומטית. אפשר להעתיק את הקישור מהרשימה.'; }
  }
}

@NgModule({
  declarations: [AdminVideosComponent],
  imports: [CommonModule, SharedModule, ButtonComponent, InputTextComponent],
  exports: [AdminVideosComponent],
})
export class AdminVideosModule {}
