import { INestApplication, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request = require('supertest');
import {
  AdminVideosController,
  PublicVideosController,
} from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AdminGuard } from '../guards/admin.guard';

function storage() {
  const files = new Map<string, any>();
  const faults = { lostAck: false };
  const missing = () => {
    throw { code: 404 };
  };
  const file = (name: string) => ({
    name,
    get metadata() {
      return files.get(name)?.meta;
    },
    async save(data, opts) {
      const expected = opts.preconditionOpts?.ifGenerationMatch;
      const current = files.get(name)?.meta.generation || '0';
      if (expected !== undefined && String(expected) !== current)
        throw { code: 412 };
      files.set(name, {
        data,
        meta: {
          ...opts.metadata,
          generation: String(Number(current) + 1),
          updated: new Date(
            1700000000000 + Number(current) * 1000,
          ).toISOString(),
          metageneration: 1,
        },
      });
      if (faults.lostAck && name.includes('/published/')) {
        faults.lostAck = false;
        throw { code: 412 };
      }
    },
    async download() {
      return [files.get(name)?.data ?? missing()];
    },
    async getMetadata() {
      return [files.get(name)?.meta ?? missing()];
    },
    async setMetadata(update, opts) {
      const row = files.get(name);
      if (row.meta.metageneration !== opts.ifMetagenerationMatch)
        throw { code: 412 };
      row.meta = { ...update, metageneration: row.meta.metageneration + 1 };
    },
    async delete() {
      files.delete(name);
    },
    async getSignedUrl() {
      return ['https://storage.invalid/' + name];
    },
  });
  return {
    file,
    files,
    faults,
    async getFiles({ prefix }) {
      return [[...files.keys()].filter((k) => k.startsWith(prefix)).map(file)];
    },
  };
}

describe('video publishing', () => {
  let app: INestApplication;
  const bucket = storage();
  const media = (name: string) =>
    readFileSync(
      resolve(__dirname, '../../../landing/public/media/watch', name),
    );
  const video = media('expenses-v13.mp4'),
    flyer = media('expenses-v5.png');
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminVideosController, PublicVideosController],
      providers: [CampaignsService],
    })
      .overrideGuard(FirebaseAuthGuard)
      .useValue({
        canActivate: (ctx) =>
          !!ctx.switchToHttp().getRequest().headers.authorization,
      })
      .overrideGuard(AdminGuard)
      .useValue({
        canActivate: async (ctx) => {
          const req = ctx.switchToHttp().getRequest();
          if (req.headers.authorization === 'admin') return true;
          // Drain the local multipart upload before the test server returns 403.
          // Otherwise Windows can reset the socket while Supertest is still writing.
          for await (const _chunk of req) { /* discard without buffering */ }
          return false;
        },
      })
      .compile();
    Object.defineProperty(module.get(CampaignsService), 'bucket', {
      get: () => bucket,
    });
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    // Keep a single listener open across concurrent Supertest requests.
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const transfer = () =>
    api().post('/admin/videos/import-original').set('Authorization', 'admin');
  const replace = (version = '0', data = video, role = 'admin') =>
    api()
      .post('/admin/videos/expenses/edit')
      .set('Authorization', role)
      .field('version', version)
      .attach('video', data, 'new.mp4');
  it('replaces before import without network access, rejects stale edits and retains the static flyer', async () => {
    const fetch = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('unexpected network'));
    await replace('0', video, 'client').expect(403);
    await replace('0', Buffer.from('invalid')).expect(400);
    await replace('abc').expect(400);
    expect(bucket.files.size).toBe(0);
    await replace().expect(204);
    await transfer().expect(204);
    expect(fetch).not.toHaveBeenCalled();
    const row = (await list()).body[0];
    expect(row).toMatchObject({
      version: '1',
      needsImport: false,
      path: '/watch',
    });
    await api().get('/watch/expenses/flyer.png').expect(302);
    await replace('0').expect(409);
    await replace(row.version).expect(204);
    expect((await list()).body[0].version).toBe('2');
    expect(bucket.files.size).toBe(3);
    await api()
      .get('/watch/expenses/video.mp4')
      .expect(302)
      .expect('Location', /assets\/[a-f0-9-]{36}\/video.mp4/);
  });
  it('preserves imported PNG, title, views and other videos on replacement', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(video))
      .mockResolvedValueOnce(new Response(flyer));
    await transfer().expect(204);
    await publish().expect(201);
    await api()
      .post('/watch/expenses/plays')
      .send({ play: 'c'.repeat(32) })
      .expect(204);
    const before = (await list()).body;
    const next = Buffer.concat([
      video,
      Buffer.from([0, 0, 0, 8, 102, 114, 101, 101]),
    ]);
    await replace(before[0].version, next).expect(204);
    expect((await list()).body).toEqual([
      { ...before[0], version: '2', updatedAt: expect.any(String) },
      before[1],
    ]);
    expect(before[0].views).toBe(1);
    const url = (await api().get('/watch/expenses/video.mp4').expect(302))
      .headers.location;
    expect(
      bucket.files.get(new URL(url).pathname.slice(1)).data.equals(next),
    ).toBe(true);
    expect(
      (await api().get('/watch/expenses/flyer.png').expect(200)).body.equals(
        flyer,
      ),
    ).toBe(true);
    await api()
      .get('/watch/summer/video.mp4')
      .expect(302)
      .expect('Location', /assets\/[a-f0-9-]{36}\/video.mp4/);
  });
  it('serves the original title and versioned PNG directly on /watch', async () => {
    const initial = (await api().get('/watch/').expect(200)).text;
    expect(initial).toContain('data-campaign="expenses"');
    expect(initial).toContain('src="/watch/expenses/video.mp4"');
    expect(initial).toContain(
      'https://keepintax.co.il/watch/expenses/flyer.png',
    );
    for (const expected of [
      'tel:+972545401296',
      'https://wa.me/972552610838',
      'https://app.keepintax.co.il/register',
      '/media/watch/plays.js',
    ])
      expect(initial).toContain(expected);
    expect(initial).not.toMatch(
      /tinyurl|chatgpt\.site|http-equiv="refresh"|<iframe/i,
    );
    await api()
      .post('/admin/videos/expenses/edit')
      .set('Authorization', 'admin')
      .field('version', '0')
      .field('title', 'חדש')
      .attach('flyer', flyer, 'test.png')
      .expect(204);
    const html = (await api().get('/watch').expect(200)).text;
    expect(html).toContain('<h1>חדש</h1>');
    expect(html).toContain(
      'property="og:url" content="https://keepintax.co.il/watch"',
    );
    expect(html).toContain('flyer.png?v=');
    await api()
      .get('/watch/expenses/flyer.png')
      .expect('Content-Type', /png/)
      .expect(200);
    await api()
      .get('/watch/expenses/video.mp4')
      .expect('Location', /expenses-v13.mp4/);
  });
  it('edits each field independently, rejects stale or invalid edits and preserves the slug and plays', async () => {
    const row = (await publish().expect(201)).body;
    const edit = (v: string) =>
      api()
        .post('/admin/videos/summer/edit')
        .set('Authorization', 'admin')
        .field('version', v);
    const mp4 = async () =>
      (await api().get('/watch/summer/video.mp4').expect(302)).headers.location;
    const first = await mp4();
    await api()
      .post('/watch/summer/plays')
      .send({ play: 'f'.repeat(32) })
      .expect(204);
    await edit(row.version).field('title', '<hello>').expect(204);
    const second = (await list()).body[1];
    expect(second.updatedAt > row.updatedAt).toBe(true);
    expect(second).toMatchObject({
      path: row.path,
      views: 1,
      title: '<hello>',
    });
    await edit(row.version).field('title', 'old').expect(409);
    await edit(second.version)
      .field('title', 'bad')
      .attach('flyer', Buffer.from('wrong'), 'x.png')
      .expect(400);
    expect((await list()).body[1]).toEqual(second);
    await edit(second.version).attach('flyer', flyer, 'a.png').expect(204);
    expect(await mp4()).toBe(first);
    const html = (await api().get(row.path).expect(200)).text;
    expect(html).toContain('&lt;hello&gt;');
    expect(html).toContain('/watch/summer/flyer.jpg?v=');
    const third = (await list()).body[1];
    await edit(third.version).attach('video', video, 'a.mp4').expect(204);
    expect(await mp4()).not.toBe(first);
    expect((await api().get(row.path)).text).toEqual(html);
    expect((await list()).body[1]).toMatchObject({
      path: row.path,
      views: 1,
      title: '<hello>',
    });
  });
  it('keeps both new assets after a lost commit acknowledgement', async () => {
    const row = (await publish()).body;
    bucket.faults.lostAck = true;
    await api()
      .post('/admin/videos/summer/edit')
      .set('Authorization', 'admin')
      .field('version', row.version)
      .field('title', 'עדכון')
      .attach('video', video, 'new.mp4')
      .attach('flyer', flyer, 'new.png')
      .expect(204);
    expect((await list()).body[1].title).toBe('עדכון');
    const url = (await api().get('/watch/summer/video.mp4')).headers.location;
    expect(bucket.files.has(new URL(url).pathname.slice(1))).toBe(true);
    await api().get('/watch/summer/flyer.jpg').expect(200);
  });
  it('keeps the same URL, original bytes and counter across concurrent imports', async () => {
    const mock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(
        async (url) =>
          new Response(String(url).endsWith('.mp4') ? video : flyer),
      );
    await api().post('/admin/videos/import-original').expect(403);
    await api()
      .get('/watch/expenses/video.mp4')
      .expect(302)
      .expect('Location', /expenses-v13.mp4$/);
    await api()
      .get('/watch/expenses/flyer.png')
      .expect(302)
      .expect('Location', /expenses-v5.png$/);
    expect(mock).not.toHaveBeenCalled();
    expect((await list()).body[0].needsImport).toBe(true);
    const play = (id: string) =>
      api()
        .post('/watch/expenses/plays')
        .send({ play: id.repeat(32) })
        .expect(204);
    await play('1');
    await Promise.all([transfer().expect(204), transfer().expect(204)]);
    mock.mockClear();
    await transfer().expect(204);
    expect(mock).not.toHaveBeenCalled();
    await play('2');
    expect((await list()).body).toEqual([
      expect.objectContaining({ path: '/watch', views: 2, needsImport: false }),
    ]);
    expect(bucket.files.size).toBe(5);
    const img = await api()
      .get('/watch/expenses/flyer.png')
      .expect('Content-Type', /image\/png/)
      .expect(200);
    expect(img.body.equals(flyer)).toBe(true);
    const redirect = await api().get('/watch/expenses/video.mp4').expect(302);
    expect(
      bucket.files
        .get(new URL(redirect.headers.location).pathname.slice(1))
        .data.equals(video),
    ).toBe(true);
  });
  it('leaves the originals intact when the second source is wrong', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(video))
      .mockResolvedValueOnce(new Response('wrong'));
    await transfer().expect(503);
    expect(bucket.files.size).toBe(0);
    await api().get('/watch/expenses/flyer.png').expect(302);
  });
  beforeEach(() => bucket.files.clear());
  const api = () => request(app.getHttpServer());
  const publish = (slug = 'summer', mp4 = video, image = flyer) =>
    api()
      .post('/admin/videos')
      .set('Authorization', 'admin')
      .field('slug', slug)
      .field('title', '<קיץ> & "וידאו"')
      .attach('video', mp4, 'test.mp4')
      .attach('flyer', image, 'test.png');
  const list = () => api().get('/admin/videos').set('Authorization', 'admin');
  it('requires authentication and persisted admin role for reading and publishing', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminVideosController)).toEqual(
      [FirebaseAuthGuard, AdminGuard],
    );
    await api().get('/admin/videos').expect(403);
    await api()
      .post('/admin/videos')
      .set('Authorization', 'client')
      .expect(403);
  });
  it('publishes real media, renders safe metadata and returns only published assets', async () => {
    await publish().expect(201);
    const { text } = await api().get('/watch/summer').expect(200);
    expect(text).toContain('https://keepintax.co.il/watch/summer/flyer.jpg');
    expect(text).toContain('&lt;קיץ&gt; &amp; &quot;וידאו&quot;');
    expect(text).toContain('data-campaign="summer"');
    expect(text).toContain('tel:+972545401296');
    expect(text).toContain('https://wa.me/972552610838');
    expect(text).not.toContain('tinyurl');
    await api()
      .get('/watch/summer/flyer.jpg')
      .expect('Content-Type', /image\/jpeg/)
      .expect(200);
    await api()
      .get('/watch/summer/video.mp4')
      .expect(302)
      .expect('Location', /storage.invalid.*video.mp4/);
    expect((await list()).body[1].views).toBe(0);
    await api().get('/watch/nope/video.mp4').expect(404);
  });
  it('rejects unsafe slugs, reserved routes, missing and invalid files', async () => {
    for (const slug of ['expenses', 'a/b', '..', '-start', 'a'.repeat(65)])
      await publish(slug).expect(400);
    await publish('x', Buffer.from('not a movie')).expect(400);
    await publish('x', video, Buffer.from('not a flyer')).expect(400);
    await api().post('/admin/videos').set('Authorization', 'admin').expect(400);
    expect(bucket.files.size).toBe(0);
  });
  it('isolates competing uploads to the same slug', async () => {
    const results = await Promise.all([publish(), publish()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(bucket.files.size).toBe(3);
  });
  it('counts distinct playback events and not previews, retries or missing campaigns', async () => {
    await publish().expect(201);
    const start = (id: string, slug = 'summer') =>
      api()
        .post('/watch/' + slug + '/plays')
        .send({ play: id.padStart(32, '0') });
    await start('1', 'unknown').expect(404);
    await start('not-hex').expect(400);
    await Promise.all(['1', '1', '2', '3'].map((x) => start(x).expect(204)));
    await start('1', 'expenses').expect(204);
    expect((await list()).body.map((c) => [c.path, c.views])).toEqual([
      ['/watch', 1],
      ['/watch/summer', 3],
    ]);
  });
});
