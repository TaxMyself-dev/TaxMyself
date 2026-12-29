import { BadRequestException } from '@nestjs/common';

const reasons = ['supplier','amount','date','installment','duplicate','other'] as const;
export interface MatchFeedback {
  reason?: typeof reasons[number];
  note?: string;
}

export function requireFeedback(body: MatchFeedback, action: 'unlink' | 'dismiss') {
  if (!reasons.includes(body.reason))
    throw new BadRequestException(action === 'unlink' ? 'יש לבחור סיבה לניתוק השיוך' : 'יש לבחור סיבה לדחיית ההמלצה');
  if (body.note != null && (typeof body.note !== 'string' || body.note.length > 500))
    throw new BadRequestException('ניתן להזין עד 500 תווים');
}
