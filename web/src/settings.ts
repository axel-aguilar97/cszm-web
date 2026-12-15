// Opciones del juego que maneja la página (no el menú del motor).
// Se guardan en localStorage y se aplican al motor como comandos de consola: al arrancar y en cada cambio.

export type SectionId = 'mouse' | 'video' | 'sonido' | 'voz' | 'mira' | 'hud' | 'red' | 'teclas' | 'cuenta';

export const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'mouse', label: 'Mouse' },
  { id: 'video', label: 'Video' },
  { id: 'sonido', label: 'Sonido' },
  { id: 'voz', label: 'Voz' },
  { id: 'mira', label: 'Mira' },
  { id: 'hud', label: 'Armas y HUD' },
  { id: 'red', label: 'Conexión' },
  { id: 'teclas', label: 'Teclas' },
  { id: 'cuenta', label: 'Cuenta' }, // solo con sesión iniciada (nickname de la cuenta)
];

interface BaseDef {
  id: string;
  section: SectionId;
  label: string;
}

export interface RangeDef extends BaseDef {
  kind: 'range';
  min: number;
  max: number;
  step: number;
  def: number;
  toCommands(flValue: number): string[];
}

export interface ToggleDef extends BaseDef {
  kind: 'toggle';
  def: boolean;
  toCommands(bValue: boolean): string[];
}

export interface SelectDef extends BaseDef {
  kind: 'select';
  options: Array<{ value: string; label: string }>;
  def: string;
  toCommands(szValue: string): string[];
}

export type SettingDef = RangeDef | ToggleDef | SelectDef;
export type SettingValue = number | boolean | string;

const cvar = (szName: string) => (value: SettingValue) => [`${szName} "${value}"`];
const cvarBool = (szName: string) => (bValue: boolean) => [`${szName} ${bValue ? 1 : 0}`];

// El navegador dibuja como mucho una vez por refresco de la pantalla: "sin límite" = los Hz del monitor.
// Por encima de 200 el motor necesita fps_override 1 (si no, recorta a 200).
function fpsCommands(szValue: string): string[] {
  if (szValue === 'max') {
    return ['fps_override 1', 'fps_max 1000'];
  }
  return [`fps_override ${Number(szValue) > 200 ? 1 : 0}`, `fps_max ${szValue}`];
}

// Conexión: cl_cmdrate / cl_updaterate / rate. El servidor permite hasta 101 actualizaciones y 100000 de rate.
const NETWORK_PRESETS: Record<string, [number, number, number]> = {
  buena: [100, 100, 100000],
  normal: [60, 60, 30000],
  mala: [30, 30, 15000],
};

function networkCommands(szValue: string): string[] {
  const [iCmdRate, iUpdateRate, iRate] = NETWORK_PRESETS[szValue] ?? NETWORK_PRESETS.buena;
  return [`cl_cmdrate ${iCmdRate}`, `cl_updaterate ${iUpdateRate}`, `rate ${iRate}`];
}

// El micrófono es especial (permiso del navegador): main.ts lo maneja con su id
export const MIC_SETTING_ID = 'mic';

export const SETTINGS: SettingDef[] = [
  // Mouse
  { id: 'sensitivity', section: 'mouse', label: 'Sensibilidad', kind: 'range', min: 0.5, max: 10, step: 0.1, def: 3, toCommands: cvar('sensitivity') },
  { id: 'zoomRatio', section: 'mouse', label: 'Sensibilidad con mira telescópica', kind: 'range', min: 0.2, max: 2, step: 0.05, def: 1.2, toCommands: cvar('zoom_sensitivity_ratio') },
  { id: 'invertMouse', section: 'mouse', label: 'Invertir mouse', kind: 'toggle', def: false, toCommands: (bValue) => [`m_pitch ${bValue ? -0.022 : 0.022}`] },
  { id: 'rawInput', section: 'mouse', label: 'Entrada directa (sin aceleración del sistema)', kind: 'toggle', def: true, toCommands: cvarBool('m_rawinput') },
  { id: 'mouseFilter', section: 'mouse', label: 'Suavizar movimiento', kind: 'toggle', def: false, toCommands: cvarBool('look_filter') },
  // Video
  { id: 'gamma', section: 'video', label: 'Gamma', kind: 'range', min: 1.8, max: 3, step: 0.1, def: 2.5, toCommands: cvar('gamma') },
  { id: 'brightness', section: 'video', label: 'Brillo', kind: 'range', min: 0, max: 2, step: 0.1, def: 0, toCommands: cvar('brightness') },
  {
    id: 'fpsMax', section: 'video', label: 'Límite de FPS', kind: 'select', def: 'max',
    options: [
      { value: 'max', label: 'Sin límite (según la pantalla)' },
      { value: '60', label: '60' },
      { value: '100', label: '100' },
      { value: '144', label: '144' },
      { value: '240', label: '240' },
    ],
    toCommands: fpsCommands,
  },
  {
    id: 'sceneScale', section: 'video', label: 'Escala de resolución (menos = más rápido)', kind: 'select', def: '1',
    options: [
      { value: '1', label: '100 %' },
      { value: '0.85', label: '85 %' },
      { value: '0.75', label: '75 %' },
      { value: '0.5', label: '50 %' },
    ],
    toCommands: cvar('r_scene_scale'),
  },
  {
    id: 'anisotropy', section: 'video', label: 'Filtrado de texturas', kind: 'select', def: '8',
    options: [
      { value: '1', label: 'Básico' },
      { value: '4', label: 'Anisotrópico 4x' },
      { value: '8', label: 'Anisotrópico 8x' },
      { value: '16', label: 'Anisotrópico 16x' },
    ],
    toCommands: cvar('gl_anisotropy'),
  },
  { id: 'textureNearest', section: 'video', label: 'Texturas pixeladas (estilo clásico)', kind: 'toggle', def: false, toCommands: cvarBool('gl_texture_nearest') },
  {
    id: 'decals', section: 'video', label: 'Marcas de disparos y sangre', kind: 'select', def: '300',
    options: [
      { value: '50', label: 'Pocas' },
      { value: '150', label: 'Normal' },
      { value: '300', label: 'Muchas' },
    ],
    toCommands: (szValue) => [`r_decals ${szValue}`, `mp_decals ${szValue}`],
  },
  { id: 'dynamicLights', section: 'video', label: 'Luces dinámicas', kind: 'toggle', def: true, toCommands: cvarBool('r_dynamic') },
  { id: 'shadows', section: 'video', label: 'Sombras de los jugadores', kind: 'toggle', def: true, toCommands: cvarBool('cl_shadows') },
  { id: 'weather', section: 'video', label: 'Clima (lluvia y nieve del mapa)', kind: 'toggle', def: true, toCommands: cvarBool('cl_weather') },
  {
    id: 'impactFx', section: 'video', label: 'Chispas y polvo de los impactos', kind: 'toggle', def: true,
    toCommands: (bValue) => [`cl_weapon_sparks ${bValue ? 1 : 0}`, `cl_weapon_wallpuff ${bValue ? 1 : 0}`],
  },
  { id: 'showFps', section: 'video', label: 'Mostrar FPS', kind: 'toggle', def: false, toCommands: cvarBool('cl_showfps') },
  { id: 'netGraph', section: 'video', label: 'Mostrar gráfico de red', kind: 'toggle', def: false, toCommands: cvarBool('net_graph') },
  // Sonido
  { id: 'volume', section: 'sonido', label: 'Volumen general', kind: 'range', min: 0, max: 1, step: 0.01, def: 0.7, toCommands: cvar('volume') },
  { id: 'music', section: 'sonido', label: 'Música', kind: 'range', min: 0, max: 1, step: 0.01, def: 0.5, toCommands: cvar('MP3Volume') },
  { id: 'ambient', section: 'sonido', label: 'Sonidos ambientales (agua, viento)', kind: 'range', min: 0, max: 1, step: 0.01, def: 0.3, toCommands: cvar('ambient_level') },
  { id: 'muteLoseFocus', section: 'sonido', label: 'Silenciar al cambiar de pestaña o ventana', kind: 'toggle', def: true, toCommands: cvarBool('snd_mute_losefocus') },
  // Voz
  { id: MIC_SETTING_ID, section: 'voz', label: 'Usar micrófono (hablar con K, activar/desactivar con F2)', kind: 'toggle', def: false, toCommands: () => [] },
  { id: 'voiceEnable', section: 'voz', label: 'Escuchar a los demás', kind: 'toggle', def: true, toCommands: cvarBool('voice_enable') },
  { id: 'voiceTransmit', section: 'voz', label: 'Volumen de mi micrófono', kind: 'range', min: 0, max: 2, step: 0.1, def: 1, toCommands: cvar('voice_transmit_scale') },
  { id: 'voiceScale', section: 'voz', label: 'Volumen de las voces', kind: 'range', min: 0, max: 2, step: 0.1, def: 1, toCommands: cvar('voice_scale') },
  // Mira
  {
    id: 'crosshairColor', section: 'mira', label: 'Color', kind: 'select', def: '50 250 50',
    options: [
      { value: '50 250 50', label: 'Verde' },
      { value: '250 50 50', label: 'Rojo' },
      { value: '50 50 250', label: 'Azul' },
      { value: '250 250 50', label: 'Amarillo' },
      { value: '50 250 250', label: 'Celeste' },
      { value: '250 250 250', label: 'Blanco' },
    ],
    toCommands: cvar('cl_crosshair_color'),
  },
  {
    id: 'crosshairSize', section: 'mira', label: 'Tamaño', kind: 'select', def: 'auto',
    options: [
      { value: 'auto', label: 'Automático' },
      { value: 'small', label: 'Chica' },
      { value: 'medium', label: 'Mediana' },
      { value: 'large', label: 'Grande' },
    ],
    toCommands: cvar('cl_crosshair_size'),
  },
  { id: 'crosshairTranslucent', section: 'mira', label: 'Translúcida', kind: 'toggle', def: true, toCommands: cvarBool('cl_crosshair_translucent') },
  { id: 'crosshairDynamic', section: 'mira', label: 'Dinámica (se abre al moverse y disparar)', kind: 'toggle', def: true, toCommands: cvarBool('cl_dynamiccrosshair') },
  // Armas y HUD
  { id: 'rightHand', section: 'hud', label: 'Arma en la mano derecha', kind: 'toggle', def: true, toCommands: cvarBool('cl_righthand') },
  { id: 'centerId', section: 'hud', label: 'Nombre del jugador apuntado en el centro', kind: 'toggle', def: false, toCommands: cvarBool('hud_centerid') },
  { id: 'fastSwitch', section: 'hud', label: 'Cambio rápido de arma (sin confirmar con clic)', kind: 'toggle', def: true, toCommands: cvarBool('hud_fastswitch') },
  { id: 'viewBob', section: 'hud', label: 'Balanceo de la vista al caminar', kind: 'toggle', def: true, toCommands: cvarBool('cl_viewbob') },
  { id: 'deathNoticeTime', section: 'hud', label: 'Segundos que se ven las muertes', kind: 'range', min: 2, max: 15, step: 1, def: 6, toCommands: cvar('hud_deathnotice_time') },
  { id: 'scoreMoney', section: 'hud', label: 'Dinero en la tabla de puntos', kind: 'toggle', def: true, toCommands: cvarBool('scoreboard_showmoney') },
  { id: 'scoreHealth', section: 'hud', label: 'Vida en la tabla de puntos', kind: 'toggle', def: true, toCommands: cvarBool('scoreboard_showhealth') },
  { id: 'scoreOnDeath', section: 'hud', label: 'Mostrar la tabla de puntos al morir', kind: 'toggle', def: false, toCommands: cvarBool('cl_show_scoreboard_on_death') },
  { id: 'minModels', section: 'hud', label: 'Modelos de jugador simples', kind: 'toggle', def: false, toCommands: cvarBool('cl_minmodels') },
  // HUD de la página (no son variables del motor)
  {
    id: 'hudColor', section: 'hud', label: 'Color del HUD', kind: 'select', def: '#f0a830',
    options: [
      { value: '#f0a830', label: 'Ámbar' },
      { value: '#5fbf7a', label: 'Verde' },
      { value: '#6ba7e0', label: 'Celeste' },
      { value: '#e0756b', label: 'Rojo' },
      { value: '#b48ce6', label: 'Violeta' },
      { value: '#e8e8e8', label: 'Blanco' },
    ],
    toCommands: () => [],
  },
  { id: 'hudScale', section: 'hud', label: 'Tamaño del HUD', kind: 'range', min: 0.7, max: 1.6, step: 0.1, def: 1, toCommands: () => [] },
  { id: 'hudOpacity', section: 'hud', label: 'Fondo del HUD (opacidad)', kind: 'range', min: 0, max: 1, step: 0.05, def: 0.7, toCommands: () => [] },
  // Conexión
  {
    id: 'network', section: 'red', label: 'Calidad de la conexión', kind: 'select', def: 'buena',
    options: [
      { value: 'buena', label: 'Buena (fibra, cable)' },
      { value: 'normal', label: 'Normal' },
      { value: 'mala', label: 'Mala (datos móviles, wifi débil)' },
    ],
    toCommands: networkCommands,
  },
];

// Teclas: comando del juego -> tecla por defecto (nombres de tecla del motor). Para sumar un bind alcanza con agregar
// una línea: a quien ya tenía teclas guardadas le llega con su tecla por defecto solo si la tiene libre (loadBinds).
export interface KeyAction {
  command: string;
  label: string;
  def: string;
}

export const KEY_ACTIONS: KeyAction[] = [
  { command: '+forward', label: 'Adelante', def: 'w' },
  { command: '+back', label: 'Atrás', def: 's' },
  { command: '+moveleft', label: 'Izquierda', def: 'a' },
  { command: '+moveright', label: 'Derecha', def: 'd' },
  { command: '+jump', label: 'Saltar', def: 'SPACE' },
  { command: '+duck', label: 'Agacharse', def: 'CTRL' },
  { command: '+speed', label: 'Caminar', def: 'SHIFT' },
  { command: '+attack', label: 'Disparar', def: 'MOUSE1' },
  { command: '+attack2', label: 'Disparo secundario', def: 'MOUSE2' },
  { command: '+reload', label: 'Recargar', def: 'r' },
  { command: '+use', label: 'Usar', def: 'e' },
  { command: 'lastinv', label: 'Arma anterior', def: 'q' },
  { command: 'drop', label: 'Tirar arma', def: 'g' },
  { command: 'buy', label: 'Menú de compra', def: 'b' },
  { command: 'chooseteam', label: 'Elegir equipo', def: 'm' },
  { command: 'impulse 100', label: 'Linterna', def: 'f' },
  { command: 'impulse 201', label: 'Spray', def: 't' },
  { command: 'nightvision', label: 'Visión nocturna', def: 'n' },
  { command: '+showscores', label: 'Tabla de puntos', def: 'TAB' },
  { command: 'messagemode', label: 'Chat general', def: 'y' },
  { command: 'messagemode2', label: 'Chat de equipo', def: 'u' },
  { command: '+voicerecord', label: 'Hablar (voz)', def: 'k' },
  { command: 'slot1', label: 'Arma principal', def: '1' },
  { command: 'slot2', label: 'Pistola', def: '2' },
  { command: 'slot3', label: 'Cuchillo', def: '3' },
  { command: 'slot4', label: 'Granadas', def: '4' },
  { command: 'slot5', label: 'Bomba', def: '5' },
  { command: 'invprev', label: 'Arma anterior en la lista', def: 'MWHEELUP' },
  { command: 'invnext', label: 'Arma siguiente en la lista', def: 'MWHEELDOWN' },
  { command: 'radio1', label: 'Radio: órdenes', def: 'z' },
  { command: 'radio2', label: 'Radio: grupo', def: 'x' },
  { command: 'radio3', label: 'Radio: respuestas', def: 'c' },
  // Comandos de los plugins y mods (menús de texto de AMXX). El servidor decide quién puede usarlos.
  { command: 'amxmodmenu', label: 'Menú de administrador', def: 'p' },
];

const STORAGE_KEY = 'cszm-settings';
const KEYS_STORAGE_KEY = 'cszm-keys';

export type SettingsValues = Record<string, SettingValue>;
export const BIND_SLOTS = 2; // teclas por acción: principal y secundaria
export type KeyBinds = Record<string, string[]>; // comando -> [principal, secundaria] ('' = sin tecla)

export function getDefaultValues(): SettingsValues {
  return Object.fromEntries(SETTINGS.map((setting) => [setting.id, setting.def]));
}

export function loadValues(): SettingsValues {
  const values = getDefaultValues();
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as SettingsValues;
    for (const setting of SETTINGS) {
      const value = stored[setting.id];
      if (setting.kind === 'range' && typeof value === 'number' && value >= setting.min && value <= setting.max) {
        values[setting.id] = value;
      } else if (setting.kind === 'toggle' && typeof value === 'boolean') {
        values[setting.id] = value;
      } else if (setting.kind === 'select' && typeof value === 'string' && setting.options.some((option) => option.value === value)) {
        values[setting.id] = value;
      }
    }
  } catch {
    // valores guardados rotos: quedan los de fábrica
  }
  return values;
}

export function saveValues(values: SettingsValues): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT));
}

// Para lo que dibuja la página (HUD, scoreboard): avisa cada vez que se guardan las opciones
const SETTINGS_EVENT = 'cszm-settings';

export function onSettingsChange(listener: (values: SettingsValues) => void): void {
  window.addEventListener(SETTINGS_EVENT, () => listener(loadValues()));
}

export function getDefaultBinds(): KeyBinds {
  return Object.fromEntries(KEY_ACTIONS.map((action) => [action.command, [action.def, '']]));
}

function isValidBindKey(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || isValidKeyName(value));
}

export function loadBinds(): KeyBinds {
  const binds = getDefaultBinds();
  try {
    const szStored = localStorage.getItem(KEYS_STORAGE_KEY);
    const stored = JSON.parse(szStored ?? '{}') as Record<string, unknown>;
    for (const action of KEY_ACTIONS) {
      const value = stored[action.command];
      if (isValidBindKey(value)) {
        binds[action.command] = [value, '']; // formato anterior: una sola tecla
      } else if (Array.isArray(value)) {
        binds[action.command] = Array.from({ length: BIND_SLOTS }, (_, iSlot) => (isValidBindKey(value[iSlot]) ? value[iSlot] : ''));
      }
    }
    // Acciones agregadas después de que el jugador guardó sus teclas: su tecla por defecto solo si nadie la usa
    if (szStored) {
      const setUsed = new Set(KEY_ACTIONS.filter((action) => action.command in stored).flatMap((action) => binds[action.command]));
      for (const action of KEY_ACTIONS) {
        if (!(action.command in stored) && setUsed.has(action.def)) {
          binds[action.command] = ['', ''];
        }
      }
    }
  } catch {
    // ídem
  }
  return binds;
}

// ¿La tecla del motor está asignada a esta acción (en cualquiera de sus lugares)?
export function isBoundTo(binds: KeyBinds, szCommand: string, szKey: string | null): boolean {
  return !!szKey && (binds[szCommand] ?? []).includes(szKey);
}

export function saveBinds(binds: KeyBinds): void {
  localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(binds));
}

export function settingToCommands(setting: SettingDef, value: SettingValue): string[] {
  switch (setting.kind) {
    case 'range':
      return setting.toCommands(Number(value));
    case 'toggle':
      return setting.toCommands(Boolean(value));
    case 'select':
      return setting.toCommands(String(value));
  }
}

export function bindCommand(szKey: string, szCommand: string): string {
  return `bind "${szKey}" "${szCommand}"`;
}

// Todos los comandos para dejar el motor como dicen las opciones guardadas
export function allCommands(values: SettingsValues, binds: KeyBinds): string[] {
  const listCommands: string[] = [];
  for (const setting of SETTINGS) {
    listCommands.push(...settingToCommands(setting, values[setting.id]));
  }
  for (const action of KEY_ACTIONS) {
    for (const szKey of binds[action.command] ?? []) {
      if (szKey) {
        listCommands.push(bindCommand(szKey, action.command));
      }
    }
  }
  return listCommands;
}

// --- Nombres de teclas del motor (Xash3D) a partir de eventos del navegador

const CODE_TO_KEY: Record<string, string> = {
  Space: 'SPACE', ControlLeft: 'CTRL', ControlRight: 'CTRL', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT',
  AltLeft: 'ALT', AltRight: 'ALT', Tab: 'TAB', Enter: 'ENTER', Backspace: 'BACKSPACE',
  ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW', ArrowLeft: 'LEFTARROW', ArrowRight: 'RIGHTARROW',
  Insert: 'INS', Delete: 'DEL', Home: 'HOME', End: 'END', PageUp: 'PGUP', PageDown: 'PGDN',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: 'SEMICOLON',
  Quote: "'", Comma: ',', Period: '.', Slash: '/',
};

export function keyNameFromKeyboard(event: KeyboardEvent): string | null {
  const szCode = event.code;
  if (/^Key[A-Z]$/.test(szCode)) {
    return szCode.slice(3).toLowerCase();
  }
  if (/^Digit[0-9]$/.test(szCode)) {
    return szCode.slice(5);
  }
  if (/^F([1-9]|1[0-2])$/.test(szCode)) {
    return szCode;
  }
  return CODE_TO_KEY[szCode] ?? null;
}

export function keyNameFromMouse(iButton: number): string | null {
  return ['MOUSE1', 'MOUSE3', 'MOUSE2', 'MOUSE4', 'MOUSE5'][iButton] ?? null;
}

export function keyNameFromWheel(event: WheelEvent): string {
  return event.deltaY < 0 ? 'MWHEELUP' : 'MWHEELDOWN';
}

function isValidKeyName(szKey: string): boolean {
  return /^[a-z0-9]$/.test(szKey)
    || /^F([1-9]|1[0-2])$/.test(szKey)
    || /^MOUSE[1-5]$/.test(szKey)
    || szKey === 'MWHEELUP' || szKey === 'MWHEELDOWN'
    || Object.values(CODE_TO_KEY).includes(szKey);
}

const KEY_LABELS: Record<string, string> = {
  MOUSE1: 'Clic izquierdo', MOUSE2: 'Clic derecho', MOUSE3: 'Clic de la rueda', MOUSE4: 'Botón 4 del mouse', MOUSE5: 'Botón 5 del mouse',
  MWHEELUP: 'Rueda arriba', MWHEELDOWN: 'Rueda abajo', SPACE: 'Espacio', CTRL: 'Ctrl', SHIFT: 'Shift', ALT: 'Alt',
  TAB: 'Tab', ENTER: 'Enter', BACKSPACE: 'Retroceso', UPARROW: '↑', DOWNARROW: '↓', LEFTARROW: '←', RIGHTARROW: '→',
  SEMICOLON: ';', INS: 'Insert', DEL: 'Supr', PGUP: 'RePág', PGDN: 'AvPág',
};

export function keyLabel(szKey: string): string {
  if (!szKey) {
    return '—';
  }
  return KEY_LABELS[szKey] ?? szKey.toUpperCase();
}
