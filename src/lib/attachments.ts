import { ApiError } from './api';

const MB = 1024 * 1024;
export const fileTypes = '.pdf,.xml,.jpg,.jpeg,.png,.webp,application/pdf,application/xml,text/xml,image/jpeg,image/png,image/webp';

export async function serializeAttachment(file: File, category: string) {
  const type = file.name.split('.').at(-1)?.toLowerCase();
  if (type === 'pdf' && file.size > 2 * MB) throw new ApiError('O PDF deve ter até 2 MB. Envie uma via menor mantendo o original.', 422, 'files');
  let source: Blob = file;
  let name = file.name;
  if (['jpg', 'jpeg', 'png', 'webp'].includes(type ?? '')) {
    if (file.size > 20 * MB) throw new ApiError('A imagem de origem deve ter até 20 MB.', 422, 'files');
    try {
      const [{ default: compress }, { default: libURL }] = await Promise.all([
        import('browser-image-compression'), import('browser-image-compression/dist/browser-image-compression.js?url')
      ]);
      const input = new File([file], file.name, { type: type === 'png' ? 'image/png' : type === 'webp' ? 'image/webp' : 'image/jpeg' });
      source = await compress(input, {
        maxSizeMB: 0.25, maxWidthOrHeight: 1200, useWebWorker: true, libURL: new URL(libURL, location.href).href,
        fileType: 'image/webp', initialQuality: 0.9
      });
      if (source.size > MB / 4 || source.type !== 'image/webp') throw new Error('Falha de compactação.');
      name = file.name.replace(/\.[^.]+$/, '.webp');
    } catch {
      throw new ApiError('Não foi possível reduzir a foto. Envie uma imagem legível de até 250 KB.', 422, 'files');
    }
  } else if (type !== 'pdf' && type !== 'xml') {
    throw new ApiError('Selecione um PDF, XML ou uma imagem JPG, PNG ou WebP.', 422, 'files');
  }
  if (source.size > 5 * MB || !source.size) throw new ApiError('Cada arquivo deve ter até 5 MB.', 422, 'files');
  const compressed = typeof CompressionStream === 'function'
    ? await new Response(source.stream().pipeThrough(new CompressionStream('gzip'))).blob() : source;
  const zipped = compressed.size < source.size;
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new ApiError('Falha na leitura do arquivo.', 422, 'files'));
    reader.readAsDataURL(zipped ? compressed : source);
  });
  return { name, data, category, encoding: zipped ? 'gzip' : 'identity' };
}
