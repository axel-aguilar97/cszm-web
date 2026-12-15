// Textos del centro (print_center, evento "center") y barra de progreso (BarTime, evento "bar")

import { onUi } from './bridge';
import { CENTER, TEAM_CT, TEAM_T } from './cstrike';
import { parseCsColors, renderCsColors, teamTone } from './colors';
import { getGameState } from './state';

export function initCenterPrint(): void {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-center';
  document.body.appendChild(elRoot);

  onUi('center', (data) => {
    const szRaw = String(data.text ?? '').replace(/^\s+|\s+$/g, '');
    const listParts = parseCsColors(szRaw);
    const szText = listParts.map((part) => part.text).join('');
    if (!szText.trim()) {
      return;
    }
    // El mismo aviso otra vez (ej. "Estás en la zona de compra") solo renueva su tiempo
    let elLine = [...elRoot.children].find((el) => el.textContent === szText) as HTMLElement | undefined;
    if (!elLine) {
      elLine = document.createElement('div');
      elLine.className = 'ui-center-line';
      // Códigos de color como en el chat (\x03 = color del equipo propio); el borde toma el color del primer tramo
      const state = getGameState();
      const szTone = teamTone(state.players.find((player) => player.id === state.local)?.team ?? 0);
      elLine.append(...renderCsColors(szRaw, szTone));
      const first = listParts.find((part) => part.text.trim());
      elLine.dataset.first = first?.kind === 'team' ? `team-${szTone}` : first?.kind ?? 'normal';
      elRoot.appendChild(elLine);
      while (elRoot.children.length > CENTER.maxLines) {
        elRoot.firstElementChild!.remove();
      }
    }
    window.clearTimeout(Number(elLine.dataset.timer));
    elLine.classList.remove('leaving');
    const elTarget = elLine;
    elTarget.dataset.timer = String(window.setTimeout(() => {
      elTarget.classList.add('leaving');
      window.setTimeout(() => elTarget.remove(), 400);
    }, CENTER.seconds * 1000));
  });
  onUi('state', (data) => {
    elRoot.hidden = data.enabled === false;
  });
}

export function initProgressBar(): void {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-bar';
  elRoot.hidden = true;
  const elLabel = document.createElement('div');
  elLabel.className = 'ui-bar-label';
  const elTrack = document.createElement('div');
  elTrack.className = 'ui-bar-track';
  const elFill = document.createElement('div');
  elFill.className = 'ui-bar-fill';
  elTrack.appendChild(elFill);
  elRoot.append(elLabel, elTrack);
  document.body.appendChild(elRoot);

  let g_szWeapon = '';
  let g_bAlive = false;
  let g_iFrame = 0;

  function stop(): void {
    cancelAnimationFrame(g_iFrame);
    elRoot.hidden = true;
  }

  // El cliente no sabe para qué es la barra: con C4 en mano es plantar; un CT con 10 s (5 con kit) es desactivar.
  // Otras barras (plugins) van sin título.
  function guessLabel(iDuration: number): string {
    const state = getGameState();
    const iTeam = state.players.find((player) => player.id === state.local)?.team ?? 0;
    if (iTeam === TEAM_T && g_szWeapon === 'c4') {
      return 'Plantando la bomba';
    }
    if (iTeam === TEAM_CT && (iDuration === 10 || iDuration === 5)) {
      return iDuration === 5 ? 'Desactivando la bomba (con kit)' : 'Desactivando la bomba';
    }
    return '';
  }

  onUi('hud', (data) => {
    g_szWeapon = String(data.weapon ?? '').replace(/^weapon_/, '');
    g_bAlive = data.show !== false && Number(data.hp) > 0;
    if (!g_bAlive) {
      stop();
    }
  });

  onUi('state', (data) => {
    if (data.enabled === false) {
      stop();
    }
  });

  onUi('bar', (data) => {
    const iDuration = Number(data.duration) || 0;
    stop();
    if (iDuration <= 0) {
      return;
    }
    const flStart = Math.min(Math.max(Number(data.start) || 0, 0), 1);
    const szLabel = guessLabel(iDuration);
    elLabel.textContent = szLabel;
    elLabel.hidden = !szLabel;
    const flBegin = performance.now() - flStart * iDuration * 1000;
    elRoot.hidden = false;
    const tick = () => {
      const flElapsed = (performance.now() - flBegin) / 1000;
      const flPercent = Math.min(flElapsed / iDuration, 1);
      elFill.style.width = `${flPercent * 100}%`;
      elTrack.dataset.left = `${Math.max(0, iDuration - flElapsed).toFixed(1)} s`;
      if (flPercent >= 1) {
        window.setTimeout(stop, 250);
        return;
      }
      g_iFrame = requestAnimationFrame(tick);
    };
    tick();
  });
}
