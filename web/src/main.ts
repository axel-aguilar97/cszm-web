import './migrate'; // primero: pasa las claves zpl-* guardadas a cszm-* antes de que nada las lea
import './style.css';
import { allPackEntries, fetchCached, fetchEngineManifest, fetchManifest, pruneCache, type PackEntry } from './assetCache';
import {
  BASE_DIR, createEngine, executeCommand, getVoiceStats, isInGame, setMicAllowed, startEngine,
  type GameFile, type XashModule,
} from './engine';
import { openGameChannel, type GameChannel, type CszmNet } from './net';
import { createServerPicker } from './servers';
import {
  changeNickname, checkGuestName, devLogin, getAuthState, logout, onLoginResult, openDiscordLoginPopup, startDiscordLogin,
  type AuthState, type LoginResult,
} from './auth';
import { createOptionsPanel, loadAllSettings } from './options';
import { MIC_SETTING_ID, SETTINGS, allCommands, isBoundTo, keyNameFromKeyboard, loadBinds, settingToCommands } from './settings';
import { checkGpu, getGpuWarning, preferHighPerformanceGpu } from './gpu';
import { UI_VERSION, dispatchUiEvent, onUi } from './ui/bridge';
import { createGameModal, type ModalSpec } from './ui/modal';
import { initGameMenus } from './ui/menus';
import { initHud } from './ui/hud';
import { initMotd, motdTestText } from './ui/motd';
import { initServerUi } from './ui/server';
import { initChat } from './ui/chat';
import { initAimInfo } from './ui/aim';
import { initCenterPrint, initProgressBar } from './ui/center';
import { initScoreboard } from './ui/scoreboard';
import { initSpectatorPanel } from './ui/spectator';
import { initTopBar } from './ui/topbar';

// El motor necesita una IP:puerto de destino; cualquiera sirve porque el DataChannel lleva todo al proxy.
const GAME_SERVER_ADDRESS = '10.27.0.1:27015';

// Archivos del motor (dist/engine/manifest.json) que no van al FS del motor: los carga el navegador
const ENGINE_LOADER_FILES = ['xash.js', 'xash.wasm'];

// Config que la página escribe en el FS del motor y ejecuta al arrancar: nombre, opciones y conexión
const STARTUP_CFG = 'cszmweb.cfg';

const NICK_KEY = 'cszm-nick';
const MUTE_KEY = 'cszm-muted';
const EXIT_MESSAGE_KEY = 'cszm-exit-message';
const MAX_LOG_LINES = 400;
// Tiempo máximo para volver a entrar después de un cambio de mapa (descarga de recursos incluida)
const CHANGELEVEL_TIMEOUT_MS = 90000;
// Respaldo si llega un mensaje de kick o ban pero no la desconexión
const SERVER_ERROR_EXIT_MS = 3000;
// Al entrar con la cuenta en partida: cuánto sigue abierto el canal del invitado (el último paquete del motor)
const ACCOUNT_SWITCH_CLOSE_MS = 1000;

// ?dev: herramientas de depuración (consola del motor, log con F1, objeto cszm en DevTools).
// ?dev=2 además prende el log de desarrollo del motor (imprime errores GL en cada frame: más lento).
// Solo en el servidor de desarrollo (npm run dev): en el sitio publicado ?dev no abre la consola a nadie.
const g_szDevParam = import.meta.env.DEV ? new URLSearchParams(location.search).get('dev') : null;
const g_bDebug = g_szDevParam !== null;

const g_elCanvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
const g_elHome = document.querySelector<HTMLElement>('#home')!;
const g_elPlayForm = document.querySelector<HTMLFormElement>('#play-form')!;
const g_elNick = document.querySelector<HTMLInputElement>('#nick')!;
const g_elNickAccount = document.querySelector<HTMLParagraphElement>('#nick-account')!;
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
const g_elGpuWarning = document.querySelector<HTMLParagraphElement>('#gpu-warning')!;
const g_elMenuGuest = document.querySelector<HTMLElement>('#menu-guest')!;
const g_elMenuGuestText = document.querySelector<HTMLParagraphElement>('#menu-guest-text')!;
const g_elMenuDiscordLogin = document.querySelector<HTMLButtonElement>('#menu-discord-login')!;
const g_elMenuDevLogin = document.querySelector<HTMLButtonElement>('#menu-dev-login')!;
const g_elServerList = document.querySelector<HTMLDivElement>('#server-list')!;
const g_elInvite = document.querySelector<HTMLButtonElement>('#invite')!;
const g_elServerMessage = document.querySelector<HTMLParagraphElement>('#server-message')!;
const g_elAccessHint = document.querySelector<HTMLParagraphElement>('#access-hint')!;

type PageState = 'home' | 'loading' | 'playing';

let g_szState: PageState = 'home';
// A dónde va el teclado en el motor: game, message (chat), console o menu (cszm_web: evento "keydest")
let g_szKeyDest = 'game';
let g_listLogLines: string[] = [];
let g_engine: XashModule | null = null;
let g_channel: GameChannel | null = null;
let g_bMicAllowed = false;
let g_bMuted = localStorage.getItem(MUTE_KEY) === '1';
let g_bLeaving = false;
let g_bUserLeft = false; // salió con "Salir al inicio": sin mensaje
let g_szLastServerMessage = '';
let g_auth: AuthState | null = null;
let g_iChangeLevelTimer = 0;
let g_bAccountReconnecting = false; // inició sesión en partida: reconectando con la cuenta
let g_szServerId = ''; // servidor de la partida (elegido en el inicio)

// El motor habla siempre con este objeto y este con el canal actual: al iniciar sesión en partida se abre
// un canal nuevo (el proxy toma la cuenta de la cookie al crearlo) y se cambia sin reiniciar el motor.
const g_net: CszmNet = {
  send: (iSocket, bufData, iAddr, iPort) => g_channel ? g_channel.net.send(iSocket, bufData, iAddr, iPort) : -1,
  recv: (iSocket) => g_channel ? g_channel.net.recv(iSocket) : null,
};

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

// Nombre con el que se entra: el nickname de la cuenta (proxy/nickname.go) o, si es invitado, el del cuadro de texto
function getPlayName(): string {
  if (g_auth?.logged) {
    return sanitizeNick(g_auth.nickname || g_auth.name);
  }
  return sanitizeNick(g_elNick.value);
}

function buildStartupConfig(szNick: string): string {
  const { values, binds } = loadAllSettings();
  const listLines = [
    '// Generado por la página (cszm-web) en cada arranque',
    `name "${szNick}"`,
    ...allCommands(values, binds),
    ...volumeCommands(),
    `connect ${GAME_SERVER_ADDRESS}`,
  ];
  return listLines.join('\n') + '\n';
}

interface Downloads {
  files: GameFile[];
  engineVersions: Record<string, string>; // xash.js / xash.wasm -> hash (para ?v=)
}

// Base para todos + paquete propio del mod del servidor elegido + sus mapas
async function downloadAll(szMod: string): Promise<Downloads> {
  const [manifest, engineManifest] = await Promise.all([fetchManifest(), fetchEngineManifest()]);
  const modPacks = manifest.mods?.[szMod];
  if (!modPacks) {
    throw new Error(`Faltan los recursos del mod "${szMod}" (¿corriste tools/pack_assets.py?)`);
  }
  const listJobs: Array<{ url: string; path: string; size: number }> = [];
  const listKeepUrls: string[] = [];
  const engineVersions: Record<string, string> = {};

  for (const entry of engineManifest.files) {
    if (ENGINE_LOADER_FILES.includes(entry.file)) {
      engineVersions[entry.file] = entry.hash;
    } else {
      listJobs.push({ url: `/engine/${entry.file}?v=${entry.hash}`, path: `${BASE_DIR}/${entry.file}`, size: entry.size });
    }
  }
  const addPacks = (szGame: string, listPacks: PackEntry[]) => {
    for (const pack of listPacks) {
      listJobs.push({ url: `/packs/${pack.file}?v=${pack.hash}`, path: `${BASE_DIR}/${szGame}/${pack.file}`, size: pack.size });
    }
  };
  addPacks('valve', manifest.valve);
  addPacks('cstrike', manifest.cstrike);
  addPacks('cstrike', modPacks.packs);
  addPacks('cstrike', modPacks.maps.map((szMap) => {
    const entry = manifest.maps[szMap];
    if (!entry) {
      throw new Error(`Falta el mapa ${szMap} del mod ${szMod} (¿corriste tools/pack_assets.py?)`);
    }
    return entry;
  }));
  for (const loose of manifest.loose) {
    listJobs.push({ url: `/packs/${loose.file}?v=${loose.hash}`, path: `${BASE_DIR}/${loose.file}`, size: loose.size });
  }

  // Todos los tamaños vienen del manifest: lo descargado nunca pasa del total
  const iTotalBytes = listJobs.reduce((iSum, job) => iSum + job.size, 0) || 1;
  const listLoaded = new Array<number>(listJobs.length).fill(0);
  const updateProgress = () => {
    const iLoaded = Math.min(iTotalBytes, listLoaded.reduce((iSum, iValue) => iSum + iValue, 0));
    g_elProgress.value = iLoaded / iTotalBytes;
    setStatus(`Descargando recursos… ${(iLoaded / 1048576).toFixed(1)} / ${(iTotalBytes / 1048576).toFixed(1)} MB`);
  };

  const listFiles = await Promise.all(
    listJobs.map(async (job, iIndex) => {
      const bufData = await fetchCached(job.url, job.size, (iLoaded) => {
        listLoaded[iIndex] = iLoaded;
        updateProgress();
      });
      return { path: job.path, data: bufData } satisfies GameFile;
    }),
  );
  // Con todo bajado, lo que quedó de versiones anteriores ya no sirve (lo de otros mods se conserva)
  listKeepUrls.push(...listJobs.map((job) => job.url));
  listKeepUrls.push(...allPackEntries(manifest).map((pack) => `/packs/${pack.file}?v=${pack.hash}`));
  void pruneCache(listKeepUrls).then((iDeleted) => {
    if (iDeleted) {
      appendLog(`[web] caché: ${iDeleted} archivos de versiones anteriores borrados`, false);
    }
  }).catch((error) => appendLog(`[web] caché: no se pudo limpiar: ${getErrorText(error)}`, true));
  return { files: listFiles, engineVersions };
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
  const stats = (engine as unknown as { cszmFrameStats?: { listWork: number[]; iLoops: number } }).cszmFrameStats;
  if (!stats) {
    return { error: 'sin datos (motor sin bucle cszmWebWaitFrame)' };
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

// --- Eventos del motor (cszm_web.c)

// Motivos conocidos del servidor, en español
const SERVER_MESSAGES: Array<[RegExp, string]> = [
  [/You are banned!?/i, 'Estás baneado de este servidor.'],
  [/Kicked and banned/i, 'Te echaron y te banearon.'],
  [/Kicked with message:?\s*(.*)/i, 'Te echaron: $1'],
  [/^Kicked$/i, 'Te echaron del servidor.'],
  [/You were kicked from the game with message:?\s*"?([^"]*)"?/i, 'Te echaron: $1'],
  [/You were kicked from the game/i, 'Te echaron del servidor.'],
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
    case 'changelevel':
      showChangeLevel();
      break;
    case 'active':
      window.clearTimeout(g_iChangeLevelTimer);
      g_bAccountReconnecting = false;
      if (g_szState !== 'playing') {
        g_szState = 'playing';
        document.body.classList.add('playing');
        g_elHome.hidden = true;
        g_elCanvas.focus();
      }
      break;
    case 'error':
      g_szLastServerMessage = cleanServerMessage(szText);
      // En partida, un mensaje del servidor es un kick o un ban. Si el aviso de desconexión se pierde,
      // el motor se entera recién por timeout (~60 s): se vuelve al inicio igual a los pocos segundos.
      if (g_szState !== 'home') {
        window.setTimeout(() => leaveToHome(g_szLastServerMessage), SERVER_ERROR_EXIT_MS);
      }
      break;
    case 'disconnected':
      if (g_szState !== 'home') {
        leaveToHome(g_bUserLeft ? '' : g_szLastServerMessage || 'Se perdió la conexión con el servidor.');
      }
      break;
    case 'menu':
      openGameMenu();
      break;
    case 'keydest':
      g_szKeyDest = szText;
      break;
    case 'chat':
      if (g_szState === 'playing' && !isMenuOpen()) {
        g_chat.open(szText);
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
      }
      break;
    case 'ui':
      if (!dispatchUiEvent(szText)) {
        appendLog(`[ui] evento ilegible: ${szText.slice(0, 120)}`, true);
      }
      break;
  }
}

// Cambio de mapa: el motor se reconecta solo. La pantalla de inicio tapa el motor hasta el próximo "active";
// si no vuelve a entrar a tiempo, se vuelve al inicio.
function showChangeLevel(): void {
  showReconnecting('Cambiando de mapa…', 'No se pudo volver a entrar después del cambio de mapa.');
}

// Tapa el motor mientras se reconecta (cambio de mapa o entrada con la cuenta) hasta el próximo "active"
function showReconnecting(szText: string, szTimeoutMessage: string): void {
  g_serverUi.clear();
  g_chat.clear();
  if (g_szState !== 'playing') {
    return;
  }
  g_szState = 'loading';
  document.body.classList.remove('playing');
  if (g_options.isOpen()) {
    g_options.close();
  }
  g_elGameMenu.hidden = true;
  g_modal.close();
  updateMenuClass();
  if (document.pointerLockElement) {
    document.exitPointerLock();
  }
  g_elPlayForm.hidden = true;
  g_elProgress.hidden = true;
  g_elHome.hidden = false;
  setStatus(szText);
  window.clearTimeout(g_iChangeLevelTimer);
  g_iChangeLevelTimer = window.setTimeout(() => leaveToHome(szTimeoutMessage), CHANGELEVEL_TIMEOUT_MS);
}

// Volver al inicio: se recarga la página (el motor no se puede reiniciar en caliente). Los recursos quedan en caché.
function leaveToHome(szMessage: string): void {
  g_serverUi.clear();
  g_chat.clear();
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
  const server = g_servers.getSelected();
  if (!server?.online) {
    setStatus(server ? 'Ese servidor está fuera de línea: elegí otro.' : 'Elegí un servidor.', true);
    return;
  }
  g_szServerId = server.id;
  const szNick = getPlayName();
  const bGuest = !g_auth?.logged;
  if (bGuest) {
    g_elNick.value = szNick;
    localStorage.setItem(NICK_KEY, szNick);
    // Un invitado no puede usar el nickname de una cuenta: se avisa antes de descargar nada
    const szTaken = await checkGuestName(szNick);
    if (szTaken) {
      setStatus(szTaken, true);
      // "Jugar" ya pasó a pantalla completa: se vuelve para corregir el nombre
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      }
      g_elNick.focus();
      return;
    }
  }

  g_szState = 'loading';
  g_servers.setLocked(true);
  updatePlayButton();
  g_elNick.disabled = true;
  g_elProgress.hidden = false;
  try {
    setStatus('Descargando recursos…');
    const { files: listFiles, engineVersions } = await downloadAll(server.mod);

    setStatus('Conectando con el servidor…');
    g_channel = await openGameChannel('/rtc', g_szServerId, szNick, (szLine) => appendLog(szLine, false));
    listFiles.push({ path: `${BASE_DIR}/cstrike/${STARTUP_CFG}`, data: new TextEncoder().encode(buildStartupConfig(szNick)) });

    setStatus('Iniciando el juego…');
    g_engine = await createEngine(g_elCanvas, listFiles, engineVersions, appendLog, g_net, onEngineEvent);
    const engine = g_engine;
    if (g_bDebug) {
      // depuración desde DevTools: cszm.cmd('status'), cszm.stats(), cszm.frameStats(), cszm.voiceStats()
      (window as unknown as { cszm: unknown }).cszm = {
        engine,
        cmd: (szCommand: string) => executeCommand(engine, szCommand),
        stats: () => g_channel?.stats(),
        frameStats: (iSeconds = 10) => measureFrames(engine, iSeconds),
        voiceStats: () => getVoiceStats(engine),
        modalTest: openTestModal,
        motdTest: (szText: string) => dispatchUiEvent(motdTestText(szText)),
      };
    }

    setMicAllowed(engine, g_bMicAllowed);
    startEngine(engine, buildArgs());
    setStatus('Entrando al servidor…');
  } catch (error) {
    const szMessage = error instanceof Error ? error.message : String(error);
    appendLog(`[web] ${szMessage}`, true);
    setStatus(`No se pudo entrar: ${szMessage}`, true);
    // Si el canal ya estaba abierto (falló el motor), cerrarlo: si no, el proxy guarda el lugar hasta 2 minutos
    g_channel?.close();
    g_channel = null;
    g_szState = 'home';
    g_servers.setLocked(false);
    updatePlayButton();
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
  getAccount: () => (g_auth?.logged && g_auth.nicknames
    ? { nickname: g_auth.nickname ?? '', nextChange: g_auth.nicknameNextChange ?? '' }
    : null),
  onChangeNickname: async (szNickname) => {
    const result = await changeNickname(szNickname);
    if (result.ok) {
      await refreshAccount();
      // En partida el nombre cambia en el acto: el servidor (cszm_nick) lo relee de la cuenta
      sendCommands([`name "${getPlayName()}"`]);
    }
    return result;
  },
  onClose: () => {
    // En partida, cerrar Opciones vuelve al menú (salvo que se esté volviendo al juego)
    if (g_szState === 'playing' && !g_bResuming) {
      openGameMenu();
    }
    updateMenuClass();
  },
});

// --- Capa de UI del juego (ventanas de equipo, compra, MOTD...: ver ui/)

const g_modal = createGameModal({
  onOpen: () => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  },
  onClose: (bResume) => {
    if (!bResume || g_szState !== 'playing' || isMenuOpen()) {
      return;
    }
    g_elCanvas.focus();
    // Elegir con tecla o clic es un gesto del usuario: se puede volver a capturar el puntero en el acto
    g_elCanvas.requestPointerLock?.()?.catch(() => { /* sin puntero: el clic en el juego lo vuelve a pedir */ });
  },
});

const g_menus = initGameMenus(g_modal, (szCommand) => sendCommands([szCommand]));
initMotd(g_modal);
const g_serverUi = initServerUi(g_modal, (szCommand) => sendCommands([szCommand]), (szText) => appendLog(szText, true));
initTopBar();
initScoreboard();
initSpectatorPanel();
initHud();
initCenterPrint();
initProgressBar();
initAimInfo();
// El chat abierto suelta el puntero (cámara quieta, se puede ir al historial y bajar con la rueda) como los
// menús del juego; al cerrarlo (Enter, Escape o clic afuera: gestos del usuario) se vuelve a capturar
const g_chat = initChat((szCommand) => sendCommands([szCommand]), () => {
  if (g_szState !== 'playing' || isMenuOpen() || g_modal.isOpen()) {
    return;
  }
  g_elCanvas.focus();
  g_elCanvas.requestPointerLock?.()?.catch(() => { /* sin puntero: el clic en el juego lo vuelve a pedir */ });
});

onUi('ready', (data) => {
  appendLog(`[ui] capa de UI del cliente, versión ${String(data.version)}`, false);
  if (data.version !== UI_VERSION) {
    appendLog(`[ui] la página espera la versión ${UI_VERSION}: recompilar el cliente o actualizar la página`, true);
  }
});

// Solo con ?dev: cszm.modalTest() muestra un modal de ejemplo (prueba de teclas, puntero y estilos)
function openTestModal(): void {
  const echo = (szText: string) => () => sendCommands([`echo "[cszm-web] modal: ${szText}"`]);
  const spec: ModalSpec = {
    id: 'test',
    title: 'Elegí tu equipo',
    options: [
      { key: '1', label: 'Terroristas', detail: '3 jugadores · 2 rondas', tone: 't', onSelect: echo('terroristas') },
      { key: '2', label: 'Antiterroristas', detail: '4 jugadores · 1 ronda', tone: 'ct', onSelect: echo('antiterroristas') },
    ],
    columns: 2,
    actions: [
      { key: '3', label: 'Lista de prueba', onSelect: () => g_modal.open({
        id: 'test',
        title: 'Pistolas',
        badge: '$3.300',
        badgeTone: 'money',
        layout: 'list',
        options: [
          { key: '1', label: 'USP', detail: '$500', onSelect: echo('usp') },
          { key: '2', label: 'Glock', detail: '$400', onSelect: echo('glock') },
          { key: '3', label: 'Desert Eagle', detail: '$650', onSelect: echo('deagle') },
          { key: '4', label: 'Dual Elites', detail: '$800', disabled: true, onSelect: echo('elites') },
        ],
        actions: [{ key: '0', label: 'Volver', onSelect: openTestModal }],
      }) },
      { key: '5', label: 'Automático', onSelect: echo('automatico') },
      { key: '6', label: 'Espectador', onSelect: echo('espectador') },
      { key: '0', label: 'Cancelar', onSelect: echo('cancelar') },
    ],
  };
  g_modal.open(spec);
}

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
  updateGuestBox();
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

// Con una ventana de la página abierta (menús del juego, menú de ESC, Opciones) el puntero queda libre y la
// cámara quieta. El motor cree que sigue en juego y SDL (Emscripten) deja pedido el pointer lock para el próximo
// clic o tecla en cualquier parte de la página: esos pedidos se ignoran hasta que se cierre la ventana. Al cerrarla
// la página vuelve a pedir el puntero ella misma (resumeGame, onClose del modal).
function isPageUiOpen(): boolean {
  return g_szState === 'playing' && (isMenuOpen() || g_modal.isOpen() || g_chat.isOpen());
}

g_elCanvas.requestPointerLock = function (this: HTMLCanvasElement, options?: PointerLockOptions) {
  if (isPageUiOpen()) {
    return Promise.resolve();
  }
  return HTMLCanvasElement.prototype.requestPointerLock.call(this, options);
} as typeof g_elCanvas.requestPointerLock;

// Sin el puntero capturado, SDL (Emscripten) manda la posición absoluta del mouse en el canvas y el motor, que
// sigue en juego, la toma como movimiento: la mira salta hacia donde quedó el puntero al abrir un menú. En partida
// el mouse solo mueve la cámara con el puntero capturado: el resto de los movimientos no llegan al motor.
window.addEventListener('mousemove', (event) => {
  if (g_szState === 'playing' && document.pointerLockElement !== g_elCanvas) {
    event.stopImmediatePropagation();
  }
}, true);

// Perder el puntero en partida sin un menú del juego (compra, equipo, chat) = el jugador apretó Escape
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement || g_szState !== 'playing' || isMenuOpen() || g_modal.isOpen() || g_chat.isOpen() || !g_engine) {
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
  await enterFullscreen();
}

// Tiene que llamarse dentro de un gesto del usuario (clic o tecla). Si el navegador la rechaza, se juega en ventana.
async function enterFullscreen(): Promise<void> {
  if (document.fullscreenElement) {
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
    executeCommand(g_engine, `echo "[cszm-web] Microfono ${bEnabled ? 'activado (hablar con K)' : 'desactivado'}"`);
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
  // Escribiendo en el chat: las teclas son del campo (Enter manda, Escape cierra); nada llega al juego
  if (g_chat.isOpen() && event.type === 'keydown') {
    event.stopImmediatePropagation();
    if (event.code === 'Escape') {
      event.preventDefault();
      g_chat.close();
    }
    return;
  }
  // Soltar una tecla siempre llega al motor durante la partida: si se mantenía W (u otra) al abrirse una ventana
  // o el menú, el motor tiene que enterarse de que se soltó; si no, el jugador sigue caminando solo
  if (event.type === 'keyup' && g_szState === 'playing') {
    return;
  }
  // Ventana del juego abierta (y no el menú de la página encima): sus teclas 0–9 y Escape, nada llega al juego
  if (g_szState === 'playing' && !isMenuOpen() && g_modal.handleKey(event)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  // Tecla de compra: el menú se abre ya en la página; la tecla sigue hasta el motor (el servidor recibe "buy").
  // No mientras se escribe en el chat o la consola del motor: ahí la B es una letra
  if (event.type === 'keydown' && !event.repeat && g_szState === 'playing' && !isMenuOpen() && g_szKeyDest === 'game' && !g_chat.isOpen()
    && isBoundTo(loadBinds(), 'buy', keyNameFromKeyboard(event))) {
    g_menus.openBuyNow();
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
    // Al entrar al servidor se juega en pantalla completa (el clic en "Jugar" es el gesto que la permite)
    void enterFullscreen();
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
  // Con cuenta se juega con su nickname (se cambia en Opciones > Cuenta); el cuadro de texto es para invitados
  g_elNick.hidden = g_auth.logged;
  g_elNickAccount.hidden = !g_auth.logged;
  if (g_auth.logged) {
    g_elNickAccount.replaceChildren('Jugás como ', Object.assign(document.createElement('strong'), { textContent: getPlayName() }));
    g_elNickAccount.title = g_auth.nicknames ? 'Tu nombre se cambia en Opciones > Cuenta' : '';
  }
  updateGuestBox();
  // Texto del inicio según quién puede jugar (proxy/access.go)
  const szMode = g_auth.access?.mode ?? 'public';
  g_elAccessHint.textContent = szMode === 'public'
    ? 'Podés jugar como invitado. Con Discord tus datos quedan asociados a tu cuenta.'
    : szMode === 'accounts'
      ? 'Para jugar, iniciá sesión con Discord: tu progreso queda asociado a tu cuenta.'
      : 'Por ahora el sitio es privado: solo pueden jugar las cuentas invitadas.';
  // Sitio privado (proxy/access.go): sin acceso no se baja nada ni se juega; el motivo queda en el inicio
  const szDenied = getAccessDenied();
  if (g_szState === 'home') {
    if (szDenied) {
      setStatus(szDenied);
      g_elStatus.dataset.access = '1';
    } else if (g_elStatus.dataset.access) {
      setStatus(''); // ya tiene acceso (inició sesión): sacar el aviso
      g_elStatus.dataset.access = '';
    }
  }
  updatePlayButton();
}

// Bloque "Jugás como invitado" del menú en partida (solo si hay algún login disponible)
function updateGuestBox(szError = ''): void {
  const bGuest = g_auth !== null && !g_auth.logged && (g_auth.providers.discord || g_auth.providers.dev);
  g_elMenuGuest.hidden = !bGuest;
  if (!bGuest || !g_auth) {
    return;
  }
  g_elMenuDiscordLogin.hidden = !g_auth.providers.discord;
  g_elMenuDevLogin.hidden = !g_auth.providers.dev;
  g_elMenuGuestText.classList.toggle('error', Boolean(szError));
  g_elMenuGuestText.textContent = szError || (g_auth.providers.discord
    ? 'Iniciá sesión con Discord para jugar con tu cuenta y guardar tu progreso. No vas a perder la partida.'
    : 'Entrá con una cuenta de prueba para jugar con tu cuenta.');
}

function getErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Discord en una ventana emergente: la partida sigue. Si el navegador la bloquea: en el inicio se va a Discord
// en la misma pestaña; en partida se avisa (irse cortaría la partida).
function loginWithDiscord(): void {
  if (openDiscordLoginPopup()) {
    if (g_szState === 'playing') {
      updateGuestBox();
      g_elMenuGuestText.textContent = 'Completá el inicio de sesión en la ventana de Discord.';
    }
    return;
  }
  if (g_szState === 'home') {
    startDiscordLogin();
  } else {
    updateGuestBox('El navegador bloqueó la ventana de Discord: permití ventanas emergentes para este sitio y volvé a intentar.');
  }
}

async function loginWithDev(): Promise<void> {
  const szName = prompt('Nombre de prueba (a-z, 0-9, _):')?.trim().toLowerCase();
  if (!szName) {
    return;
  }
  try {
    await devLogin(szName);
    await onLoggedIn();
  } catch (error) {
    if (g_szState === 'playing') {
      updateGuestBox(`Error: ${getErrorText(error)}`);
    } else {
      setStatus(`Error: ${getErrorText(error)}`, true);
    }
  }
}

async function onLoginDone(result: LoginResult): Promise<void> {
  if (!result.ok) {
    if (g_szState === 'playing') {
      updateGuestBox(result.message || 'No se pudo iniciar sesión.');
    } else if (g_szState === 'home') {
      setStatus(result.message || 'No se pudo iniciar sesión.', true);
    }
    return;
  }
  await onLoggedIn();
}

// Sesión nueva: en partida se vuelve a entrar con la cuenta (el authid pasa de GUEST_<n> a DISCORD_<id>)
async function onLoggedIn(): Promise<void> {
  await refreshAccount();
  if (g_auth?.logged && g_szState === 'playing') {
    await reconnectWithAccount();
  }
}

// Canal nuevo con la cookie de la sesión, cambio en caliente y "reconnect" del motor. El canal viejo se cierra
// después: el proxy libera el lugar del invitado en el servidor.
async function reconnectWithAccount(): Promise<void> {
  const engine = g_engine;
  const channelOld = g_channel;
  if (!engine || !channelOld || g_bAccountReconnecting) {
    return;
  }
  g_bAccountReconnecting = true;
  showReconnecting(`Entrando con tu cuenta${g_auth?.name ? ` (${g_auth.name})` : ''}…`, 'No se pudo volver a entrar con tu cuenta.');
  try {
    const channelNew = await openGameChannel('/rtc', g_szServerId, getPlayName(), (szLine) => appendLog(szLine, false));
    g_channel = channelNew;
    // Con la cuenta se entra con su nickname
    executeCommand(engine, `name "${getPlayName()}"`);
    executeCommand(engine, 'reconnect');
    window.setTimeout(() => channelOld.close(), ACCOUNT_SWITCH_CLOSE_MS);
  } catch (error) {
    leaveToHome(`No se pudo entrar con tu cuenta: ${getErrorText(error)}`);
  }
}

onLoginResult((result) => void onLoginDone(result));
g_elDiscordLogin.addEventListener('click', loginWithDiscord);
g_elDevLogin.addEventListener('click', () => void loginWithDev());
g_elMenuDiscordLogin.addEventListener('click', loginWithDiscord);
g_elMenuDevLogin.addEventListener('click', () => void loginWithDev());
g_elLogout.addEventListener('click', () => void logout().then(refreshAccount));

// --- Inicio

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

// Aceleración de hardware: avisar si se dibuja por software; sin WebGL 2 no se puede jugar
preferHighPerformanceGpu(g_elCanvas);
const g_gpuStatus = checkGpu();
const g_szGpuWarning = getGpuWarning(g_gpuStatus);
if (g_szGpuWarning) {
  g_elGpuWarning.textContent = g_szGpuWarning;
  g_elGpuWarning.hidden = false;
  appendLog(`[web] GPU: ${g_gpuStatus.kind === 'no-webgl2' ? 'sin WebGL 2' : g_gpuStatus.szRenderer}`, true);
}

// Jugar: solo en el inicio, con WebGL 2 y un servidor en línea elegido
function getAccessDenied(): string {
  return g_auth?.access?.denied ?? '';
}

function updatePlayButton(): void {
  const server = g_servers.getSelected();
  g_elPlay.disabled = g_szState !== 'home' || g_gpuStatus.kind === 'no-webgl2' || !server?.online || getAccessDenied() !== '';
}

const g_servers = createServerPicker(g_elServerList, g_elInvite, g_elServerMessage, updatePlayButton);
updatePlayButton();
