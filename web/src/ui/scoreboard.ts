// Scoreboard (Tab): encabezado con el servidor, una tabla por equipo y los espectadores abajo.
// Cuándo se ve lo decide el cliente con las reglas de siempre (Tab, intermedio, al morir): evento "scores".

import { onUi } from './bridge';
import { SCOREBOARD, TEAM_CT, TEAM_NAMES, TEAM_ORDER, TEAM_T } from './cstrike';
import { loadValues, onSettingsChange } from '../settings';
import { getGameState, onGameState, type GameState, type PlayerState } from './state';

function sortPlayers(listPlayers: PlayerState[]): PlayerState[] {
  return [...listPlayers].sort((a, b) => b.frags - a.frags || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

// Bomba y kit solo se ven en los compañeros de equipo (o siendo espectador), como en el CS original:
// ReGameDLL manda la marca a todos y si no, un CT sabría quién lleva la bomba.
function playerStatus(player: PlayerState, iLocalTeam: number): string {
  const bTeamInfo = player.team === iLocalTeam || (iLocalTeam !== TEAM_T && iLocalTeam !== TEAM_CT);
  if (player.dead) return 'Muerto';
  if (player.bomb && bTeamInfo) return 'Bomba';
  if (player.vip) return 'VIP';
  if (player.kit && bTeamInfo) return 'Kit';
  return '';
}

function cell(szTag: 'td' | 'th', szText: string, szClass = ''): HTMLTableCellElement {
  const el = document.createElement(szTag);
  el.textContent = szText;
  if (szClass) {
    el.className = szClass;
  }
  return el;
}

export function initScoreboard(): void {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-scoreboard';
  elRoot.hidden = true;
  document.body.appendChild(elRoot);

  let g_bShow = false;
  // Columnas: el mod decide si existen (SCOREBOARD) y el jugador si las ve (Opciones → Armas y HUD)
  let g_bMoney = false;
  let g_bHealth = false;
  function readColumns(): void {
    const values = loadValues();
    g_bMoney = SCOREBOARD.showMoney && values.scoreMoney !== false;
    g_bHealth = SCOREBOARD.showHealth && values.scoreHealth !== false;
  }
  readColumns();
  onSettingsChange(() => {
    readColumns();
    render(getGameState());
  });

  function buildTeam(state: GameState, iTeam: number): HTMLElement {
    const listPlayers = sortPlayers(state.players.filter((player) => player.team === iTeam));
    const iLocalTeam = state.players.find((player) => player.id === state.local)?.team ?? 0;
    const elTeam = document.createElement('section');
    elTeam.className = 'ui-sb-team';
    elTeam.dataset.tone = iTeam === TEAM_T ? 't' : 'ct';

    const elHead = document.createElement('header');
    const elName = document.createElement('span');
    elName.className = 'ui-sb-team-name';
    elName.textContent = TEAM_NAMES[iTeam];
    const elCount = document.createElement('span');
    elCount.className = 'ui-sb-team-count';
    elCount.textContent = `${listPlayers.length} ${listPlayers.length === 1 ? 'jugador' : 'jugadores'}`;
    const elScore = document.createElement('span');
    elScore.className = 'ui-sb-team-score';
    elScore.textContent = String(state.round ? (iTeam === TEAM_T ? state.round.t : state.round.ct) : 0);
    elHead.append(elName, elCount, elScore);

    const elTable = document.createElement('table');
    const elHeadRow = document.createElement('tr');
    elHeadRow.append(cell('th', 'Jugador', 'name'), cell('th', ''));
    if (g_bHealth) elHeadRow.appendChild(cell('th', 'Vida', 'num'));
    if (g_bMoney) elHeadRow.appendChild(cell('th', 'Dinero', 'num'));
    elHeadRow.append(cell('th', 'K', 'num'), cell('th', 'M', 'num'), cell('th', 'Ping', 'num'));
    const elThead = document.createElement('thead');
    elThead.appendChild(elHeadRow);
    const elBody = document.createElement('tbody');
    for (const player of listPlayers) {
      const elRow = document.createElement('tr');
      elRow.classList.toggle('dead', player.dead);
      elRow.classList.toggle('local', player.id === state.local);
      elRow.append(cell('td', player.name, 'name'), cell('td', playerStatus(player, iLocalTeam), 'status'));
      if (g_bHealth) elRow.appendChild(cell('td', player.health >= 0 && !player.dead ? String(player.health) : '', 'num'));
      if (g_bMoney) elRow.appendChild(cell('td', player.money >= 0 ? `$${player.money}` : '', 'num money'));
      elRow.append(cell('td', String(player.frags), 'num'), cell('td', String(player.deaths), 'num'), cell('td', String(player.ping), 'num ping'));
      elBody.appendChild(elRow);
    }
    elTable.append(elThead, elBody);
    elTeam.append(elHead, elTable);
    return elTeam;
  }

  function render(state: GameState): void {
    elRoot.hidden = !g_bShow || !state.enabled;
    if (elRoot.hidden) {
      return;
    }
    const elCard = document.createElement('div');
    elCard.className = 'ui-sb-card';

    const elHeader = document.createElement('header');
    elHeader.className = 'ui-sb-header';
    const elServer = document.createElement('span');
    elServer.className = 'ui-sb-server';
    elServer.textContent = state.round?.server || 'Counter-Strike-Zombies: Web';
    const elMap = document.createElement('span');
    elMap.className = 'ui-sb-map';
    elMap.textContent = state.round?.map ?? '';
    elHeader.append(elServer, elMap);

    const elTeams = document.createElement('div');
    elTeams.className = 'ui-sb-teams';
    for (const iTeam of TEAM_ORDER) {
      elTeams.appendChild(buildTeam(state, iTeam));
    }

    const listSpectators = state.players.filter((player) => player.team !== TEAM_T && player.team !== TEAM_CT);
    elCard.append(elHeader, elTeams);
    if (listSpectators.length) {
      const elSpec = document.createElement('p');
      elSpec.className = 'ui-sb-spectators';
      elSpec.textContent = `Espectadores: ${listSpectators.map((player) => player.name).join(', ')}`;
      elCard.appendChild(elSpec);
    }
    elRoot.replaceChildren(elCard);
  }

  onUi('scores', (data) => {
    g_bShow = data.show === true;
    render(getGameState());
  });
  onGameState((state) => {
    if (g_bShow) {
      render(state);
    } else if (!elRoot.hidden) {
      elRoot.hidden = true;
    }
  });
}
