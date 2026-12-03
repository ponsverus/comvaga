import {
  ImageMagick,
  initializeImageMagick,
  MagickFormat,
  ResourceLimits,
} from 'npm:@imagemagick/magick-wasm@0.0.46';
import { imageSize } from 'npm:image-size@2.3.0';

export const MAX_WEBP_DIMENSION = 1600;

export class InvalidWebpError extends Error {}

let codec: Promise<void> | undefined;

export function loadWebpCodec() {
  codec ??= (async () => {
    const wasm = new URL(import.meta.resolve('npm:@imagemagick/magick-wasm@0.0.46/magick.wasm'));
    await initializeImageMagick(await Deno.readFile(wasm));
    ResourceLimits.width = BigInt(MAX_WEBP_DIMENSION);
    ResourceLimits.height = BigInt(MAX_WEBP_DIMENSION);
    ResourceLimits.listLength = 2n;
    ResourceLimits.memory = 64n * 1024n * 1024n;
    ResourceLimits.disk = 0n;
  })().catch((error) => {
    codec = undefined;
    throw error;
  });
  return codec;
}

export async function sanitizeWebp(bytes: Uint8Array, maxDimension: number) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size;
  try {
    size = imageSize(bytes);
  } catch {
    throw new InvalidWebpError('invalid_image');
  }
  const extended = bytes[15] === 0x58;
  if (
    size.type !== 'webp' || header.getUint32(4, true) + 8 !== bytes.length
    || (extended && (bytes[20] & 0x02) !== 0)
    || size.width < 1 || size.height < 1
    || size.width > maxDimension || size.height > maxDimension
  ) {
    throw new InvalidWebpError('invalid_image');
  }

  await loadWebpCodec();
  try {
    return ImageMagick.read(bytes, MagickFormat.WebP, (image) => {
      if (image.width !== size.width || image.height !== size.height) {
        throw new InvalidWebpError('invalid_image');
      }
      image.strip();
      image.quality = 90;
      image.settings.setDefine(MagickFormat.WebP, 'method', 1);
      return image.write(MagickFormat.WebP, (output) => output.slice());
    });
  } catch {
    throw new InvalidWebpError('invalid_image');
  }
}
