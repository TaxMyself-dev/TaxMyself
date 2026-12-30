import sharp = require('sharp');

// Office-style MIME names are also used by real photos. Only combine them with
// verified icon/divider geometry. Size is a work bound, never a rejection rule.
const GENERATED_NAME = /^(?:image|inline|oleobject)[-_ ]?\d+\.(?:png|jpe?g)$/i;

export async function emailImageAssetReason(
  bytes: Buffer,
  filename: string,
  mimeType: string,
  accountingContext = false,
): Promise<'IMAGE_ICON' | 'IMAGE_DIVIDER' | null> {
  if (!GENERATED_NAME.test(filename) || bytes.length > 64 * 1024) return null;
  const png = mimeType === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const jpeg = mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpeg) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 144 * 144, failOn: 'warning' });
    const { width, height, pages, orientation } = await image.metadata();
    if (!width || !height || (pages ?? 1) !== 1 || (orientation ?? 1) !== 1) return null;
    const divider = height <= 3 && width <= 1024;
    const square = Math.min(width, height) >= Math.max(width, height) * 0.8;
    const icon = (width <= 32 && height <= 32) ||
      (!accountingContext && ((square && width <= 144 && height <= 144) ||
        (height <= 24 && width <= 144 && width >= 4 * height)));
    if (!divider && !icon) return null;
    // Decode the bounded candidate too. A readable header alone can be truncated.
    await image.raw().toBuffer();
    return divider ? 'IMAGE_DIVIDER' : 'IMAGE_ICON';
  } catch {
    return null;
  }
}
