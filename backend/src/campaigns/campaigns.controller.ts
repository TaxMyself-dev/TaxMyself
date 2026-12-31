import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Redirect,
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { AdminGuard } from '../guards/admin.guard';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import {
  CampaignsService,
  MAX_VIDEO,
  ORIGINAL,
  Upload,
} from './campaigns.service';

@Controller('admin/videos')
@UseGuards(FirebaseAuthGuard, AdminGuard)
export class AdminVideosController {
  constructor(private readonly videos: CampaignsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.videos.list();
  }

  @Post(':slug/edit')
  @HttpCode(204)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'video', maxCount: 1 },
        { name: 'flyer', maxCount: 1 },
      ],
      { limits: { files: 2, fields: 2, fieldSize: 512, fileSize: MAX_VIDEO } },
    ),
  )
  edit(
    @Param('slug') slug: string,
    @Body('version') version: string,
    @Body('title') title: string,
    @UploadedFiles() files: Upload,
  ) {
    return this.videos.edit(slug, version, title, files);
  }

  @Post('import-original')
  @HttpCode(204)
  importOriginal() {
    return this.videos.importOriginal();
  }

  @Post()
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'video', maxCount: 1 },
        { name: 'flyer', maxCount: 1 },
      ],
      { limits: { files: 2, fields: 2, fieldSize: 512, fileSize: MAX_VIDEO } },
    ),
  )
  async publish(
    @Body('slug') slug: string,
    @Body('title') title: string,
    @UploadedFiles() files: Upload,
  ) {
    await this.videos.publish(slug, title, files);
    return this.videos.details(slug);
  }
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Controller('watch')
export class PublicVideosController {
  constructor(private readonly videos: CampaignsService) {}

  @Get(['', ':slug'])
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async page(@Param('slug') slug: string) {
    if (slug === ORIGINAL) throw new NotFoundException();
    slug = slug || ORIGINAL;
    const campaign = await this.videos.find(slug);
    const title = escapeHtml(campaign.title);
    const media = '/watch/' + slug;
    const path = slug === ORIGINAL ? '/watch' : media;
    const image =
      'https://keepintax.co.il' +
      media +
      (slug === ORIGINAL ? '/flyer.png' : '/flyer.jpg') +
      (campaign.flyerId ? '?v=' + campaign.flyerId : '');
    const url = 'https://keepintax.co.il' + path;
    return `<!doctype html><html lang="he" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | KeepInTax</title>
<link rel="canonical" href="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="לצפייה בסרטון של KeepInTax">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="${
      slug === ORIGINAL ? 'image/png' : 'image/jpeg'
    }">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${image}">
<link rel="stylesheet" href="/media/watch/player.css">
<script defer src="/media/watch/plays.js"></script></head>
<body><main class="watch-player">
<video controls playsinline preload="metadata" data-campaign="${slug}" aria-label="${title}" src="${media}/video.mp4"></video>
<section><a href="/"><img src="/logo.svg" width="154" height="29" alt="KeepInTax"></a>
<h1>${title}</h1>
<a class="register" href="https://app.keepintax.co.il/register">להרשמה ל־KeepInTax</a>
<nav aria-label="צרו קשר"><a href="tel:+972545401296"><bdi dir="ltr">054-540-1296</bdi></a>
<a href="https://wa.me/972552610838">וואטסאפ</a></nav>
</section></main></body></html>`;
  }

  @Get('expenses/flyer.png')
  @Header('Cache-Control', 'no-store')
  async originalFlyer(@Res() res: import('express').Response) {
    const data = await this.videos.flyer(ORIGINAL);
    if (!data) {
      res.redirect('https://keepintax.co.il/media/watch/expenses-v5.png');
      return;
    }
    res.type('image/png').send(data);
  }

  @Get(':slug/flyer.jpg')
  @Header('Cache-Control', 'no-store')
  async flyer(@Param('slug') slug: string) {
    if (slug === ORIGINAL) throw new NotFoundException();
    return new StreamableFile(await this.videos.flyer(slug), {
      type: 'image/jpeg',
    });
  }

  @Get(':slug/video.mp4')
  @Header('Cache-Control', 'no-store')
  @Redirect()
  async video(@Param('slug') slug: string) {
    return { url: await this.videos.videoUrl(slug) };
  }

  @Post(':slug/plays')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  count(@Param('slug') slug: string, @Body('play') play: string) {
    return this.videos.count(slug, play);
  }
}
