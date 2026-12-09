import { Test } from '@nestjs/testing';
import { SupportModule } from './support.module';
import { SupportCaseStore } from './support-case.store';
import { SupportOtpService } from './support-otp.service';
import { SupportConversationAdapter } from './support-conversation.adapter';
import { MailService } from '../mail/mail.service';
describe('support module optional verification configuration', () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });
  async function moduleForTest() {
    return Test.createTestingModule({ imports: [SupportModule] })
      .overrideProvider(SupportCaseStore)
      .useValue({})
      .overrideProvider(MailService)
      .useValue({ sendSensitiveMail: jest.fn() })
      .compile();
  }
  it('does not fail application startup when optional OTP configuration is absent', async () => {
    delete process.env.SUPPORT_OTP_PEPPER;
    const module = await moduleForTest();
    expect(module.get(SupportOtpService)).toBeNull();
    expect(module.get(SupportConversationAdapter)).toBeDefined();
    await module.close();
  });
  it('does not send email by default when a local OTP secret is configured', async () => {
    process.env.SUPPORT_OTP_PEPPER = 'local-test-secret-'.repeat(3);
    delete process.env.SUPPORT_EMAIL_ENABLED;
    const module = await moduleForTest();
    await expect(
      module
        .get(SupportOtpService)
        .issue(
          { channelId: 'support', contactId: 'contact' },
          'case',
          'account',
        ),
    ).resolves.toEqual({ accepted: true });
    expect(module.get(MailService).sendSensitiveMail).not.toHaveBeenCalled();
    await module.close();
  });
});
