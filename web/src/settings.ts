// Opciones del juego que maneja la página (no el menú del motor).
// Se guardan en localStorage y se aplican al motor como comandos de consola: al arrancar y en cada cambio.

export type SectionId = 'mouse' | 'video' | 'sonido' | 'voz' | 'mira' | 'hud' | 'teclas';

export const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'mouse', label: 'Mouse' },
  { id: 'video', label: 'Video' },
  { id: 'sonido', label: 'Sonido' },
  { id: 'voz', label: 'Voz' },
  { id: 'mira', label: 'Mira' },
  { id: 'hud', label: 'Armas y HUD' },
  { id: 'teclas', label: 'Teclas' },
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

// El micrófono es especial (permiso del navegador): main.ts lo maneja con su id
export const MIC_SETTING_ID = 'mic';

export const SETTINGS: SettingDef[] = [
  // Mouse
  { id: 'sensitivity', section: 'mouse', label: 'Sensibilidad', kind: 'range', min: 0.5, max: 10, step: 0.1, def: 3, toCommands: cvar('sensitivity') },
  { id: 'zoomRatio', section: 'mouse', label: 'Sensibilidad con mira telescópica', kind: 'range', min: 0.2, max: 2, step: 0.05, def: 1.2, toCommands: cvar('zoom_sensitivity_ratio') },
  { id: 'invertMouse', section: 'mouse', label: 'Invertir mouse', kind: 'toggle', def: false, toCommands: (bValue) => [`m_pitch ${bValue ? -0.022 : 0.022}`] },
  { id: 'mouseFilter', section: 'mouse', label: 'Suavizar movimiento', kind: 'toggle', def: false, toCommands: cvarBool('m_filter') },
  // Video
  { id: 'gamma', section: 'video', label: 'Gamma', kind: 'range', min: 1.8, max: 3, step: 0.1, def: 2.5, toCommands: cvar('gamma') },
  { id: 'brightness', section: 'video', label: 'Brillo', kind: 'range', min: 0, max: 2, step: 0.1, def: 0, toCommands: cvar('brightness') },
  {
    id: 'fpsMax', section: 'video', label: 'Límite de FPS', kind: 'select', def: '100',
    options: [
      { value: '60', label: '60' },
      { value: '100', label: '100' },
      { value: '144', label: '144' },
      { value: '240', label: '240' },
    ],
    toCommands: cvar('fps_max'),
  },
  { id: 'showFps', section: 'video', label: 'Mostrar FPS', kind: 'toggle', def: false, toCommands: cvarBool('cl_showfps') },
  { id: 'netGraph', section: 'video', label: 'Mostrar gráfico de red', kind: 'toggle', def: false, toCommands: cvarBool('net_graph') },
  // Sonido
  { id: 'volume', section: 'sonido', label: 'Volumen general', kind: 'range', min: 0, max: 1, step: 0.05, def: 0.7, toCommands: cvar('volume') },
  { id: 'music', section: 'sonido', label: 'Música', kind: 'range', min: 0, max: 1, step: 0.05, def: 0.5, toCommands: cvar('MP3Volume') },
  // Voz
  { id: MIC_SETTING_ID, section: 'voz', label: 'Usar micrófono (hablar con K, activar/desactivar con F2)', kind: 'toggle', def: false, toCommands: () => [] },
  { id: 'voiceEnable', section: 'voz', label: 'Escuchar a los demás', kind: 'toggle', def: true, toCommands: cvarBool('voice_enable') },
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
  { id: 'minModels', section: 'hud', label: 'Modelos de jugador simples', kind: 'toggle', def: false, toCommands: cvarBool('cl_minmodels') },
];

// Teclas: comando del juego -> tecla por defecto (nombres de tecla del motor)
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
];

const STORAGE_KEY = 'zpl-settings';
const KEYS_STORAGE_KEY = 'zpl-keys';

export type SettingsValues = Record<string, SettingValue>;
export type KeyBinds = Record<string, string>; // comando -> tecla ('' = sin tecla)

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
}

export function getDefaultBinds(): KeyBinds {
  return Object.fromEntries(KEY_ACTIONS.map((action) => [action.command, action.def]));
}

export function loadBinds(): KeyBinds {
  const binds = getDefaultBinds();
  try {
    const stored = JSON.parse(localStorage.getItem(KEYS_STORAGE_KEY) ?? '{}') as KeyBinds;
    for (const action of KEY_ACTIONS) {
      const szKey = stored[action.command];
      if (typeof szKey === 'string' && (szKey === '' || isValidKeyName(szKey))) {
        binds[action.command] = szKey;
      }
    }
  } catch {
    // ídem
  }
  return binds;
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
    if (binds[action.command]) {
      listCommands.push(bindCommand(binds[action.command], action.command));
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
