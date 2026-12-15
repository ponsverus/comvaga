import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alerts } from '../../src/feedback/messages/ptBR/alerts.js';
import { convertImageToWebp } from '../../src/shared/lib/media/imageProcessing.js';

function pngHeader(width, height) {
  const header = new Uint8Array(33);
  header.set([137, 80, 78, 71, 13, 10, 26, 10]);
  header.set([73, 72, 68, 82], 12);
  const view = new DataView(header.buffer);
  view.setUint32(8, 13);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([header], 'foto.png', { type: 'image/png' });
}

test('foto de 50 megapixels passa na checagem de medidas)', async (t) => {
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => {
    if (originalImage) Object.defineProperty(globalThis, 'Image', originalImage);
    else delete globalThis.Image;
  });
  let decoderStarted = false;
  globalThis.Image = class {
    set src(url) {
      assert.match(url, /^blob:/);
      decoderStarted = true;
      this.onerror();
    }
  };

  await assert.rejects(convertImageToWebp(pngHeader(8000, 6250)), /Falha ao carregar a imagem/);
  assert.equal(decoderStarted, true);
});

test('foto acima da area total ou do tamanho por lado e barrada antes da leitura', async () => {
  await assert.rejects(convertImageToWebp(pngHeader(8000, 6251)), { code: 'image_dimensions_too_large' });
  await assert.rejects(convertImageToWebp(pngHeader(8193, 1000)), { code: 'image_dimensions_too_large' });
  assert.match(alerts.image_dimensions_too_large.body, /8\.192 pixels por lado e até 50 megapixels/);
});
