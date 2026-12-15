// Barra superior: puntaje de cada equipo, mapa y tiempo de ronda. Es el widget por defecto: un mod puede
// reemplazar sus textos (ver ronda H, widgets del servidor).

import { TEAM_ORDER, TEAM_SHORT, TEAM_T } from './cstrike';
import { onGameState, type RoundState } from './state';

function formatTime(iSeconds: number): string {
  const iMinutes = Math.floor(iSeconds / 60);
  return `${iMinutes}:${String(iSeconds % 60).padStart(2, '0')}`;
}

function teamScore(round: RoundState, iTeam: number): number {
  return iTeam === TEAM_T ? round.t : round.ct;
}

export function initTopBar(): void {
  const elBar = document.createElement('div');
  elBar.className = 'ui-topbar';
  elBar.hidden = true;

  function buildTeam(iTeam: number, bLeft: boolean): { el: HTMLElement; elScore: HTMLElement } {
    const el = document.createElement('div');
    el.className = `ui-topbar-team ${bLeft ? 'left' : 'right'}`;
    el.dataset.tone = iTeam === TEAM_T ? 't' : 'ct';
    const elName = document.createElement('span');
    elName.className = 'ui-topbar-name';
    elName.textContent = TEAM_SHORT[iTeam];
    const elScore = document.createElement('span');
    elScore.className = 'ui-topbar-score';
    el.append(...(bLeft ? [elName, elScore] : [elScore, elName]));
    return { el, elScore };
  }

  const [iLeftTeam, iRightTeam] = TEAM_ORDER;
  const left = buildTeam(iLeftTeam, true);
  const right = buildTeam(iRightTeam, false);
  const elCenter = document.createElement('div');
  elCenter.className = 'ui-topbar-center';
  const elMap = document.createElement('span');
  elMap.className = 'ui-topbar-map';
  const elTime = document.createElement('span');
  elTime.className = 'ui-topbar-time';
  elCenter.append(elMap, elTime);
  elBar.append(left.el, elCenter, right.el);
  document.body.appendChild(elBar);

  onGameState((state) => {
    const round = state.round;
    elBar.hidden = !state.enabled || !round;
    if (!round) {
      return;
    }
    left.elScore.textContent = String(teamScore(round, iLeftTeam));
    right.elScore.textContent = String(teamScore(round, iRightTeam));
    elMap.textContent = round.map;
    elTime.textContent = round.timer && round.time >= 0 ? formatTime(round.time) : '—';
    elTime.classList.toggle('panic', round.timer && round.time >= 0 && round.time <= 10);
  });
}
