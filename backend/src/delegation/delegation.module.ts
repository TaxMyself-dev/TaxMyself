import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm'
import { DelegationService } from './delegation.service';
import { DelegationController } from './delegation.controller';
import { ReferralController } from './referral.controller';
import { Delegation } from './delegation.entity';
import { User } from 'src/users/user.entity';
import { MailService } from 'src/mail/mail.service';
import { UsersModule } from 'src/users/users.module';
import { SharedService } from 'src/shared/shared.service';
import { Child } from 'src/users/child.entity';
import { Expense } from 'src/expenses/expenses.entity';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { SettingDocuments } from 'src/documents/settingDocuments.entity';
import { Business } from 'src/business/business.entity';


@Module({
  imports: [
    TypeOrmModule.forFeature([Delegation, User, Business, Expense, Child, SettingDocuments]),
    UsersModule
  ],
  controllers: [DelegationController, ReferralController],
  providers: [
    DelegationService,
    SharedService,
    MailService,
    //FirebaseAuthGuard
  ],
  //exports: [FirebaseAuthGuard],
})
export class DelegationModule {}
