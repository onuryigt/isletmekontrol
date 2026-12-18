import sharp from 'sharp';
import { LOGO_MAX_BYTES } from '../../account/account-files';

// GS v 0 uses one bit per dot, most significant bit first, padded to a byte.
export async function receiptLogo(input: Buffer, columns: number, preview: boolean) {
  if (!input.length || input.length > LOGO_MAX_BYTES) throw new Error('Logo boyutu geçersiz');
  const widthLimit = columns <= 32 ? 240 : 320;
  const { data, info } = await sharp(input, { limitInputPixels: 24_000_000 })
    .rotate().resize(widthLimit, 160, { fit: 'inside' }).toColourspace('srgb').ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const stride = Math.ceil(width / 8);
  const bits = Buffer.alloc(stride * height);
  const pixels = Buffer.alloc(width * height, 255);
  let peak = 0, transparent = false;
  for (let i = 0; i < pixels.length; i++) {
    const p = 4 * i;
    const alpha = data[p + 3];
    if (alpha < 16) transparent = true;
    const gray = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
    pixels[i] = Math.round((255 - gray) * alpha / 255);
    peak = Math.max(peak, pixels[i]);
  }
  // A white mark on transparent stock needs its silhouette printed in black.
  if (transparent && peak < 16) {
    for (let i = 0; i < pixels.length; i++) pixels[i] = data[4 * i + 3];
    peak = 255;
  }
  const threshold = Math.max(8, Math.round(peak * 0.4));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const ink = pixels[i] >= threshold;
      if (ink) bits[y * stride + (x >> 3)] |= 128 >> (x % 8);
      pixels[i] = ink ? 0 : 255;
    }
  }
  if (!bits.some(Boolean)) throw new Error('Logo boş');
  const raster = { stride, height, bits: bits.toString('base64') };
  const png = preview ? await sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer() : null;
  return { raster, logoPreview: png ? 'data:image/png;base64,' + png.toString('base64') : undefined };
}
