import { Injectable } from '@nestjs/common';
import { PdfInspectionService } from '../protected-pdf/pdf-inspection.service';
import { positive } from '../ai-quota/ai-config';
import type { OpenAiAdmissionEstimate } from '../ai-quota/openai-fetch';

/** Scoped bytes already present in an authenticated chat, never arbitrary URL downloads. */
@Injectable()
export class AgentMediaEstimate {
  constructor(private readonly pdf: PdfInspectionService) {}
  async estimate(body: Record<string, any>): Promise<OpenAiAdmissionEstimate> {
    let mediaTokens = 0,
      images = 0;
    const inspect = async (value: any): Promise<any> => {
      if (!value || typeof value !== 'object') return value;
      if (value.type === 'input_image' || value.type === 'image_url') {
        images++;
        mediaTokens += positive('AGENT_QUOTA_IMAGE_TOKENS');
        return { type: value.type };
      }
      if (value.type === 'input_file' || value.type === 'file') {
        const data = value.file_data ?? value.file?.file_data;
        if (
          typeof data !== 'string' ||
          !data.startsWith('data:application/pdf;base64,')
        )
          throw new Error('AI_QUOTA_INLINE_PDF_REQUIRED');
        const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
        const result = await this.pdf.inspect(bytes);
        if (result.kind !== 'readable')
          throw new Error('AI_QUOTA_PDF_INSPECTION_FAILED');
        images += result.pages;
        mediaTokens += result.pages * positive('AGENT_QUOTA_PDF_PAGE_TOKENS');
        return { type: value.type };
      }
      if (Array.isArray(value)) return Promise.all(value.map(inspect));
      return Object.fromEntries(
        await Promise.all(
          Object.entries(value).map(async ([key, item]) => [
            key,
            await inspect(item),
          ]),
        ),
      );
    };
    const text = await inspect(body);
    return {
      inputTokens: Math.max(
        1,
        Buffer.byteLength(JSON.stringify(text), 'utf8') + mediaTokens,
      ),
      images,
    };
  }
}
