import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'crypto';
import sharp = require('sharp');

export const ORIGINAL = 'expenses';
const ROOT = 'marketing-videos/';
const RECORDS = ROOT + 'published/';
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const validSlug = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 64 && slugPattern.test(s);
export const MAX_VIDEO = 24 * 1024 * 1024;
export const MAX_FLYER = 5 * 1024 * 1024;
export type Upload = {
  video?: Express.Multer.File[];
  flyer?: Express.Multer.File[];
};
export interface Campaign {
  slug: string;
  title: string;
  id: string;
}
const original: Campaign = {
  slug: ORIGINAL,
  title: 'הגיע הזמן שהכסף שלכם יישאר אצלכם',
  id: '',
};

// Check the top-level MP4 boxes before allowing a public video upload.
function isMp4(b: Buffer) {
  let movie = false,
    data = false;
  if (b.length < 32 || b.toString('ascii', 4, 8) !== 'ftyp') return false;
  for (let offset = 0; offset < b.length; ) {
    if (offset + 8 > b.length) return false;
    let size = b.readUInt32BE(offset) || b.length - offset;
    const type = b.toString('ascii', offset + 4, offset + 8);
    if (size === 1) {
      if (offset + 16 > b.length || b.readUInt32BE(offset + 8)) return false;
      size = b.readUInt32BE(offset + 12);
      if (size < 16) return false;
    }
    if (size < 8 || size > b.length - offset) return false;
    if (type === 'moov') {
      const box = b.subarray(offset + 8, offset + size);
      movie = box.includes('vide') && box.includes('avc1');
    }
    if (type === 'mdat' && size > 8) data = true;
    offset += size;
  }
  return movie && data;
}

@Injectable()
export class CampaignsService {
  private get bucket() {
    return admin.storage().bucket();
  }
  private record(slug: string) {
    return this.bucket.file(RECORDS + slug);
  }
  private asset(id: string, name: string) {
    return this.bucket.file(ROOT + 'assets/' + id + '/' + name);
  }

  private checkedVideo(files: Upload) {
    const video = files?.video?.[0];
    if (
      !video?.buffer?.length ||
      video.buffer.length > MAX_VIDEO ||
      video.mimetype !== 'video/mp4' ||
      !isMp4(video.buffer)
    )
      throw new BadRequestException('יש לבחור סרטון MP4 בקידוד H.264 עד 24MB');
    return video;
  }

  // The dedicated object takes precedence over either original source.
  // One conditional storage write switches playback without touching the flyer.
  private replacement() {
    return this.asset(ORIGINAL, 'video.mp4');
  }

  private async replacementVersion() {
    try {
      const [metadata] = await this.replacement().getMetadata();
      return String(metadata.generation);
    } catch (e) {
      if (e.code === 404) return '0';
      throw e;
    }
  }

  async replaceOriginal(version: string, files: Upload) {
    if (typeof version !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(version))
      throw new BadRequestException('יש לרענן את הרשימה לפני ההחלפה');
    const video = this.checkedVideo(files);
    try {
      await this.replacement().save(video.buffer, {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: version === '0' ? 0 : version },
        metadata: {
          contentType: 'video/mp4',
          cacheControl: 'private, no-store',
        },
      });
    } catch (e) {
      if (e.code === 412)
        throw new ConflictException(
          'הסרטון השתנה. רעננו את הרשימה לפני החלפה נוספת.',
        );
      throw e;
    }
  }

  async publish(slug: string, title: string, files: Upload) {
    if (
      !validSlug(slug) ||
      slug === ORIGINAL ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 100
    )
      throw new BadRequestException('כתובת או כותרת לא תקינה');
    const video = this.checkedVideo(files);
    const flyer = files?.flyer?.[0];
    if (!flyer?.buffer?.length || flyer.buffer.length > MAX_FLYER)
      throw new BadRequestException('יש לבחור תמונה עד 5MB');
    let jpeg: Buffer;
    try {
      const image = sharp(flyer.buffer, { limitInputPixels: 16000000 });
      const meta = await image.metadata();
      if (
        !['png', 'jpeg', 'webp'].includes(meta.format) ||
        (meta.pages ?? 1) !== 1
      )
        throw new Error();
      jpeg = await image
        .rotate()
        .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 86 })
        .toBuffer();
    } catch {
      throw new BadRequestException(
        'יש לבחור פלייר תקין מסוג PNG, JPG או WebP',
      );
    }
    return this.store(slug, title, video.buffer, jpeg);
  }

  // Only fetch the two fixed, versioned originals. Never follow redirects or
  // publish a hosting error page in place of an asset.
  private async source(name: string, digest: string, limit: number) {
    const response = await fetch(
      'https://keepintax.co.il/media/watch/' + name,
      {
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!response.ok || !response.body) throw new ServiceUnavailableException();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new ServiceUnavailableException();
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    if (createHash('sha256').update(bytes).digest('hex') !== digest)
      throw new ServiceUnavailableException(
        'קובץ המקור אינו תואם לגרסה המקורית',
      );
    return bytes;
  }

  async importOriginal() {
    if (
      (await this.replacementVersion()) !== '0' ||
      (await this.find(ORIGINAL)).id
    )
      return;
    const video = await this.source(
      'expenses-v13.mp4',
      '120ee6114a6d1b1824503689cb294272b91e1b4ae739fade5508732603dd4ab4',
      MAX_VIDEO,
    );
    const flyer = await this.source(
      'expenses-v5.png',
      'd535ac07f51aef392b32e352a1e66722b867419f5a43f4c8fc98545681786853',
      MAX_FLYER,
    );
    try {
      await this.store(ORIGINAL, original.title, video, flyer);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
  }

  private async store(
    slug: string,
    title: string,
    video: Buffer,
    flyer: Buffer,
  ) {
    const png = slug === ORIGINAL;
    const campaign: Campaign = { slug, title: title.trim(), id: randomUUID() };
    const mp4 = this.asset(campaign.id, 'video.mp4'),
      poster = this.asset(campaign.id, png ? 'flyer.png' : 'flyer.jpg');
    // The slug is claimed atomically only after both private objects exist.
    try {
      await mp4.save(video, {
        resumable: false,
        metadata: { contentType: 'video/mp4' },
      });
      await poster.save(flyer, {
        resumable: false,
        metadata: { contentType: png ? 'image/png' : 'image/jpeg' },
      });
    } catch (e) {
      await Promise.allSettled([mp4.delete(), poster.delete()]);
      throw e;
    }
    try {
      await this.record(slug).save(JSON.stringify(campaign), {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'application/json' },
      });
    } catch (e) {
      // A lost acknowledgement may mean our write actually succeeded.
      const existing = await this.find(slug).catch(() => null);
      if (existing?.id === campaign.id) return campaign;
      if (existing || e.code === 412) {
        await Promise.allSettled([mp4.delete(), poster.delete()]);
        throw new ConflictException('כתובת זו כבר בשימוש');
      }
      throw e;
    }
    return campaign;
  }

  async find(slug: string): Promise<Campaign> {
    if (!validSlug(slug)) throw new NotFoundException();

    try {
      const [data] = await this.record(slug).download();
      return JSON.parse(data.toString());
    } catch (e) {
      if (e.code === 404 && slug === ORIGINAL) return original;
      if (e.code === 404) throw new NotFoundException();
      throw e;
    }
  }

  async flyer(slug: string) {
    const { id } = await this.find(slug);
    if (!id) return null;
    return (
      await this.asset(
        id,
        slug === ORIGINAL ? 'flyer.png' : 'flyer.jpg',
      ).download()
    )[0];
  }

  async videoUrl(slug: string) {
    if (slug === ORIGINAL && (await this.replacementVersion()) !== '0') {
      return (
        await this.replacement().getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + 3600000,
        })
      )[0];
    }
    const { id } = await this.find(slug);
    if (!id) return 'https://keepintax.co.il/media/watch/expenses-v13.mp4';
    return (
      await this.asset(id, 'video.mp4').getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: Date.now() + 3600000,
      })
    )[0];
  }

  async list() {
    const [records] = await this.bucket.getFiles({ prefix: RECORDS });
    const [counters] = await this.bucket.getFiles({ prefix: ROOT + 'counts/' });
    const totals = new Map<string, number>();
    for (const f of counters) {
      const slug = f.name.split('/')[2];
      totals.set(
        slug,
        (totals.get(slug) || 0) + Number(f.metadata.metadata?.views || 0),
      );
    }
    const version = await this.replacementVersion();
    const result = [await this.find(ORIGINAL)];
    for (const file of records)
      if (file.name !== RECORDS + ORIGINAL)
        result.push(await this.find(file.name.slice(RECORDS.length)));
    return result.map(({ slug, title, id }) => ({
      needsImport: !id && version === '0',
      version: slug === ORIGINAL ? version : undefined,
      slug,
      title,
      views: totals.get(slug) || 0,
      path: slug === ORIGINAL ? '/watch' : '/watch/' + slug,
    }));
  }

  // Shard concurrent plays. Conditional updates prevent lost increments across instances.
  async count(slug: string, play: string) {
    if (typeof play !== 'string' || !/^[a-f0-9]{32}$/.test(play))
      throw new BadRequestException();
    if (slug !== ORIGINAL) await this.find(slug);
    const counter = this.bucket.file(ROOT + 'counts/' + slug + '/' + play[0]);
    for (let i = 0; i < 6; i++) {
      try {
        const [m] = await counter.getMetadata();
        const recent = String(m.metadata?.recent || '').split(',');
        if (recent.includes(play)) return;
        const metadata = {
          views: String(Number(m.metadata?.views || 0) + 1),
          recent: [play, ...recent.slice(0, 63)].join(','),
        };
        await counter.setMetadata(
          { metadata },
          { ifMetagenerationMatch: Number(m.metageneration) },
        );
        return;
      } catch (e) {
        if (e.code === 404) {
          try {
            await counter.save('', {
              resumable: false,
              preconditionOpts: { ifGenerationMatch: 0 },
              metadata: { metadata: { views: '1', recent: play } },
            });
            return;
          } catch (createError) {
            if (createError.code !== 412) throw createError;
          }
        } else if (e.code !== 412) throw e;
      }
    }
    throw new ServiceUnavailableException();
  }
}
