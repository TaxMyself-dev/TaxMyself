import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { Business } from '../business/business.entity';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { GoogleDriveService } from '../google-drive/google-drive.service';

type Step = { file: string; from: string; to: string };

/** One instance per save. The caller holds the payment and document locks until commit. */
export class HomeFileMove {
  private readonly attempted: Step[] = [];
  constructor(private drive: Pick<GoogleDriveService, 'getIntakeFileMetadata' | 'moveFile'>) {}

  private async parent(file: string) {
    const meta = await this.drive.getIntakeFileMetadata(file);
    if (meta.trashed || meta.parents?.length !== 1) throw new ConflictException();
    return meta.parents[0];
  }

  async move(manager: EntityManager, uid: string, owner: number, source: string, target: string, docs: ExtractedDocument[]) {
    const folders = [];
    for (const businessNumber of [source, target].sort()) {
      folders.push(await manager.findOne(Business, {
        where: { firebaseId: uid, businessNumber },
        select: ['businessNumber', 'driveInboxFolderId', 'driveProcessedFolderId'],
        lock: { mode: 'pessimistic_write' },
      }));
    }
    const origin = folders.find(b => b?.businessNumber === source);
    const to = folders.find(b => b?.businessNumber === target)?.driveProcessedFolderId;
    const files = [...new Set(docs.map(d => d.driveFileId))];
    if (!origin || !to || !files.length || files.some(f => !f) || !owner ||
        docs.some(d => d.userId !== owner || d.businessNumber !== source)) throw new ConflictException();
    // Never transfer unrelated pages of a multi-document PDF.
    const rows = await manager.getRepository(ExtractedDocument).createQueryBuilder('d')
      .select(['d.id']).where({ driveFileId: In(files) }).setLock('pessimistic_write').getMany();
    if (rows.length !== docs.length || rows.some(r => !docs.some(d => d.id === r.id)))
      throw new ConflictException('אי אפשר להעביר קובץ שכולל מסמכים נוספים.');
    const steps: Step[] = [];
    for (const file of files) {
      const from = await this.parent(file);
      if (!from || ![origin.driveInboxFolderId, origin.driveProcessedFolderId].includes(from) || from === to)
        throw new ConflictException();
      const imports = await manager.query(
        'SELECT id,content_hash,email_work_state FROM imported_documents WHERE firebase_id=? AND business_number=? AND drive_file_id=? FOR UPDATE',
        [uid, source, file]);
      for (const item of imports) {
        if (item.email_work_state && !['LEGACY','AWAITING_APPROVAL'].includes(item.email_work_state))
          throw new ConflictException('המסמך עדיין בעיבוד.');
        const existing = await manager.query(
          'SELECT id FROM imported_documents WHERE firebase_id=? AND business_number=? AND content_hash=? FOR UPDATE',
          [uid, target, item.content_hash]);
        if (existing.length) throw new ConflictException('המסמך כבר קיים בעסק שנבחר.');
        const result = await manager.query(
          'UPDATE imported_documents SET business_number=?, drive_folder_id=? WHERE id=? AND firebase_id=? AND business_number=?',
          [target, to, item.id, uid, source]);
        if (result.affectedRows !== 1) throw new ConflictException();
      }
      steps.push({ file, from, to });
    }
    for (const step of steps) {
      this.attempted.push(step);
      await this.drive.moveFile(step.file, step.from, step.to);
      if (await this.parent(step.file) !== step.to) throw new ConflictException();
    }
  }

  // A remote timeout can occur after Drive applied the change. Inspect before undoing.
  async restore() {
    let incomplete = false;
    for (const {file, from, to} of this.attempted.reverse()) {
      try {
        if (await this.parent(file) === to) await this.drive.moveFile(file, to, from);
        if (await this.parent(file) !== from) incomplete = true;
      } catch {
        incomplete = true;
      }
    }
    if (incomplete) throw new ServiceUnavailableException('יש לבדוק את מיקום הקבצים בשני העסקים.');
  }
}
