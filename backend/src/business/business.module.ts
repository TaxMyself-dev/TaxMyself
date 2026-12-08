import { IdentityImagesModule } from '../identity-images/identity-images.module';
import { BusinessLogoController } from '../identity-images/business-logo.controller';
import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm'
import { BusinessController } from './business.controller';
import { SharedService } from 'src/shared/shared.service';
import { Business } from './business.entity';
import { BusinessService } from './business.service';
import { BusinessResolverService } from './business-resolver.service';
import { Expense } from 'src/expenses/expenses.entity';
import { SettingDocuments } from 'src/documents/settingDocuments.entity';
import { Documents } from 'src/documents/documents.entity';
import { Delegation } from 'src/delegation/delegation.entity';
import { User } from 'src/users/user.entity';
import { UsersModule } from 'src/users/users.module';

@Module({
  imports: [
    IdentityImagesModule,
    TypeOrmModule.forFeature([Business, Expense, SettingDocuments, Documents, Delegation, User]),
    forwardRef(() => UsersModule),
  ],
  controllers: [BusinessController, BusinessLogoController],
  providers: [
    BusinessService,
    BusinessResolverService,
    SharedService,
  ],
  exports: [BusinessService, BusinessResolverService],
})
export class BusinessModule {}
