import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

// Published versions are immutable; revise this value and the document together.
export const OPEN_BANKING_TERMS_VERSION = 'open-banking-2026-12-25-v1';

@Injectable()
export class OpenBankingTermsService {
  private readonly logger = new Logger(OpenBankingTermsService.name);
  constructor(private readonly dataSource: DataSource) {}

  async record(ownerId: string, acceptance: unknown, spouse: boolean): Promise<void> {
    const choice = acceptance as { accepted?: unknown; version?: unknown } | null;
    if (!choice || typeof choice !== 'object' || Array.isArray(choice) ||
        choice.accepted !== true || choice.version !== OPEN_BANKING_TERMS_VERSION) {
      throw new BadRequestException({
        code: 'BANKING_TERMS_ACCEPTANCE_REQUIRED',
        message: 'יש לעיין בתנאי השימוש ולאשר את הגרסה הנוכחית לפני החיבור.',
      });
    }
    try {
      // Dedicated additive SQL, prepared separately; never creates a table at
      // runtime. UTC time comes from the server, not a browser-supplied value.
      await this.dataSource.query(
        'INSERT INTO open_banking_terms_acceptance (owner_uid, document_version, connection_role, accepted_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))',
        [ownerId, OPEN_BANKING_TERMS_VERSION, spouse ? 'spouse' : 'primary'],
      );
    } catch {
      this.logger.warn('Open banking terms acceptance could not be persisted');
      throw new ServiceUnavailableException({
        code: 'BANKING_TERMS_RECORD_UNAVAILABLE',
        message: 'לא ניתן לשמור את אישור תנאי השימוש כעת. החיבור לא התחיל; יש לנסות שוב מאוחר יותר.',
      });
    }
  }
}
