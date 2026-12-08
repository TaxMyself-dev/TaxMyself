import { AiCostsFxService } from './ai-costs-fx.service';
import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { AdminGuard } from '../guards/admin.guard';
import { AiCostsService } from './ai-costs.service';
import { SonioxCostsService } from './soniox-costs.service';
@Controller('admin/ai-costs')
@UseGuards(FirebaseAuthGuard, AdminGuard)
export class AiCostsController {
  constructor(
    private readonly costs: AiCostsService,
    private readonly soniox: SonioxCostsService,
    private readonly rates: AiCostsFxService,
  ) {}
  @Get('users') users() {
    return this.costs.listUsers();
  }
  @Get() report(@Query() query: Record<string, string>) {
    return this.costs.report(query);
  }
  @Post('bills') bill(@Body() input: unknown) {
    return this.costs.bill(input);
  }
  @Post('fx-sync') fxSync(@Body() input: Record<string, string>) {
    return this.rates.sync(input);
  }
  @Post('reprice') reprice(@Body() input: Record<string, string>) {
    return this.costs.reprice(input);
  }
  @Post('prices') prices(@Body() input: unknown) {
    return this.costs.prices(input);
  }
  @Post('fx') fx(@Body() input: unknown) {
    return this.costs.fx(input);
  }
  @Post('soniox-sync') sync(@Body() input: any) {
    return this.soniox.sync(input);
  }
}
