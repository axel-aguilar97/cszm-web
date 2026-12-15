// Descarga de archivos del juego con caché persistente (Cache Storage).
// La URL lleva ?v=<hash> del manifest: si el archivo cambia, cambia la clave y se baja de nuevo.

const CACHE_PREFIX = 'cszm-web-assets-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;

export type ProgressCallback = (iLoaded: number, iTotal: number) => void;

export interface PackEntry {
  file: string;
  size: number;
  hash: string;
}

export interface ModPacks {
  packs: PackEntry[]; // mod-<id>.pk3 (vacío si el mod no tiene recursos propios)
  maps: string[]; // claves de PackManifest.maps
}

// dist/packs/manifest.json (tools/pack_assets.py): base para todos + por mod sus paquetes y mapas
export interface PackManifest {
  valve: PackEntry[];
  cstrike: PackEntry[];
  maps: Record<string, PackEntry>;
  mods: Record<string, ModPacks>;
  loose: PackEntry[]; // archivos sueltos, file = '<juego>/<ruta>'
}

// Todos los paquetes del manifest (de todos los mods): lo que la caché puede conservar
export function allPackEntries(manifest: PackManifest): PackEntry[] {
  return [
    ...manifest.valve,
    ...manifest.cstrike,
    ...Object.values(manifest.maps),
    ...Object.values(manifest.mods).flatMap((mod) => mod.packs),
  ];
}

// Archivos del motor y del cliente (dist/engine/manifest.json, lo escribe build/build-wasm.sh)
export interface EngineManifest {
  files: PackEntry[]; // file = ruta dentro de /engine
}

async function fetchJson<T>(szUrl: string, szHint: string): Promise<T> {
  const response = await fetch(szUrl, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`No se encontró ${szUrl} (${response.status}). ${szHint}`);
  }
  return (await response.json()) as T;
}

export function fetchManifest(): Promise<PackManifest> {
  return fetchJson('/packs/manifest.json', '¿Corriste tools/pack_assets.py?');
}

export function fetchEngineManifest(): Promise<EngineManifest> {
  return fetchJson('/engine/manifest.json', '¿Corriste build/build-wasm.sh (o su paso "finish")?');
}

// Borra de la caché todo lo que no esté en listKeepUrls (versiones anteriores de los paquetes y del motor).
// Sin esto cada reempaquetado dejaba ~200 MB más guardados en el navegador. listKeepUrls lleva los paquetes de
// todos los mods, no solo los del servidor de esta partida: cambiar de servidor no vuelve a bajar lo ya guardado.
export async function pruneCache(listKeepUrls: string[]): Promise<number> {
  const setKeep = new Set(listKeepUrls.map((szUrl) => new URL(szUrl, location.href).href));
  let iDeleted = 0;
  for (const szName of await caches.keys()) {
    if (szName !== CACHE_NAME && szName.startsWith(CACHE_PREFIX)) {
      await caches.delete(szName); // versión anterior del formato de la caché
    }
  }
  const cache = await caches.open(CACHE_NAME);
  for (const request of await cache.keys()) {
    if (!setKeep.has(request.url)) {
      await cache.delete(request);
      iDeleted++;
    }
  }
  return iDeleted;
}

// Devuelve los bytes del archivo, desde la caché si ya estaba.
// La URL tiene que llevar ?v=<hash>: es la clave en la caché.
export async function fetchCached(szUrl: string, iExpectedSize: number, onProgress?: ProgressCallback): Promise<Uint8Array> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(szUrl);
  if (cached) {
    const bufData = new Uint8Array(await cached.arrayBuffer());
    onProgress?.(bufData.byteLength, bufData.byteLength);
    return bufData;
  }

  const response = await fetch(szUrl);
  if (!response.ok || !response.body) {
    throw new Error(`Error descargando ${szUrl}: ${response.status}`);
  }

  // Con el tamaño conocido se escribe directo en un solo buffer (antes: trozos + copia = el doble de memoria)
  const iTotal = Number(response.headers.get('content-length')) || iExpectedSize;
  const reader = response.body.getReader();
  let bufData = new Uint8Array(iTotal);
  let iLoaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (iLoaded + value.byteLength > bufData.byteLength) {
      // Más grande de lo anunciado (o sin tamaño): agrandar
      const bufBigger = new Uint8Array(Math.max(bufData.byteLength * 2, iLoaded + value.byteLength));
      bufBigger.set(bufData.subarray(0, iLoaded));
      bufData = bufBigger;
    }
    bufData.set(value, iLoaded);
    iLoaded += value.byteLength;
    onProgress?.(iLoaded, iTotal);
  }
  if (iLoaded !== bufData.byteLength) {
    bufData = bufData.slice(0, iLoaded);
  }

  await cache.put(szUrl, new Response(bufData, { headers: { 'content-type': 'application/octet-stream' } }));
  return bufData;
}
