import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AdminGuard } from '../guards/admin.guard';

@Controller('admin/webinars')
@UseGuards(FirebaseAuthGuard, AdminGuard)
export class WebinarController {
  @Get('2026')
  @Header('Cache-Control', 'private, no-store')
  async yearEnd() {
    const html = await readFile(join(__dirname, '../assets/webinars/2026.html'), 'utf8');
    return { html };
  }
}
