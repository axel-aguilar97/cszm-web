// Textos y tablas de los menús de CS 1.6 (equipo, personaje y compra). Un mod reemplaza este archivo
// (nombres de equipo, personajes, armas o precios) sin tocar los menús.
// Precios: los de ReGameDLL por defecto. El servidor cobra lo suyo; esto solo se muestra.

export const TEAM_T = 1;
export const TEAM_CT = 2;

export const TEAM_NAMES: Record<number, string> = {
  [TEAM_T]: 'Terroristas',
  [TEAM_CT]: 'Antiterroristas',
};

// joinclass 1–4 (5 = automático; en Condition Zero hay un 5.º personaje y automático pasa a 6)
export const CLASSES: Record<number, string[]> = {
  [TEAM_T]: ['Phoenix Connexion', 'Elite Crew', 'Arctic Avengers', 'Guerrilla Warfare'],
  [TEAM_CT]: ['Seal Team 6', 'GSG-9', 'SAS', 'GIGN'],
};

export const CZERO_CLASS: Record<number, string> = {
  [TEAM_T]: 'Militia',
  [TEAM_CT]: 'Spetsnaz',
};

export interface BuyItem {
  command: string; // alias que acepta el servidor (ak47, vesthelm...)
  label: string;
  price: number;
  team?: number; // solo para ese equipo
}

export interface BuyCategory {
  id: string; // como lo manda el cliente en "category"
  key: string; // tecla en el menú principal de compra
  label: string;
  items: BuyItem[];
}

export const BUY_CATEGORIES: BuyCategory[] = [
  {
    id: 'pistol', key: '1', label: 'Pistolas', items: [
      { command: 'glock', label: 'Glock 18', price: 400 },
      { command: 'usp', label: 'USP .45', price: 500 },
      { command: 'p228', label: 'P228', price: 600 },
      { command: 'deagle', label: 'Desert Eagle', price: 650 },
      { command: 'elites', label: 'Dual Elites', price: 800, team: TEAM_T },
      { command: 'fiveseven', label: 'Five-SeveN', price: 750, team: TEAM_CT },
    ],
  },
  {
    id: 'shotgun', key: '2', label: 'Escopetas', items: [
      { command: 'm3', label: 'M3 Super 90', price: 1700 },
      { command: 'xm1014', label: 'XM1014', price: 3000 },
    ],
  },
  {
    id: 'smg', key: '3', label: 'Subfusiles', items: [
      { command: 'mac10', label: 'MAC-10', price: 1400, team: TEAM_T },
      { command: 'tmp', label: 'TMP', price: 1250, team: TEAM_CT },
      { command: 'mp5', label: 'MP5 Navy', price: 1500 },
      { command: 'ump45', label: 'UMP45', price: 1700 },
      { command: 'p90', label: 'P90', price: 2350 },
    ],
  },
  {
    id: 'rifle', key: '4', label: 'Rifles', items: [
      { command: 'galil', label: 'Galil', price: 2000, team: TEAM_T },
      { command: 'famas', label: 'FAMAS', price: 2250, team: TEAM_CT },
      { command: 'ak47', label: 'AK-47', price: 2500, team: TEAM_T },
      { command: 'scout', label: 'Scout', price: 2750 },
      { command: 'm4a1', label: 'M4A1', price: 3100, team: TEAM_CT },
      { command: 'sg552', label: 'SG 552', price: 3500, team: TEAM_T },
      { command: 'aug', label: 'AUG', price: 3500, team: TEAM_CT },
      { command: 'sg550', label: 'SG 550', price: 4200, team: TEAM_CT },
      { command: 'awp', label: 'AWP', price: 4750 },
      { command: 'g3sg1', label: 'G3/SG-1', price: 5000, team: TEAM_T },
    ],
  },
  {
    id: 'machinegun', key: '5', label: 'Ametralladoras', items: [
      { command: 'm249', label: 'M249', price: 5750 },
    ],
  },
  {
    id: 'equipment', key: '8', label: 'Equipo', items: [
      { command: 'vest', label: 'Chaleco', price: 650 },
      { command: 'vesthelm', label: 'Chaleco y casco', price: 1000 },
      { command: 'flash', label: 'Granada cegadora', price: 200 },
      { command: 'hegren', label: 'Granada explosiva', price: 300 },
      { command: 'sgren', label: 'Granada de humo', price: 300 },
      { command: 'defuser', label: 'Kit de desactivación', price: 200, team: TEAM_CT },
      { command: 'nvgs', label: 'Visión nocturna', price: 1250 },
      { command: 'shield', label: 'Escudo táctico', price: 2200, team: TEAM_CT },
    ],
  },
];

// Teclas 6 y 7 del menú principal de compra
export const BUY_AMMO = [
  { key: '6', command: 'primammo', label: 'Munición principal' },
  { key: '7', command: 'secammo', label: 'Munición secundaria' },
];

// Equipos que muestran la barra superior y el scoreboard (izquierda, derecha). Para espectadores: 0 y 3.
export const TEAM_SPECTATOR = 3;
export const TEAM_ORDER = [TEAM_CT, TEAM_T];
export const TEAM_SHORT: Record<number, string> = {
  [TEAM_T]: 'T',
  [TEAM_CT]: 'CT',
};

// Columnas del scoreboard. Un mod puede apagar Dinero o sumar Vida (el servidor de CS manda el dinero
// solo de los compañeros de equipo; si no llega, la celda queda vacía).
export const SCOREBOARD = {
  showMoney: true,
  showHealth: false,
};

// Modos de espectador (g_iUser1 del cliente). ESPACIO los recorre en el servidor.
export const SPEC_MODES: Record<number, string> = {
  1: 'Persecución fija',
  2: 'Persecución libre',
  3: 'Cámara libre',
  4: 'Primera persona',
  5: 'Mapa libre',
  6: 'Mapa con persecución',
};

// Nombres para el HUD, la lista de armas y los avisos de muerte (el cliente manda "ak47", sin "weapon_").
// Los que no estén acá se muestran tal cual llegan.
export const WEAPON_NAMES: Record<string, string> = {
  p228: 'P228', glock18: 'Glock-18', glock: 'Glock-18', usp: 'USP', deagle: 'Desert Eagle', elite: 'Dual Elites',
  fiveseven: 'Five-SeveN', m3: 'M3', xm1014: 'XM1014', mac10: 'MAC-10', tmp: 'TMP', mp5navy: 'MP5', ump45: 'UMP-45',
  p90: 'P90', galil: 'Galil', famas: 'FAMAS', ak47: 'AK-47', scout: 'Scout', m4a1: 'M4A1', sg552: 'SG 552',
  aug: 'AUG', sg550: 'SG 550', awp: 'AWP', g3sg1: 'G3SG1', m249: 'M249', knife: 'Cuchillo',
  hegrenade: 'Granada', flashbang: 'Flash', smokegrenade: 'Humo', c4: 'C4', shield: 'Escudo',
  grenade: 'Granada', world: 'Mundo', worldspawn: 'Mundo', trigger_hurt: 'Mundo', teammate: 'Compañero',
};

// Tipos de munición de CS (índice del cliente) para el historial de recogidas
export const AMMO_NAMES: Record<number, string> = {
  1: '.338 Magnum', 2: '7.62 NATO', 3: '5.56 NATO (caja)', 4: '5.56 NATO', 5: 'Perdigones', 6: '.45 ACP',
  7: '5.7 mm', 8: '.50 AE', 9: '.357 SIG', 10: '9 mm', 11: 'Flash', 12: 'Granada', 13: 'Humo', 14: 'C4',
};

// Ítems del historial (nombre de sprite)
export const ITEM_NAMES: Record<string, string> = {
  item_kevlar: 'Chaleco', item_assaultsuit: 'Chaleco y casco', item_defuser: 'Kit de desactivación',
  item_nvgs: 'Visión nocturna', suit: 'Traje', item_battery: 'Chaleco', item_healthkit: 'Botiquín',
};

export const WEAPON_SLOT_NAMES = ['Principal', 'Secundaria', 'Cuchillo', 'Granadas', 'Bomba'];

export function weaponName(szName: string): string {
  return WEAPON_NAMES[szName] ?? szName;
}

// B abre la compra en la página sin esperar al servidor (si el carrito está encendido). Un mod que reemplace el
// comando "buy" con su propia tienda tiene que ponerlo en false: ahí manda lo que conteste el servidor.
export const BUY_MENU_INSTANT = true;

// MOTD con una URL (show_motd de AMXX con "http://..."): solo estos dominios se abren dentro del modal.
// El resto se muestra como enlace para abrir en otra pestaña.
export const MOTD_URL_HOSTS: string[] = [];

// Comandos que el servidor puede pedir desde botones de sus modales (canal CszmUi). Cualquier otro se rechaza:
// así un servidor no puede, por ejemplo, rebindear teclas, conectar a otro lado o cerrar el juego.
export const SERVER_COMMANDS: RegExp[] = [
  /^say(_team)? \/[A-Za-z0-9_.-]+( [A-Za-z0-9_.-]+)*$/,
  /^menuselect [0-9]$/,
  /^cszm_[a-z0-9_]+( [A-Za-z0-9_.-]+)*$/,
];

// --- Chat (ui/chat.ts)
export const CHAT = {
  lineSeconds: 10, // cuánto queda cada mensaje en pantalla
  visibleLines: 6, // líneas a la vista mientras no se escribe
  historyLines: 60, // líneas guardadas (se ven al escribir, con la rueda)
  maxLength: 127, // largo máximo de un mensaje (tope del servidor)
};

// Mensajes de jugadores que el cliente manda en partes (#Cstrike_Chat_*): prefijo en español y equipo por defecto
export const CHAT_FORMATS: Record<string, { prefix: string; team?: number; nameChange?: boolean }> = {
  '#Cstrike_Chat_CT': { prefix: '(Equipo)', team: 2 },
  '#Cstrike_Chat_T': { prefix: '(Equipo)', team: 1 },
  '#Cstrike_Chat_CT_Dead': { prefix: '*MUERTO* (Equipo)', team: 2 },
  '#Cstrike_Chat_T_Dead': { prefix: '*MUERTO* (Equipo)', team: 1 },
  '#Cstrike_Chat_Spec': { prefix: '(Espectador)', team: TEAM_SPECTATOR },
  '#Cstrike_Chat_All': { prefix: '' },
  '#Cstrike_Chat_AllDead': { prefix: '*MUERTO*' },
  '#Cstrike_Chat_AllSpec': { prefix: '*ESPECTADOR*', team: TEAM_SPECTATOR },
  '#Cstrike_Name_Change': { prefix: '', nameChange: true },
  '#Cstrike_Chat_T_Loc': { prefix: '(Equipo)', team: 1 },
  '#Cstrike_Chat_CT_Loc': { prefix: '(Equipo)', team: 2 },
};

// --- Textos del centro (ui/center.ts) y barra de progreso
// Texto al apuntar (%c del StatusText): 1 aliado, 2 enemigo, 3 rehén
export const AIM_RELATIONS: Record<number, string> = {
  1: 'Aliado',
  2: 'Enemigo',
  3: 'Rehén',
};

export const CENTER = {
  seconds: 4, // cuánto queda cada aviso
  maxLines: 3, // avisos distintos a la vez (el más viejo se va)
};
