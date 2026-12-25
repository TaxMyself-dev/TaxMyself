import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { OpenBankingTermsService, OPEN_BANKING_TERMS_VERSION } from './open-banking-terms.service';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('OpenBankingTermsService', () => {
  it('matches the frontend acceptance version and the shipped immutable terms document', () => {
    const frontend = resolve(__dirname, '../../../frontend/src');
    expect(readFileSync(resolve(frontend, 'app/services/open-banking-terms.ts'), 'utf8')).toContain("'" + OPEN_BANKING_TERMS_VERSION + "'");
    const document = readFileSync(resolve(frontend, 'assets/legal/open-banking-terms-v1.html'), 'utf8');
    expect(document).toContain(OPEN_BANKING_TERMS_VERSION);
    expect(document).not.toContain('טיוטה לבדיקה');
  });
  const accepted = { accepted: true, version: OPEN_BANKING_TERMS_VERSION };
  let query: jest.Mock, service: OpenBankingTermsService;
  beforeEach(() => { query = jest.fn().mockResolvedValue({ affectedRows: 1 }); service = new OpenBankingTermsService({ query } as any); });
  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, null, false, [], {}, { accepted: 'true', version: OPEN_BANKING_TERMS_VERSION },
    { accepted: false, version: OPEN_BANKING_TERMS_VERSION }, { accepted: true, version: 'obsolete' }])(
    'rejects absent, false or stale acceptance without a database write: %p', async choice => {
      await expect(service.record('owner', choice, false)).rejects.toBeInstanceOf(BadRequestException);
      expect(query).not.toHaveBeenCalled();
    });
  it.each([false, true])('persists only server-selected evidence, spouse=%p', async spouse => {
    await service.record('actual-owner', { ...accepted, owner_uid: 'another', accepted_at: 'forged', bank: 'unneeded' }, spouse);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UTC_TIMESTAMP(3)'),
      ['actual-owner', OPEN_BANKING_TERMS_VERSION, spouse ? 'spouse' : 'primary']);
    expect(query.mock.calls[0][0]).toMatch(/^INSERT INTO terms_acceptance /);
    expect(query.mock.calls[0][0]).not.toMatch(/CREATE|UPDATE|DELETE/);
  });
  it('fails closed without returning or logging a raw database error', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    query.mockRejectedValue(new Error('private database details'));
    await expect(service.record('owner', accepted, false)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(warn).toHaveBeenCalledWith('Open banking terms acceptance could not be persisted');
  });
});
