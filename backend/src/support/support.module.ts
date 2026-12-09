import { SupportConversationAdapter } from './support-conversation.adapter';
import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MailModule } from '../mail/mail.module';
import { MailService } from '../mail/mail.service';
import { SupportCaseStore } from './support-case.store';
import { SupportOtpService } from './support-otp.service';

/** Shared Lychee ingress may import this module after explicit workflow routing.
 * No controller, scheduler, duplicate webhook/client or automatic outbound worker.
 */
@Module({
  imports: [MailModule],
  providers: [
    {
      provide: SupportConversationAdapter,
      inject: [SupportCaseStore],
      useFactory: (store: SupportCaseStore) =>
        new SupportConversationAdapter(store),
    },
    {
      provide: SupportCaseStore,
      inject: [DataSource],
      useFactory: (db: DataSource) => new SupportCaseStore(db),
    },
    {
      provide: SupportOtpService,
      inject: [SupportCaseStore, MailService],
      useFactory: (store: SupportCaseStore, mail: MailService) =>
        process.env.SUPPORT_OTP_PEPPER
          ? new SupportOtpService(
              store,
              {
                sendMail: (to, subject, text) =>
                  mail.sendSensitiveMail(to, subject, text),
              },
              process.env.SUPPORT_OTP_PEPPER,
              process.env.SUPPORT_EMAIL_ENABLED === 'true',
            )
          : null,
    },
  ],
  exports: [SupportCaseStore, SupportOtpService, SupportConversationAdapter],
})
export class SupportModule {}
