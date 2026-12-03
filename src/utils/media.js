import { imageSize } from 'image-size';

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';

const inputTypes = new Set(['jpg', 'png', 'webp']);
const maxInputDimension = 8192;
const maxInputPixels = 32_000_000;

export class ImageInputError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const MEDIA_LIMITS = Object.freeze({
  galleryInputBytes: 15 * 1024 * 1024,
  logoInputBytes: 5 * 1024 * 1024,
  avatarInputBytes: 5 * 1024 * 1024,
  galleryMaxDimension: 1600,
  logoMaxDimension: 512,
  avatarMaxDimension: 512,
});

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Falha ao carregar a imagem para processamento.'));
    };

    image.src = objectUrl;
  });
}

export async function convertImageToWebp(file, { quality = 0.9, maxDimension = null } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let size;
  try {
    size = imageSize(bytes);
  } catch {
    throw new ImageInputError('invalid_image');
  }
  if (!inputTypes.has(size.type) || size.width < 1 || size.height < 1) {
    throw new ImageInputError('invalid_image');
  }
  if (
    size.width > maxInputDimension || size.height > maxInputDimension
    || size.width * size.height > maxInputPixels
  ) {
    throw new ImageInputError('image_dimensions_too_large');
  }

  const image = await loadImageFromFile(file);
  const originalWidth = image.naturalWidth || image.width;
  const originalHeight = image.naturalHeight || image.height;
  const dimensionLimit = Number(maxDimension);
  const scale = Number.isFinite(dimensionLimit) && dimensionLimit > 0
    ? Math.min(1, dimensionLimit / Math.max(originalWidth, originalHeight))
    : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(originalWidth * scale));
  canvas.height = Math.max(1, Math.round(originalHeight * scale));

  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Falha ao preparar o canvas para processamento da imagem.');
  }

  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result?.type === 'image/webp') resolve(result);
      else reject(new Error('Falha ao gerar arquivo WebP.'));
    }, 'image/webp', quality);
  });

  const originalName = String(file.name || 'imagem').replace(/\.[^.]+$/, '');
  return new File([blob], `${originalName}.webp`, {
    type: 'image/webp',
    lastModified: Date.now(),
  });
}
