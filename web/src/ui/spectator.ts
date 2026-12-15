// Panel de espectador abajo al centro: nombre del observado en el color de su equipo, barra de vida con %
// y el modo actual. Puntaje y tiempo ya están en la barra superior. Evento "spec" de cszm_web_ui.cpp.

import { onUi } from './bridge';
import { SPEC_MODES, TEAM_CT, TEAM_T } from './cstrike';
import { onGameState } from './state';

interface SpecState {
  mode: number; // 0: jugando
  target: number;
  name?: string;
  team?: number;
  health?: number;
}

export function initSpectatorPanel(): void {
  const elPanel = document.createElement('div');
  elPanel.className = 'ui-spec';
  elPanel.hidden = true;

  const elName = document.createElement('div');
  elName.className = 'ui-spec-name';
  const elBar = document.createElement('div');
  elBar.className = 'ui-spec-bar';
  const elFill = document.createElement('div');
  elFill.className = 'ui-spec-fill';
  const elValue = document.createElement('span');
  elValue.className = 'ui-spec-value';
  elBar.append(elFill, elValue);
  const elMode = document.createElement('div');
  elMode.className = 'ui-spec-mode';
  const elModeName = document.createElement('span');
  const elHint = document.createElement('span');
  elHint.className = 'ui-spec-hint';
  elHint.innerHTML = '<kbd>Espacio</kbd> cambia el modo · <kbd>Clic</kbd> cambia de jugador';
  elMode.append(elModeName, elHint);
  elPanel.append(elName, elBar, elMode);
  document.body.appendChild(elPanel);

  let g_bEnabled = true;
  let g_spec: SpecState = { mode: 0, target: 0 };

  function render(): void {
    elPanel.hidden = !g_bEnabled || !g_spec.mode;
    if (elPanel.hidden) {
      return;
    }
    const bTarget = g_spec.target > 0;
    elName.hidden = !bTarget;
    elBar.hidden = !bTarget;
    elModeName.textContent = SPEC_MODES[g_spec.mode] ?? `Modo ${g_spec.mode}`;
    if (!bTarget) {
      return;
    }
    const iTeam = g_spec.team ?? 0;
    elPanel.dataset.tone = iTeam === TEAM_T ? 't' : iTeam === TEAM_CT ? 'ct' : '';
    elName.textContent = g_spec.name ?? '';
    const iHealth = Math.max(0, Math.min(100, g_spec.health ?? 0));
    elFill.style.width = `${iHealth}%`;
    elFill.classList.toggle('low', iHealth <= 25);
    elValue.textContent = `${iHealth}%`;
  }

  onUi('spec', (data) => {
    g_spec = data as unknown as SpecState;
    render();
  });
  onGameState((state) => {
    if (g_bEnabled !== state.enabled) {
      g_bEnabled = state.enabled;
      render();
    }
  });
}
