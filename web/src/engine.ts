// Arranque del motor Xash3D FWGS compilado con Emscripten (MODULARIZE=1, EXPORT_NAME=Xash3D).
// Layout del sistema de archivos virtual (MEMFS):
//   /xash                        <- XASH3D_BASEDIR y directorio actual
//   /xash/filesystem_stdio.so    <- side modules del motor
//   /xash/libref_gles3compat.so
//   /xash/valve/*.pk3            <- recursos (el motor monta los .pk3 de cada gamedir)
//   /xash/cstrike/*.pk3
//   /xash/cstrike/cl_dlls/*.so   <- cs16-client (client + menu)

import type { ZplNet } from './net';

export const BASE_DIR = '/xash';

const WEB_ID_KEY = 'zpl-web-id';

// Id aleatorio y persistente por navegador: el motor deriva de él el authid (ID_<hash>) que ve el servidor.
// Sin esto todos los navegadores comparten id (no hay hardware visible). No es una credencial.
export function getBrowserId(): string {
  let szId = localStorage.getItem(WEB_ID_KEY);
  if (!szId || !/^[0-9a-f]{32}$/.test(szId)) {
    const bufRandom = crypto.getRandomValues(new Uint8Array(16));
    szId = Array.from(bufRandom, (iByte) => iByte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(WEB_ID_KEY, szId);
  }
  return szId;
}

export interface EmscriptenFS {
  mkdirTree(szPath: string): void;
  writeFile(szPath: string, bufData: Uint8Array, opts?: { canOwn?: boolean }): void;
  chdir(szPath: string): void;
  createPreloadedFile(
    szParent: string,
    szName: string,
    bufData: Uint8Array,
    bCanRead: boolean,
    bCanWrite: boolean,
    onLoad?: () => void,
    onError?: () => void,
  ): void;
}

export interface XashModule {
  FS: EmscriptenFS;
  ENV: Record<string, string>;
  callMain(listArgs: string[]): number;
  ccall(szName: string, szReturn: string | null, listTypes: string[], listArgs: unknown[]): unknown;
  addRunDependency(szId: string): void;
  removeRunDependency(szId: string): void;
}

interface XashModuleConfig {
  canvas: HTMLCanvasElement;
  locateFile(szPath: string): string;
  print(szText: string): void;
  printErr(szText: string): void;
  zplNet?: ZplNet; // red del motor (zpl_web.c lee Module.zplNet)
  zplOnEvent?: EngineEventHandler; // eventos del motor (zpl_web.c: zplWebEvent)
  preRun: Array<(module: XashModule) => void>;
}

declare global {
  interface Window {
    Xash3D?: (config: XashModuleConfig) => Promise<XashModule>;
  }
}

// "active" (entró a la partida), "disconnected", "error" (mensaje del servidor), "menu" (Escape en partida)
export type EngineEventHandler = (szName: string, szText: string) => void;

export interface GameFile {
  path: string; // ruta absoluta en el FS virtual
  data: Uint8Array;
}

function loadScript(szSrc: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const elScript = document.createElement('script');
    elScript.src = szSrc;
    elScript.onload = () => resolve();
    elScript.onerror = () => reject(new Error(`No se pudo cargar ${szSrc}`));
    document.head.appendChild(elScript);
  });
}

function splitPath(szPath: string): [string, string] {
  const iSlash = szPath.lastIndexOf('/');
  return [szPath.slice(0, iSlash) || '/', szPath.slice(iSlash + 1)];
}

// Crea el módulo, monta los archivos y deja todo listo para startEngine().
export async function createEngine(
  elCanvas: HTMLCanvasElement,
  listFiles: GameFile[],
  onLog: (szLine: string, bError: boolean) => void,
  zplNet?: ZplNet,
  onEvent?: EngineEventHandler,
): Promise<XashModule> {
  await loadScript('/engine/xash.js');
  if (!window.Xash3D) {
    throw new Error('xash.js no definió Xash3D (¿build con -sMODULARIZE=1 -sEXPORT_NAME=Xash3D?)');
  }

  return window.Xash3D({
    canvas: elCanvas,
    locateFile: (szPath) => `/engine/${szPath}`,
    print: (szText) => onLog(szText, false),
    printErr: (szText) => onLog(szText, true),
    zplNet,
    zplOnEvent: onEvent,
    preRun: [
      (module) => {
        module.ENV.XASH3D_BASEDIR = BASE_DIR;
        module.ENV.LD_LIBRARY_PATH = BASE_DIR;
        // SDL no debe ceder en cada swap: el motor ya cede una vez por vuelta con requestAnimationFrame (zpl_web.c)
        module.ENV.SDL_EMSCRIPTEN_ASYNCIFY = '0';
        module.ENV.XASH3D_WEB_ID = getBrowserId(); // ver client/identification.c (parche ZPL Web)
        for (const file of listFiles) {
          const [szDir, szName] = splitPath(file.path);
          module.FS.mkdirTree(szDir);
          if (szName.endsWith('.so')) {
            // Los side modules se precompilan en forma asíncrona: dlopen() los encuentra listos
            module.FS.createPreloadedFile(szDir, szName, file.data, true, false);
          } else {
            module.FS.writeFile(file.path, file.data, { canOwn: true });
          }
        }
        module.FS.chdir(BASE_DIR);
      },
    ],
  });
}

export function startEngine(module: XashModule, listArgs: string[]): void {
  module.callMain(listArgs);
}

// Encola un comando de consola del motor (zplExecuteCommand en zpl_web.c).
// Habilita o no el micrófono en el motor (client/sound/voice.c, parche ZPL Web)
export function setMicAllowed(module: XashModule, bAllowed: boolean): void {
  module.ccall('zplVoiceSetMicAllowed', null, ['number'], [bAllowed ? 1 : 0]);
}

export interface VoiceStats {
  iSentPackets: number;
  iRecvSamples: number;
  bMicOpen: boolean;
}

// Contadores de voz del motor: paquetes enviados, muestras recibidas y si el micrófono está abierto
export function getVoiceStats(module: XashModule): VoiceStats {
  const getStat = (iWhich: number) => module.ccall('zplVoiceGetStat', 'number', ['number'], [iWhich]) as number;
  return { iSentPackets: getStat(0), iRecvSamples: getStat(1), bMicOpen: getStat(2) !== 0 };
}

// true si el jugador está jugando (no en consola, chat ni menús del juego como el de compra)
export function isInGame(module: XashModule): boolean {
  return module.ccall('zplWebIsInGame', 'number', [], []) === 1;
}

export function executeCommand(module: XashModule, szCommand: string): void {
  module.ccall('zplExecuteCommand', null, ['string'], [szCommand]);
}
