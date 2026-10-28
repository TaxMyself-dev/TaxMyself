import { MailService } from './mail.service';
describe('sensitive transactional mail', () => {
  it('does not log the code, recipient or provider payload on success or failure', async () => {
    const mail = Object.create(MailService.prototype) as MailService;
    const sendTransacEmail = jest.fn().mockResolvedValue({ messageId: 'test' });
    (mail as any).client = { sendTransacEmail };
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      await mail.sendSensitiveMail(
        'registered@example.invalid',
        'OTP',
        'code 123456',
      );
      expect(sendTransacEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          textContent: 'code 123456',
          to: [{ email: 'registered@example.invalid' }],
        }),
      );
      sendTransacEmail.mockRejectedValueOnce(
        new Error('provider payload containing code 123456'),
      );
      await expect(
        mail.sendSensitiveMail(
          'registered@example.invalid',
          'OTP',
          'code 123456',
        ),
      ).rejects.toThrow();
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});
