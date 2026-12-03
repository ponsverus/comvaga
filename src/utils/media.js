import { imageSize } from 'image-size';
import { MEDIA_LIMITS } from './mediaLimits.js';

export { MEDIA_LIMITS };

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';

const inputTypes = new Set(['jpg', 'png', 'webp']);

export class ImageInputError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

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
    size.width > MEDIA_LIMITS.inputMaxDimension || size.height > MEDIA_LIMITS.inputMaxDimension
    || size.width * size.height > MEDIA_LIMITS.inputMaxPixels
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
