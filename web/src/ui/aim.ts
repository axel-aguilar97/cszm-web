// Texto al apuntar a alguien (StatusText/StatusValue del juego, evento "aim"): relación, nombre y vida.
// Si un plugin manda otro formato se muestra la línea tal como la armó el cliente.

import { onUi } from './bridge';
import { AIM_RELATIONS } from './cstrike';
import { teamTone } from './colors';

export function initAimInfo(): void {
  const elRoot = document.createElement('div');
  elRoot.className = 'ui-aim';
  elRoot.hidden = true;
  const elRelation = document.createElement('span');
  elRelation.className = 'ui-aim-relation';
  const elName = document.createElement('span');
  elName.className = 'ui-aim-name';
  const elHealth = document.createElement('span');
  elHealth.className = 'ui-aim-health';
  elRoot.append(elRelation, elName, elHealth);
  document.body.appendChild(elRoot);

  function hide(): void {
    elRoot.hidden = true;
  }

  onUi('aim', (data) => {
    if (data.show !== true) {
      hide();
      return;
    }
    const iRelation = Number(data.relation) || 0;
    const szName = String(data.name ?? '');
    const szRelation = AIM_RELATIONS[iRelation] ?? '';
    if (!szRelation && !szName) {
      // Formato desconocido: la línea completa
      elRelation.hidden = true;
      elHealth.hidden = true;
      elName.textContent = String(data.text ?? '');
      elRoot.dataset.tone = 'none';
      elRoot.dataset.relation = '';
    } else {
      elRelation.textContent = szRelation;
      elRelation.hidden = !szRelation;
      elName.textContent = szName;
      const iNumber = Number(data.number);
      elHealth.textContent = iNumber >= 0 ? `${iNumber}%` : '';
      elHealth.hidden = !(iNumber >= 0);
      elRoot.dataset.tone = teamTone(Number(data.team) || 0);
      elRoot.dataset.relation = String(iRelation);
    }
    elRoot.hidden = false;
  });

  onUi('hud', (data) => {
    if (data.show === false || Number(data.hp) <= 0) {
      hide();
    }
  });
  onUi('state', (data) => {
    if (data.enabled === false) {
      hide();
    }
  });
}
