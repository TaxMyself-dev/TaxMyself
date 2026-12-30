import sharp = require('sharp');
import { emailImageAssetReason } from './email-image-asset';

function image(width: number, height: number, jpeg = false) {
  const file = sharp({ create: { width, height, channels: 3, background: '#d5d5d5' } });
  return (jpeg ? file.jpeg() : file.png()).toBuffer();
}

describe('downloaded mail graphics', () => {
  it.each([
    [20, 20, true, 'IMAGE_ICON'],
    [250, 1, true, 'IMAGE_DIVIDER'],
    [140, 123, false, 'IMAGE_ICON'],
    [102, 22, false, 'IMAGE_ICON'],
    [124, 124, false, 'IMAGE_ICON'],
    [140, 123, true, null],
    [175, 168, false, null],
    [404, 138, false, null],
    [100, 144, false, null],
    [600, 1000, false, null],
  ] as const)('checks %ix%i and accounting context %s', async (w, h, signal, reason) => {
    expect(await emailImageAssetReason(await image(w,h), 'image001.png', 'image/png', signal)).toBe(reason);
  });

  it('checks actual JPEG dimensions and protects receipt filenames', async () => {
    const bytes = await image(124, 124, true);
    expect(await emailImageAssetReason(bytes, 'IMAGE21.JPG', 'image/jpeg')).toBe('IMAGE_ICON');
    for (const name of ['receipt.jpg', 'קבלה.jpg', 'IMG_0021.jpg', 'image21-invoice.jpg']) {
      expect(await emailImageAssetReason(bytes, name, 'image/jpeg')).toBeNull();
    }
  });

  it('does not infer irrelevance from damaged, mismatched or unsupported data', async () => {
    const png = await image(64, 64);
    for (const bytes of [Buffer.from('broken'), png.subarray(0, 55), await image(64,64,true)]) {
      expect(await emailImageAssetReason(bytes, 'image11.png', 'image/png')).toBeNull();
    }
  });
});

describe('small images with document-like names or content', () => {
  async function pixels(width: number, height: number, pixel: (x: number, y: number) => number[]) {
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) data.set(pixel(x, y), 4 * (y * width + x));
    }
    return sharp(data, { raw: { width, height, channels: 4 } });
  }

  it.each([124, 144])('keeps opaque receipt thumbnails (%i px) even without mail keywords', async side => {
    const receipt = await pixels(side, side, (x, y) => {
      const shade = x > 26 && x < 96 && y % 10 < 4 && x % 5 < 3 ? 34 : 255;
      return [shade, shade, shade, 255];
    });
    const png = await receipt.png().toBuffer();
    const jpeg = await receipt.jpeg().toBuffer();
    expect(await emailImageAssetReason(png, 'image01.png', 'image/png')).toBeNull();
    expect(await emailImageAssetReason(jpeg, 'image01.jpg', 'image/jpeg')).toBeNull();
  });

  it('keeps transparent rows of text and faint grayscale scans', async () => {
    for (const side of [124, 175]) {
      const receipt = await pixels(side, side, (x, y) => {
        const ink = x > 12 && x < 96 && y % 11 < 3 && x % 5 < 3;
        if (side === 124) return [20, 20, 20, ink ? 255 : 0];
        return ink ? [224, 224, 224, 255] : [234, 234, 234, 255];
      });
      expect(await emailImageAssetReason(await receipt.png().toBuffer(), 'image01.png', 'image/png')).toBeNull();
    }
  });

  it.each([
    [140, 123, 'image001.png', 65, 31, 'IMAGE_ICON'],
    [140, 123, 'image001.png', 64, 31, null],
    [124, 124, 'image002.png', 80, 32, null],
    [124, 124, 'image002.png', 80, 0, 'IMAGE_ICON'],
    [25, 25, 'social.png', 70, 0, 'IMAGE_ICON'],
    [25, 25, 'social.png', 69, 0, null],
    [25, 25, 'invoice123.png', 90, 0, null],
    [25, 25, 'קבלה.png', 90, 0, null],
    [124, 124, 'photo.png', 90, 0, null],
  ] as const)('checks %ix%i %s at %i%% sparse pixels with alpha %i', async (w,h,name,pct,alpha,expected) => {
    const graphic = await pixels(w, h, (x, y) => [20, 30, 40, (y * w + x) * 100 < w * h * pct ? alpha : 255]);
    expect(await emailImageAssetReason(await graphic.png().toBuffer(), name, 'image/png', true)).toBe(expected);
  });

  it('distinguishes white placeholders from barely visible content', async () => {
    for (const blank of [true, false]) {
      const file = await pixels(100, 100, (x, y) => [blank || x || y ? 255 : 254, 255, 255, 255]);
      expect(await emailImageAssetReason(await file.png().toBuffer(), 'image01.png', 'image/png', true))
        .toBe(blank ? 'IMAGE_ICON' : null);
    }
  });
});
