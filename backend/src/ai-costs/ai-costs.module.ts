import { AiCostsFxService } from './ai-costs-fx.service';
import { Global, Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AiCostsService } from './ai-costs.service';
import { SonioxCostsService } from './soniox-costs.service';
import { AiCostsController } from './ai-costs.controller';
@Global()
@Module({
  imports: [UsersModule],
  providers: [AiCostsFxService, AiCostsService, SonioxCostsService],
  controllers: [AiCostsController],
  exports: [AiCostsService],
})
export class AiCostsModule {}
