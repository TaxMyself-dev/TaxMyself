import { Optional } from '@nestjs/common';
import { LycheeSupportService } from '../support/lychee-support.service';
import {
  Controller,
  Post,
  Req,
  HttpCode,
  UnauthorizedException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { lycheeSender } from './lychee-sender';
import { LycheeIntakeService } from './lychee-intake.service';
import { LycheeEventStore } from './lychee-event.store';
import { lycheeLog } from './lychee-log';
import { customButtonId } from './lychee-button';

export interface LycheeEvent {
  event: 'message.received';
  occurred_at?: string;
  event_id: string;
  channel_id: string;
  message_id: string;
  whatsapp_message_id: string;
  sender_phone?: string | null;
  contact_phone: string;
  message_type: string;
  has_media: boolean;
  text: string;
  button_id?: string | null;
  reply_to_whatsapp_message_id: string | null;
}

export function parseLycheeEvent(
  raw: Buffer,
  header: unknown,
  secret: string,
  channel: string,
): LycheeEvent {
  const expected =
    'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  if (
    typeof header !== 'string' ||
    !/^sha256=[a-f0-9]{64}$/.test(header) ||
    !timingSafeEqual(Buffer.from(header), Buffer.from(expected))
  )
    throw new UnauthorizedException();
  let e: LycheeEvent;
  try {
    e = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new BadRequestException();
  }
  if (
    !e ||
    e.event !== 'message.received' ||
    e.channel_id !== channel ||
    ![e.event_id, e.message_id, e.whatsapp_message_id].every(
      (x) => typeof x === 'string' && x.length > 0 && x.length <= 255,
    ) ||
    typeof e.has_media !== 'boolean' ||
    typeof e.message_type !== 'string' ||
    typeof e.text !== 'string' ||
    (e.button_id != null &&
      (typeof e.button_id !== 'string' || e.button_id.length > 200)) ||
    e.text.length > 8192 ||
    !(
      e.reply_to_whatsapp_message_id == null ||
      (typeof e.reply_to_whatsapp_message_id === 'string' &&
        e.reply_to_whatsapp_message_id.length <= 255)
    ) ||
    !lycheeSender(e)
  ) {
    throw new BadRequestException('Invalid Lychee event');
  }
  return e;
}

@Controller('webhooks/lychee')
export class LycheeWebhookController {
  constructor(
    private readonly intake: LycheeIntakeService,
    private readonly events: LycheeEventStore,
    @Optional() private readonly support?: LycheeSupportService,
  ) {}

  @Post('reply-owner')
  @HttpCode(200)
  async replyOwner(@Req() req: Request & { rawBody?: Buffer }) {
    const event = this.verifiedEvent(req);
    if (!event.reply_to_whatsapp_message_id && !customButtonId(event))
      throw new BadRequestException('Quoted reply required');
    if (event.channel_id === process.env.LYCHEE_SUPPORT_CHANNEL_ID)
      throw new BadRequestException(
        'Support does not use document reply ownership',
      );
    const ownsReply = await this.events.ownsReply(event);
    lycheeLog(
      event.event_id,
      'reply.owner',
      'completed',
      ownsReply ? 'מזהה השאלה שייך לסביבה זו' : 'לא נמצא מיפוי שאלה בסביבה זו',
    );
    return { ownsReply };
  }

  private verifiedEvent(req: Request & { rawBody?: Buffer }): LycheeEvent {
    let requestedChannel: unknown;
    try {
      requestedChannel = JSON.parse(
        req.rawBody?.toString('utf8') || '{}',
      ).channel_id;
    } catch {
      /* Signature/format checks below remain authoritative. */
    }
    const supportChannel = process.env.LYCHEE_SUPPORT_CHANNEL_ID;
    if (supportChannel && supportChannel === process.env.LYCHEE_CHANNEL_ID)
      throw new ServiceUnavailableException(
        'Distinct WhatsApp channels required',
      );
    const isSupport = !!supportChannel && requestedChannel === supportChannel;
    const secret = isSupport
      ? process.env.LYCHEE_SUPPORT_WEBHOOK_SECRET ||
        process.env.LYCHEE_WEBHOOK_SECRET
      : process.env.LYCHEE_WEBHOOK_SECRET;
    const channel = isSupport ? supportChannel : process.env.LYCHEE_CHANNEL_ID;
    if (!secret || !channel) {
      lycheeLog(
        undefined,
        'webhook.config',
        'blocked',
        !secret ? 'חסר סוד חתימה במקלט' : 'חסר מזהה ערוץ במקלט',
      );
      throw new ServiceUnavailableException();
    }
    if (!Buffer.isBuffer(req.rawBody))
      throw new BadRequestException('Raw body unavailable');
    try {
      return parseLycheeEvent(
        req.rawBody,
        req.headers['x-lychee-signature'],
        secret,
        channel,
      );
    } catch (error) {
      lycheeLog(
        undefined,
        'webhook.verify',
        'blocked',
        (error as any)?.getStatus?.() === 401
          ? 'אימות החתימה נכשל; הבקשה לא נשמרה'
          : 'החתימה עברה אך מבנה האירוע, הערוץ או זהות השולח אינם תקינים',
      );
      throw error;
    }
  }
  @Post()
  @HttpCode(200)
  async receive(@Req() req: Request & { rawBody?: Buffer }) {
    const event = this.verifiedEvent(req);
    lycheeLog(
      event.event_id,
      'webhook.receive',
      'completed',
      'התקבלה הודעה חתומה, הערוץ והשולח אושרו; מתחילה שמירה בתור',
    );
    if (event.channel_id === process.env.LYCHEE_SUPPORT_CHANNEL_ID) {
      if (!this.support)
        throw new ServiceUnavailableException(
          'Support integration unavailable',
        );
      await this.support.accept(event);
    } else await this.intake.accept(event);
    return { received: true };
  }
}
