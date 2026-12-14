import './style.css';
import { fetchCached, fetchManifest, type PackEntry } from './assetCache';
import {
  BASE_DIR, createEngine, executeCommand, getVoiceStats, isInGame, setMicAllowed, startEngine,
  type GameFile, type XashModule,
} from './engine';
import { openGameChannel, type GameChannel } from './net';
import { devLogin, getAuthState, logout, startDiscordLogin, type AuthState } from './auth';
import { createOptionsPanel, loadAllSettings } from './options';
import { MIC_SETTING_ID, SETTINGS, allCommands, settingToCommands } from './settings';

// El motor necesita una IP:puerto de destino; cualquiera sirve porque el DataChannel lleva todo al proxy.
const GAME_SERVER_ADDRESS = '10.27.0.1:27015';

// Archivos del motor/cliente (dist/engine). El tamaño solo se usa para la barra si falta content-length.
const ENGINE_FILES: Array<{ url: string; path: string }> = [
  { url: '/engine/filesystem_stdio.so', path: `${BASE_DIR}/filesystem_stdio.so` },
  { url: '/engine/libref_gles3compat.so', path: `${BASE_DIR}/libref_gles3compat.so` },
  { url: '/engine/valve/extras.pk3', path: `${BASE_DIR}/valve/extras.pk3` },
  { url: '/engine/cstrike/cl_dlls/client_emscripten_wasm32.so', path: `${BASE_DIR}/cstrike/cl_dlls/client_emscripten_wasm32.so` },
  { url: '/engine/cstrike/cl_dlls/menu_emscripten_wasm32.so', path: `${BASE_DIR}/cstrike/cl_dlls/menu_emscripten_wasm32.so` },
  { url: '/engine/cstrike/extras.pk3', path: `${BASE_DIR}/cstrike/extras.pk3` },
];

// Config que la página escribe en el FS del motor y ejecuta al arrancar: nombre, opciones y conexión
const STARTUP_CFG = 'zplweb.cfg';

const NICK_KEY = 'zpl-nick';
const MUTE_KEY = 'zpl-muted';
const EXIT_MESSAGE_KEY = 'zpl-exit-message';
const MAX_LOG_LINES = 400;

// ?dev: herramientas de depuración (consola del motor, log con F1, objeto zpl en DevTools).
// ?dev=2 además prende el log de desarrollo del motor (imprime errores GL en cada frame: más lento).
const g_szDevParam = new URLSearchParams(location.search).get('dev');
const g_bDebug = g_szDevParam !== null;

const g_elCanvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
const g_elHome = document.querySelector<HTMLElement>('#home')!;
const g_elPlayForm = document.querySelector<HTMLFormElement>('#play-form')!;
const g_elNick = document.querySelector<HTMLInputElement>('#nick')!;
const g_elPlay = document.querySelector<HTMLButtonElement>('#play')!;
const g_elStatus = document.querySelector<HTMLParagraphElement>('#status')!;
const g_elProgress = document.querySelector<HTMLProgressElement>('#progress')!;
const g_elLog = document.querySelector<HTMLPreElement>('#log')!;
const g_elAccountName = document.querySelector<HTMLSpanElement>('#account-name')!;
const g_elDiscordLogin = document.querySelector<HTMLButtonElement>('#discord-login')!;
const g_elDevLogin = document.querySelector<HTMLButtonElement>('#dev-login')!;
const g_elLogout = document.querySelector<HTMLButtonElement>('#logout')!;
const g_elGameMenu = document.querySelector<HTMLDivElement>('#game-menu')!;
const g_elBtnFullscreen = document.querySelector<HTMLButtonElement>('#btn-fullscreen')!;
const g_elBtnMute = document.querySelector<HTMLButtonElement>('#btn-mute')!;
const g_elBtnMenu = document.querySelector<HTMLButtonElement>('#btn-menu')!;

type PageState = 'home' | 'loading' | 'playing';

let g_szState: PageState = 'home';
let g_listLogLines: string[] = [];
let g_engine: XashModule | null = null;
let g_channel: GameChannel | null = null;
let g_bMicAllowed = false;
let g_bMuted = localStorage.getItem(MUTE_KEY) === '1';
let g_bLeaving = false;
let g_bUserLeft = false; // salió con "Salir al inicio": sin mensaje
let g_szLastServerMessage = '';
let g_auth: AuthState | null = null;

// --- Log del motor (F1 con ?dev; los errores van siempre a la consola del navegador)

function appendLog(szLine: string, bError: boolean): void {
  if (bError) {
    console.warn(szLine);
  } else if (g_bDebug) {
    console.log(szLine);
  }
  if (!g_bDebug) {
    return;
  }
  g_listLogLines.push(szLine);
  if (g_listLogLines.length > MAX_LOG_LINES) {
    g_listLogLines = g_listLogLines.slice(-MAX_LOG_LINES);
  }
  g_elLog.textContent = g_listLogLines.join('\n');
  g_elLog.scrollTop = g_elLog.scrollHeight;
}

function setStatus(szText: string, bError = false): void {
  g_elStatus.textContent = szText;
  g_elStatus.classList.toggle('error', bError);
}

// --- Motor

function sendCommands(listCommands: string[]): void {
  if (g_engine) {
    for (const szCommand of listCommands) {
      executeCommand(g_engine, szCommand);
    }
  }
}

// Volumen efectivo: silenciado pone todo en 0 (juego, música y voces) sin tocar lo guardado en Opciones
function volumeCommands(): string[] {
  if (g_bMuted) {
    return ['volume 0', 'MP3Volume 0', 'voice_scale 0'];
  }
  const { values } = loadAllSettings();
  return ['volume', 'music', 'voiceScale'].flatMap((szId) => {
    const setting = SETTINGS.find((entry) => entry.id === szId)!;
    return settingToCommands(setting, values[szId]);
  });
}

// Nombre en el juego: sin comillas, punto y coma ni caracteres de control (romperían el comando)
function sanitizeNick(szNick: string): string {
  // eslint-disable-next-line no-control-regex
  const szClean = szNick.replace(/["\\;\u0000-\u001f\u007f]/g, '').trim().slice(0, 31);
  return szClean || 'Jugador';
}

function buildStartupConfig(szNick: string): string {
  const { values, binds } = loadAllSettings();
  const listLines = [
    '// Generado por la página (ZPL Web) en cada arranque',
    `name "${szNick}"`,
    ...allCommands(values, binds),
    ...volumeCommands(),
    `connect ${GAME_SERVER_ADDRESS}`,
  ];
  return listLines.join('\n') + '\n';
}

async function downloadAll(): Promise<GameFile[]> {
  const manifest = await fetchManifest();
  const listJobs: Array<{ url: string; path: string; size: number; persistent: boolean }> = [];

  for (const file of ENGINE_FILES) {
    listJobs.push({ ...file, size: 0, persistent: false });
  }
  const addPacks = (szGame: string, listPacks: PackEntry[]) => {
    for (const pack of listPacks) {
      listJobs.push({ url: `/packs/${pack.file}?v=${pack.hash}`, path: `${BASE_DIR}/${szGame}/${pack.file}`, size: pack.size, persistent: true });
    }
  };
  addPacks('valve', manifest.valve);
  addPacks('cstrike', manifest.cstrike);
  for (const loose of manifest.loose) {
    listJobs.push({ url: `/packs/${loose.file}?v=${loose.hash}`, path: `${BASE_DIR}/${loose.file}`, size: loose.size, persistent: true });
  }

  const iTotalBytes = listJobs.reduce((iSum, job) => iSum + job.size, 0) || 1;
  const listLoaded = new Array<number>(listJobs.length).fill(0);
  const updateProgress = () => {
    const iLoaded = listLoaded.reduce((iSum, iValue) => iSum + iValue, 0);
    g_elProgress.value = Math.min(1, iLoaded / iTotalBytes);
    setStatus(`Descargando recursos… ${(iLoaded / 1048576).toFixed(1)} / ${(iTotalBytes / 1048576).toFixed(1)} MB`);
  };

  return Promise.all(
    listJobs.map(async (job, iIndex) => {
      const bufData = await fetchCached(job.url, job.size, (iLoaded) => {
        listLoaded[iIndex] = iLoaded;
        updateProgress();
      }, job.persistent);
      return { path: job.path, data: bufData } satisfies GameFile;
    }),
  );
}

function buildArgs(): string[] {
  const params = new URLSearchParams(location.search);
  // Idioma: español por defecto (content/cstrike/resource/mainui_spanish.txt); ?lang=english para el original
  const szLanguage = params.get('lang') === 'english' ? 'english' : 'spanish';
  const listArgs = ['-game', 'cstrike', '-windowed', '-language', szLanguage];
  if (g_bDebug) {
    listArgs.push('-console');
  }
  if (g_szDevParam === '2') {
    listArgs.push('-dev', '1');
  }
  listArgs.push('-width', String(window.innerWidth), '-height', String(window.innerHeight));
  listArgs.push('+exec', STARTUP_CFG);
  return listArgs;
}

async function measureFrames(engine: XashModule, iSeconds: number): Promise<Record<string, string>> {
  const stats = (engine as unknown as { zplFrameStats?: { listWork: number[]; iLoops: number } }).zplFrameStats;
  if (!stats) {
    return { error: 'sin datos (motor sin bucle zplWebWaitFrame)' };
  }
  stats.listWork.length = 0;
  const iLoopsStart = stats.iLoops;
  await new Promise((resolve) => setTimeout(resolve, iSeconds * 1000));
  // Las vueltas sin frame (tope fps_max) cuestan ~0 ms: separar las que trabajaron
  const listFrames = stats.listWork.filter((flMs) => flMs > 0.3).sort((a, b) => a - b);
  const pick = (flQ: number) => (listFrames[Math.min(listFrames.length - 1, Math.floor(listFrames.length * flQ))] ?? 0).toFixed(2);
  return {
    loopsPerSec: ((stats.iLoops - iLoopsStart) / iSeconds).toFixed(1),
    framesPerSec: (listFrames.length / iSeconds).toFixed(1),
    workMsP50: pick(0.5),
    workMsP95: pick(0.95),
    workMsMax: pick(0.999),
  };
}

// --- Eventos del motor (zpl_web.c)

// Motivos conocidos del servidor, en español
const SERVER_MESSAGES: Array<[RegExp, string]> = [
  [/You are banned!?/i, 'Estás baneado de este servidor.'],
  [/Kicked and banned/i, 'Te echaron y te banearon.'],
  [/Kicked with message:?\s*(.*)/i, 'Te echaron: $1'],
  [/^Kicked$/i, 'Te echaron del servidor.'],
  [/Server is full/i, 'El servidor está lleno.'],
];

// "^3Server message^7\n^1Server was reject the connection:^7 You are banned!" -> "Estás baneado de este servidor."
function cleanServerMessage(szText: string): string {
  const szClean = szText.replace(/\^\d/g, '').replace(/^Server message\s*/i, '').replace(/^Server was reject the connection:\s*/i, '').trim();
  for (const [regex, szSpanish] of SERVER_MESSAGES) {
    const match = szClean.match(regex);
    if (match) {
      return szSpanish.replace('$1', match[1] ?? '');
    }
  }
  return szClean;
}

function onEngineEvent(szName: string, szText: string): void {
  switch (szName) {
    case 'active':
      if (g_szState !== 'playing') {
        g_szState = 'playing';
        document.body.classList.add('playing');
        g_elHome.hidden = true;
        g_elCanvas.focus();
      }
      break;
    case 'error':
      g_szLastServerMessage = cleanServerMessage(szText);
      break;
    case 'disconnected':
      if (g_szState !== 'home') {
        leaveToHome(g_bUserLeft ? '' : g_szLastServerMessage || 'Se perdió la conexión con el servidor.');
      }
      break;
    case 'menu':
      openGameMenu();
      break;
  }
}

// Volver al inicio: se recarga la página (el motor no se puede reiniciar en caliente). Los recursos quedan en caché.
function leaveToHome(szMessage: string): void {
  if (g_bLeaving) {
    return;
  }
  g_bLeaving = true;
  g_channel?.close();
  if (szMessage) {
    sessionStorage.setItem(EXIT_MESSAGE_KEY, szMessage);
  }
  location.replace(location.pathname + location.search);
}

async function startGame(): Promise<void> {
  const szNick = sanitizeNick(g_elNick.value);
  g_elNick.value = szNick;
  localStorage.setItem(NICK_KEY, szNick);

  g_szState = 'loading';
  g_elPlay.disabled = true;
  g_elNick.disabled = true;
  g_elProgress.hidden = false;
  try {
    setStatus('Descargando recursos…');
    const listFiles = await downloadAll();

    setStatus('Conectando con el servidor…');
    g_channel = await openGameChannel('/rtc', (szLine) => appendLog(szLine, false));
    listFiles.push({ path: `${BASE_DIR}/cstrike/${STARTUP_CFG}`, data: new TextEncoder().encode(buildStartupConfig(szNick)) });

    setStatus('Iniciando el juego…');
    g_engine = await createEngine(g_elCanvas, listFiles, appendLog, g_channel.net, onEngineEvent);
    const engine = g_engine;
    if (g_bDebug) {
      // depuración desde DevTools: zpl.cmd('status'), zpl.stats(), zpl.frameStats(), zpl.voiceStats()
      (window as unknown as { zpl: unknown }).zpl = {
        engine,
        cmd: (szCommand: string) => executeCommand(engine, szCommand),
        stats: () => g_channel?.stats(),
        frameStats: (iSeconds = 10) => measureFrames(engine, iSeconds),
        voiceStats: () => getVoiceStats(engine),
      };
    }

    setMicAllowed(engine, g_bMicAllowed);
    startEngine(engine, buildArgs());
    setStatus('Entrando al servidor…');
  } catch (error) {
    const szMessage = error instanceof Error ? error.message : String(error);
    appendLog(`[web] ${szMessage}`, true);
    setStatus(`No se pudo entrar: ${szMessage}`, true);
    g_szState = 'home';
    g_elPlay.disabled = false;
    g_elNick.disabled = false;
    g_elProgress.hidden = true;
  }
}

// --- Menú en partida y opciones

const g_options = createOptionsPanel({
  onCommands: (listCommands) => {
    // Silenciado: los cambios de volumen se guardan pero no suenan hasta quitar el silencio
    const listFiltered = g_bMuted
      ? listCommands.filter((szCommand) => !/^(volume|MP3Volume|voice_scale) /.test(szCommand))
      : listCommands;
    sendCommands(listFiltered);
  },
  onMicChange: (bEnabled) => setMicEnabled(bEnabled),
  onClose: () => {
    // En partida, cerrar Opciones vuelve al menú (salvo que se esté volviendo al juego)
    if (g_szState === 'playing' && !g_bResuming) {
      openGameMenu();
    }
    updateMenuClass();
  },
});

function isMenuOpen(): boolean {
  return !g_elGameMenu.hidden || g_options.isOpen();
}

function updateMenuClass(): void {
  document.body.classList.toggle('menu-open', isMenuOpen());
}

function openGameMenu(): void {
  if (g_szState !== 'playing') {
    return;
  }
  g_elGameMenu.hidden = false;
  updateMenuClass();
  if (document.pointerLockElement) {
    document.exitPointerLock();
  }
}

let g_bResuming = false;

function resumeGame(): void {
  g_bResuming = true;
  if (g_options.isOpen()) {
    g_options.close();
  }
  g_bResuming = false;
  g_elGameMenu.hidden = true;
  updateMenuClass();
  g_elCanvas.focus();
  // El clic o la tecla de "volver" cuentan como gesto del usuario: se puede pedir el puntero
  g_elCanvas.requestPointerLock?.()?.catch(() => { /* sin puntero: el clic en el juego lo vuelve a pedir */ });
}

function openOptions(): void {
  g_elGameMenu.hidden = true;
  g_options.open();
  updateMenuClass();
}

// Perder el puntero en partida sin un menú del juego (compra, equipo, chat) = el jugador apretó Escape
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement || g_szState !== 'playing' || isMenuOpen() || !g_engine) {
    return;
  }
  if (isInGame(g_engine)) {
    openGameMenu();
  }
});

// --- Pantalla completa estricta: con el teclado bloqueado, Escape va al juego y para salir hay que mantenerlo

interface KeyboardLock {
  lock(listKeys?: string[]): Promise<void>;
  unlock(): void;
}

function getKeyboardLock(): KeyboardLock | undefined {
  return (navigator as unknown as { keyboard?: KeyboardLock }).keyboard;
}

async function toggleFullscreen(): Promise<void> {
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    return;
  }
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await getKeyboardLock()?.lock(['Escape']);
  } catch (error) {
    appendLog(`[web] pantalla completa: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) {
    getKeyboardLock()?.unlock();
  }
  g_elBtnFullscreen.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
});

// --- Silencio

function applyMute(): void {
  g_elBtnMute.setAttribute('aria-pressed', String(g_bMuted));
  g_elBtnMute.title = g_bMuted ? 'Quitar el silencio' : 'Silenciar el juego';
  sendCommands(volumeCommands());
}

g_elBtnMute.addEventListener('click', () => {
  g_bMuted = !g_bMuted;
  localStorage.setItem(MUTE_KEY, g_bMuted ? '1' : '0');
  applyMute();
});

// --- Micrófono: el permiso se pide solo por acción del jugador (Opciones > Voz o F2), nunca al conectar

async function setMicEnabled(bEnabled: boolean): Promise<boolean> {
  if (bEnabled) {
    try {
      // Pedir el permiso acá (gesto del usuario); SDL vuelve a abrir el micrófono después sin preguntar
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
    } catch {
      appendLog('[voz] Permiso de micrófono denegado', true);
      bEnabled = false;
    }
  }
  g_bMicAllowed = bEnabled;
  g_options.setMic(bEnabled);
  if (g_engine) {
    setMicAllowed(g_engine, bEnabled);
    executeCommand(g_engine, `echo "[ZPL Web] Microfono ${bEnabled ? 'activado (hablar con K)' : 'desactivado'}"`);
  }
  return bEnabled;
}

// La preferencia guardada solo vale si el permiso ya fue concedido (no dispara el pedido)
if (loadAllSettings().values[MIC_SETTING_ID] === true) {
  void navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((status) => {
    g_bMicAllowed = status.state === 'granted';
    g_options.setMic(g_bMicAllowed);
  }).catch(() => g_options.setMic(false));
}

// --- Teclado: con una ventana de la página abierta, las teclas no llegan al juego

function onKey(event: KeyboardEvent): void {
  if (g_options.handleKey(event)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  // Mantener Escape sale de la pantalla completa estricta: las repeticiones no deben abrir y cerrar el menú
  if (event.code === 'Escape' && event.repeat) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  const bTyping = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;

  if (event.type === 'keydown' && !bTyping) {
    if (event.code === 'F1' && g_bDebug) {
      g_elLog.classList.toggle('hidden');
      event.preventDefault();
    } else if (event.code === 'F2') {
      void setMicEnabled(!g_bMicAllowed);
      event.preventDefault();
    } else if (event.code === 'Escape' && (g_options.isOpen() || (g_szState === 'playing' && isMenuOpen()))) {
      if (g_options.isOpen()) {
        g_options.close(); // en partida vuelve al menú
      } else {
        resumeGame();
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
  }

  const bPageHasFocus = g_szState !== 'playing' || isMenuOpen();
  if (bPageHasFocus) {
    // No llega a SDL (escucha en window): el texto de los campos se escribe igual (acción por defecto)
    event.stopImmediatePropagation();
  }
}

window.addEventListener('keydown', onKey, true);
window.addEventListener('keyup', onKey, true);

// --- Botones

g_elBtnFullscreen.addEventListener('click', () => void toggleFullscreen());
g_elBtnMenu.addEventListener('click', () => {
  if (g_szState === 'playing') {
    if (isMenuOpen()) {
      resumeGame();
    } else {
      openGameMenu();
    }
  } else {
    g_options.open();
  }
});
document.querySelector('#home-options')!.addEventListener('click', () => g_options.open());
document.querySelector('#menu-resume')!.addEventListener('click', resumeGame);
document.querySelector('#menu-options')!.addEventListener('click', openOptions);
document.querySelector('#menu-fullscreen')!.addEventListener('click', () => void toggleFullscreen());
document.querySelector('#menu-leave')!.addEventListener('click', () => {
  g_bUserLeft = true;
  if (g_engine) {
    executeCommand(g_engine, 'disconnect');
  }
  // Si el motor no avisa la desconexión, se vuelve igual
  setTimeout(() => leaveToHome(''), 1500);
});

g_elPlayForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (g_szState === 'home') {
    void startGame();
  }
});

// Ctrl+W (agacharse + adelante) cierra la pestaña: pedir confirmación mientras se juega
window.addEventListener('beforeunload', (event) => {
  if (g_engine && !g_bLeaving) {
    event.preventDefault();
  }
});

// --- Cuenta (opcional)

async function refreshAccount(): Promise<void> {
  g_auth = await getAuthState();
  g_elAccountName.textContent = g_auth.logged ? g_auth.name : 'Invitado';
  g_elDiscordLogin.hidden = g_auth.logged || !g_auth.providers.discord;
  g_elDevLogin.hidden = g_auth.logged || !g_auth.providers.dev;
  g_elLogout.hidden = !g_auth.logged;
  if (!g_elNick.value && g_auth.logged) {
    g_elNick.value = sanitizeNick(g_auth.name);
  }
}

g_elDiscordLogin.addEventListener('click', startDiscordLogin);
g_elDevLogin.addEventListener('click', () => {
  const szName = prompt('Nombre de prueba (a-z, 0-9, _):')?.trim().toLowerCase();
  if (szName) {
    devLogin(szName).then(refreshAccount).catch((error: unknown) => setStatus(`Error: ${error instanceof Error ? error.message : String(error)}`, true));
  }
});
g_elLogout.addEventListener('click', () => void logout().then(refreshAccount));

// --- Inicio

localStorage.removeItem('zpl-web-id'); // id por navegador de versiones anteriores: ya no se usa
g_elNick.value = localStorage.getItem(NICK_KEY) ?? '';
const szExitMessage = sessionStorage.getItem(EXIT_MESSAGE_KEY);
if (szExitMessage) {
  sessionStorage.removeItem(EXIT_MESSAGE_KEY);
  setStatus(szExitMessage, true);
}
if (new URLSearchParams(location.search).get('login') === 'cancelado') {
  setStatus('Login cancelado.', true);
}
applyMute();
void refreshAccount();
