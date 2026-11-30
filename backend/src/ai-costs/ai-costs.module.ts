import { AiCostsFxService } from './ai-costs-fx.service';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Delegation } from '../delegation/delegation.entity';
import { User } from '../users/user.entity';
import { UsersModule } from '../users/users.module';
import { AiCostsService } from './ai-costs.service';
import { SonioxCostsService } from './soniox-costs.service';
import { AiCostsController } from './ai-costs.controller';
@Global()
@Module({
  imports: [UsersModule, TypeOrmModule.forFeature([Delegation, User])],
  providers: [AiCostsFxService, AiCostsService, SonioxCostsService],
  controllers: [AiCostsController],
  exports: [AiCostsService],
})
export class AiCostsModule {}
