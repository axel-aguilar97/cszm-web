import './style.css';
import { fetchCached, fetchManifest, type PackEntry } from './assetCache';
import { BASE_DIR, createEngine, executeCommand, getVoiceStats, setMicAllowed, startEngine, type GameFile, type XashModule } from './engine';
import { openGameChannel, type GameChannel } from './net';
import { devLogin, getAuthState, logout, startDiscordLogin } from './auth';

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

const MAX_LOG_LINES = 400;

const g_elCanvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
const g_elOverlay = document.querySelector<HTMLDivElement>('#overlay')!;
const g_elStatus = document.querySelector<HTMLParagraphElement>('#status')!;
const g_elProgress = document.querySelector<HTMLProgressElement>('#progress')!;
const g_elPlay = document.querySelector<HTMLButtonElement>('#play')!;
const g_elLog = document.querySelector<HTMLPreElement>('#log')!;
const g_elAccount = document.querySelector<HTMLDivElement>('#account')!;
const g_elAccountName = document.querySelector<HTMLParagraphElement>('#account-name')!;
const g_elDiscordLogin = document.querySelector<HTMLButtonElement>('#discord-login')!;
const g_elDevLogin = document.querySelector<HTMLFormElement>('#dev-login')!;
const g_elDevName = document.querySelector<HTMLInputElement>('#dev-name')!;
const g_elLogout = document.querySelector<HTMLButtonElement>('#logout')!;
const g_elMic = document.querySelector<HTMLInputElement>('#mic')!;

const MIC_PREF_KEY = 'zpl-mic';
let g_bMicAllowed = false;

let g_listLogLines: string[] = [];
let g_engine: XashModule | null = null;
let g_channel: GameChannel | null = null;

function appendLog(szLine: string, bError: boolean): void {
  (bError ? console.warn : console.log)(szLine);
  g_listLogLines.push(szLine);
  if (g_listLogLines.length > MAX_LOG_LINES) {
    g_listLogLines = g_listLogLines.slice(-MAX_LOG_LINES);
  }
  g_elLog.textContent = g_listLogLines.join('\n');
  g_elLog.scrollTop = g_elLog.scrollHeight;
}

function setStatus(szText: string): void {
  g_elStatus.textContent = szText;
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

  const listResults = await Promise.all(
    listJobs.map(async (job, iIndex) => {
      const bufData = await fetchCached(job.url, job.size, (iLoaded) => {
        listLoaded[iIndex] = iLoaded;
        updateProgress();
      }, job.persistent);
      return { path: job.path, data: bufData } satisfies GameFile;
    }),
  );
  return listResults;
}

function buildArgs(): string[] {
  const params = new URLSearchParams(location.search);
  // Idioma del menú: español por defecto (content/cstrike/resource/mainui_spanish.txt); ?lang=english para el original
  const szLanguage = params.get('lang') === 'english' ? 'english' : 'spanish';
  const listArgs = ['-game', 'cstrike', '-console', '-windowed', '-language', szLanguage];
  // ?dev: log de desarrollo del motor (imprime errores GL en cada frame: más lento)
  if (params.has('dev')) {
    listArgs.push('-dev', '1');
  }
  if (g_channel && !params.has('noconnect')) {
    listArgs.push('+connect', GAME_SERVER_ADDRESS);
  }
  listArgs.push('-width', String(window.innerWidth), '-height', String(window.innerHeight));
  // Argumentos extra desde la URL para pruebas: ?args=+connect%20zpl
  const szExtra = params.get('args');
  if (szExtra) {
    listArgs.push(...szExtra.split(' ').filter(Boolean));
  }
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

async function onPlayClick(): Promise<void> {
  g_elPlay.disabled = true;
  try {
    setStatus('Descargando recursos…');
    const listFiles = await downloadAll();

    if (!new URLSearchParams(location.search).has('offline')) {
      setStatus('Conectando con el servidor…');
      g_channel = await openGameChannel('/rtc', (szLine) => appendLog(szLine, false));
    }

    setStatus('Iniciando motor…');
    g_engine = await createEngine(g_elCanvas, listFiles, appendLog, g_channel?.net);
    // depuración desde DevTools: zpl.cmd('status'), zpl.stats()
    const engine = g_engine;
    (window as unknown as { zpl: unknown }).zpl = {
      engine,
      cmd: (szCommand: string) => executeCommand(engine, szCommand),
      stats: () => g_channel?.stats(),
      // Tiempo de trabajo del motor por vuelta del bucle (ms) y vueltas por segundo
      frameStats: (iSeconds = 10) => measureFrames(engine, iSeconds),
      // Voz: paquetes enviados, muestras recibidas, micrófono abierto
      voiceStats: () => getVoiceStats(engine),
    };

    setMicAllowed(engine, g_bMicAllowed);

    g_elOverlay.classList.add('hidden');
    g_elCanvas.focus();
    startEngine(g_engine, buildArgs());
  } catch (error) {
    const szMessage = error instanceof Error ? error.message : String(error);
    appendLog(`[shell] ${szMessage}`, true);
    setStatus(`Error: ${szMessage}`);
    g_elPlay.disabled = false;
  }
}

// Ctrl+W (agacharse + adelante) cierra la pestaña: pedir confirmación mientras se juega
window.addEventListener('beforeunload', (event) => {
  if (g_engine) {
    event.preventDefault();
  }
});

// Micrófono: el permiso se pide solo por acción del jugador (casilla o F2), nunca al conectar.
// Con permiso, el motor abre la captura y se habla con la tecla de voz del juego (K por defecto).
async function setMicEnabled(bEnabled: boolean): Promise<void> {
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
  g_elMic.checked = bEnabled;
  localStorage.setItem(MIC_PREF_KEY, bEnabled ? '1' : '0');
  if (g_engine) {
    setMicAllowed(g_engine, bEnabled);
    executeCommand(g_engine, `echo "[ZPL Web] Microfono ${bEnabled ? 'activado (hablar con K)' : 'desactivado'}"`);
  }
}

g_elMic.addEventListener('change', () => void setMicEnabled(g_elMic.checked));
// La preferencia guardada solo marca la casilla si el permiso ya fue concedido (no dispara el pedido)
if (localStorage.getItem(MIC_PREF_KEY) === '1') {
  void navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((status) => {
    if (status.state === 'granted') {
      g_bMicAllowed = true;
      g_elMic.checked = true;
    }
  }).catch(() => undefined);
}

// F1 muestra/oculta el log del motor; F2 activa/desactiva el micrófono
window.addEventListener('keydown', (event) => {
  if (event.key === 'F2') {
    void setMicEnabled(!g_bMicAllowed);
    event.preventDefault();
  }
  if (event.key === 'F1') {
    g_elLog.classList.toggle('hidden');
    event.preventDefault();
  }
});

// Login: sin sesión no se puede jugar online (el proxy rechaza /rtc). ?offline no necesita cuenta.
async function refreshAccount(): Promise<void> {
  const auth = await getAuthState();
  const bOffline = new URLSearchParams(location.search).has('offline');
  const bCanPlay = !auth.required || auth.logged || bOffline;

  g_elAccount.hidden = !auth.required;
  g_elAccountName.textContent = auth.logged ? `Conectado como ${auth.name}` : 'Iniciá sesión para jugar.';
  g_elDiscordLogin.hidden = auth.logged || !auth.providers.discord;
  g_elDevLogin.hidden = auth.logged || !auth.providers.dev;
  g_elLogout.hidden = !auth.logged;
  g_elPlay.hidden = !bCanPlay;
  if (auth.required && !auth.logged && !auth.providers.discord && !auth.providers.dev) {
    g_elAccountName.textContent = 'El login no está configurado en el servidor (faltan los datos de Discord).';
  }
  if (new URLSearchParams(location.search).get('login') === 'cancelado') {
    setStatus('Login cancelado.');
  }
}

g_elDiscordLogin.addEventListener('click', startDiscordLogin);
g_elDevLogin.addEventListener('submit', (event) => {
  event.preventDefault();
  devLogin(g_elDevName.value.trim().toLowerCase())
    .then(refreshAccount)
    .catch((error: unknown) => setStatus(`Error: ${error instanceof Error ? error.message : String(error)}`));
});
g_elLogout.addEventListener('click', () => void logout().then(refreshAccount));
g_elPlay.addEventListener('click', () => void onPlayClick());
void refreshAccount();
