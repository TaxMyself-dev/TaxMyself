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

  @Post('replace-original')
  @HttpCode(204)
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'video', maxCount: 1 }], {
      limits: { files: 1, fields: 1, fieldSize: 32, fileSize: MAX_VIDEO },
    }),
  )
  replaceOriginal(
    @Body('version') version: string,
    @UploadedFiles() files: Upload,
  ) {
    return this.videos.replaceOriginal(version, files);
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
    const campaign = await this.videos.publish(slug, title, files);
    return {
      slug: campaign.slug,
      title: campaign.title,
      path: '/watch/' + campaign.slug,
      views: 0,
    };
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

  @Get(':slug')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=60')
  async page(@Param('slug') slug: string) {
    if (slug === ORIGINAL) throw new NotFoundException();
    const campaign = await this.videos.find(slug);
    const title = escapeHtml(campaign.title);
    const path = '/watch/' + slug;
    const url = 'https://keepintax.co.il' + path;
    return `<!doctype html><html lang="he" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | KeepInTax</title>
<link rel="canonical" href="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="לצפייה בסרטון של KeepInTax">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${url}/flyer.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${url}/flyer.jpg">
<link rel="stylesheet" href="/media/watch/player.css">
<script defer src="/media/watch/plays.js"></script></head>
<body><main class="watch-player">
<video controls playsinline preload="metadata" data-campaign="${slug}" aria-label="${title}" src="${path}/video.mp4"></video>
<section><a href="/"><img src="/logo.svg" width="154" height="29" alt="KeepInTax"></a>
<h1>${title}</h1>
<a class="register" href="https://app.keepintax.co.il/register">להרשמה ל־KeepInTax</a>
<nav aria-label="צרו קשר"><a href="tel:+972545401296"><bdi dir="ltr">054-540-1296</bdi></a>
<a href="https://wa.me/972552610838">וואטסאפ</a></nav>
</section></main></body></html>`;
  }

  @Get('expenses/flyer.png')
  @Header('Cache-Control', 'public, max-age=60')
  async originalFlyer(@Res() res: import('express').Response) {
    const data = await this.videos.flyer(ORIGINAL);
    if (!data) {
      res.redirect('https://keepintax.co.il/media/watch/expenses-v5.png');
      return;
    }
    res.type('image/png').send(data);
  }

  @Get(':slug/flyer.jpg')
  @Header('Cache-Control', 'public, max-age=86400')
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
