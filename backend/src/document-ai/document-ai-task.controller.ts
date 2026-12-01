import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { DocumentAiTasks } from './document-ai-tasks.service';
import { DocumentAiWorker } from './document-ai.worker';
@Controller('internal/document-ai')
export class DocumentAiTaskController {
  constructor(
    readonly tasks: DocumentAiTasks,
    readonly worker: DocumentAiWorker,
  ) {}
  @Post('task')
  @HttpCode(200)
  async task(
    @Body() body: any,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!(await this.tasks.verifyAuthorization(req.headers.authorization)))
      throw new UnauthorizedException();
    if (body?.kind === 'dispatch' && Object.keys(body).join(',') === 'kind')
      return this.execute(req, res, (signal) => this.worker.wake(signal));
    if (
      !body ||
      Object.keys(body).sort().join(',') !== 'generation,id' ||
      typeof body.id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(body.id) ||
      typeof body.generation !== 'string' ||
      !/^(READY|RESULT_SAVED):\d+:\d+(?::[a-f0-9-]{36})?$/.test(body.generation)
    )
      throw new BadRequestException('Invalid document task');
    return this.execute(req, res, (signal) =>
      this.worker.task(body.id, body.generation, signal),
    );
  }
  @Post('repair')
  @HttpCode(200)
  async repair(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (
      !(await this.tasks.verifyAuthorization(req.headers.authorization, true))
    )
      throw new UnauthorizedException();
    return this.execute(req, res, (signal) => this.worker.repair(signal));
  }
  private async execute(
    req: Request,
    res: Response,
    work: (signal: AbortSignal) => Promise<unknown>,
  ) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    req.once('aborted', cancel);
    res.once('close', cancel);
    if (req.aborted || res.destroyed) cancel();
    const timer = setTimeout(cancel, 120000);
    try {
      return await work(abort.signal);
    } finally {
      clearTimeout(timer);
      req.removeListener('aborted', cancel);
      res.removeListener('close', cancel);
    }
  }
}
