// Estado de partida que manda el cliente (eventos "players" y "round", ver cszm_web_ui.cpp).
// La barra superior y el scoreboard se suscriben y se redibujan cuando cambia.

import { onUi } from './bridge';

export interface PlayerState {
  id: number;
  name: string;
  team: number; // 1 T, 2 CT, 3 espectador, 0 sin equipo
  frags: number;
  deaths: number;
  ping: number;
  dead: boolean;
  bomb: boolean;
  kit: boolean;
  vip: boolean;
  money: number; // -1: desconocido
  health: number; // -1: desconocido
}

export interface RoundState {
  time: number; // segundos que quedan; -1 sin reloj (antes del primer RoundTime o con la bomba plantada)
  timer: boolean;
  t: number;
  ct: number;
  map: string;
  server: string;
  intermission: boolean;
}

export interface GameState {
  enabled: boolean; // cszm_webui en el cliente
  players: PlayerState[];
  local: number;
  round: RoundState | null;
}

const g_state: GameState = { enabled: true, players: [], local: 0, round: null };
const g_listListeners: Array<(state: GameState) => void> = [];

function notify(): void {
  for (const listener of g_listListeners) {
    listener(g_state);
  }
}

export function onGameState(listener: (state: GameState) => void): void {
  g_listListeners.push(listener);
}

export function getGameState(): GameState {
  return g_state;
}

onUi('players', (data) => {
  g_state.players = Array.isArray(data.list) ? (data.list as PlayerState[]) : [];
  g_state.local = Number(data.local) || 0;
  notify();
});

onUi('round', (data) => {
  g_state.round = data as unknown as RoundState;
  notify();
});

onUi('state', (data) => {
  g_state.enabled = data.enabled === true;
  if (!g_state.enabled) {
    g_state.round = null;
  }
  notify();
});
