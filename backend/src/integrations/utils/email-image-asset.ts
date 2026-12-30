import sharp = require('sharp');
import { matchesAccountingDocumentKeyword } from './accounting-document-keywords.util';

// Office-style names also occur on real photos. Byte size only bounds work.
const GENERATED_NAME = /^(?:image|inline|oleobject)[-_ ]?\d+\.(?:png|jpe?g)$/i;

// Sparse ink on a transparent receipt can have the same alpha ratio as a logo.
// Preserve images with several separate lines of visible content.
function isSparseGraphic(rgba: Buffer, width: number, height: number, minimumPercent: number): boolean {
  let clear = 0;
  let bands = 0;
  let previousRowHasInk = false;
  for (let y = 0; y < height; y++) {
    let ink = false;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] < 32) clear++;
      else if (Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) < 220) ink = true;
    }
    if (ink && !previousRowHasInk) bands++;
    previousRowHasInk = ink;
  }
  return bands < 4 && clear * 100 >= width * height * minimumPercent;
}

export async function emailImageAssetReason(
  bytes: Buffer,
  filename: string,
  mimeType: string,
  accountingContext = false,
): Promise<'IMAGE_ICON' | 'IMAGE_DIVIDER' | null> {
  if (bytes.length > 64 * 1024) return null;
  const png = mimeType === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const jpeg = mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8;
  const generated = GENERATED_NAME.test(filename);
  if (!png && !jpeg) return null;
  if (!generated && (!png || !filename || matchesAccountingDocumentKeyword(filename.replace(/\d+/g, ' ')))) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 144 * 144, failOn: 'warning' });
    const { width, height, pages, orientation } = await image.metadata();
    if (!width || !height || (pages ?? 1) !== 1 || (orientation ?? 1) !== 1) return null;
    const divider = generated && height <= 3 && width <= 1024;
    const side = Math.max(width, height);
    const square = Math.min(width, height) >= side * 0.8;
    const tiny = side <= 32;
    const strip = generated && !accountingContext && height <= 24 && width <= 144 && width >= 4 * height;
    if (!generated && !(tiny && square)) return null;
    if (!divider && !strip && !tiny && !(square && side <= 144)) return null;
    // Decode the bounded candidate too. A readable header alone can be truncated.
    const rgba = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer();
    if (divider) return 'IMAGE_DIVIDER';
    if (generated && (tiny || strip)) return 'IMAGE_ICON';
    if (isSparseGraphic(rgba, width, height, generated ? 65 : 70)) return 'IMAGE_ICON';
    if (!generated || rgba[3] !== 255) return null;
    // Even a single different pixel can be content on an otherwise blank page.
    const white = rgba[0] === 255 && rgba[1] === 255 && rgba[2] === 255;
    if (accountingContext && !white) return null;
    return rgba.subarray(4).equals(rgba.subarray(0, -4)) ? 'IMAGE_ICON' : null;
  } catch {
    return null;
  }
}
