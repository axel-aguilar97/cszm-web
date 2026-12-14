// Descarga de archivos del juego con caché persistente (Cache Storage).
// La URL lleva ?v=<hash> del manifest: si el archivo cambia, cambia la clave y se baja de nuevo.

const CACHE_NAME = 'zpl-web-assets-v1';

export type ProgressCallback = (iLoaded: number, iTotal: number) => void;

export interface PackEntry {
  file: string;
  size: number;
  hash: string;
}

export interface PackManifest {
  valve: PackEntry[];
  cstrike: PackEntry[];
  loose: PackEntry[]; // archivos sueltos, file = '<juego>/<ruta>'
}

export async function fetchManifest(): Promise<PackManifest> {
  const response = await fetch('/packs/manifest.json', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`No se encontró /packs/manifest.json (${response.status}). ¿Corriste tools/pack_assets.py?`);
  }
  return (await response.json()) as PackManifest;
}

// Devuelve los bytes del archivo, desde la caché si ya estaba.
// bPersistent = false: sin Cache Storage (archivos sin hash en la URL, p. ej. el motor en desarrollo).
export async function fetchCached(
  szUrl: string,
  iExpectedSize: number,
  onProgress?: ProgressCallback,
  bPersistent = true,
): Promise<Uint8Array> {
  const cache = bPersistent ? await caches.open(CACHE_NAME) : null;
  const cached = cache ? await cache.match(szUrl) : undefined;
  if (cached) {
    const bufData = new Uint8Array(await cached.arrayBuffer());
    onProgress?.(bufData.byteLength, bufData.byteLength);
    return bufData;
  }

  const response = await fetch(szUrl, bPersistent ? undefined : { cache: 'no-cache' });
  if (!response.ok || !response.body) {
    throw new Error(`Error descargando ${szUrl}: ${response.status}`);
  }

  const iTotal = Number(response.headers.get('content-length')) || iExpectedSize;
  const reader = response.body.getReader();
  const listChunks: Uint8Array[] = [];
  let iLoaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    listChunks.push(value);
    iLoaded += value.byteLength;
    onProgress?.(iLoaded, iTotal);
  }

  const bufData = new Uint8Array(iLoaded);
  let iOffset = 0;
  for (const chunk of listChunks) {
    bufData.set(chunk, iOffset);
    iOffset += chunk.byteLength;
  }

  await cache?.put(szUrl, new Response(bufData, { headers: { 'content-type': 'application/octet-stream' } }));
  return bufData;
}

export async function clearAssetCache(): Promise<void> {
  await caches.delete(CACHE_NAME);
}
