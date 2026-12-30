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
