// HUD de la página: vida, chaleco, dinero y balas (evento "hud"), avisos de muerte ("death"), lista de armas
// ("wlist") y recogidas ("pickup"). La mira y el visor del sniper siguen en el motor.
// Color, tamaño y fondo salen de Opciones → Armas y HUD (variables CSS en <body>).

import { loadValues, onSettingsChange, type SettingsValues } from '../settings';
import { onUi } from './bridge';
import { AMMO_NAMES, ITEM_NAMES, TEAM_CT, TEAM_T, WEAPON_SLOT_NAMES, weaponName } from './cstrike';
import { onGameState } from './state';

interface HudState {
  show: boolean;
  health: boolean;
  money: boolean;
  weapons: boolean;
  hp: number;
  armor: number;
  helmet: boolean;
  cash: number;
  blink: boolean;
  weapon: string;
  clip: number;
  ammo: number;
  ammo2: number;
}

interface DeathEvent {
  killer: number;
  victim: number;
  killerName: string;
  victimName: string;
  killerTeam: number;
  victimTeam: number;
  weapon: string;
  headshot: boolean;
  local: number;
  observed: number;
  time: number;
}

interface WeaponEntry {
  id: number;
  name: string;
  clip: number;
  ammo: number;
  empty: boolean;
}

interface WeaponList {
  open: boolean;
  slot?: number;
  selected?: number;
  slots?: WeaponEntry[][];
}

interface PickupEvent {
  type: 'ammo' | 'weapon' | 'item';
  id: number;
  name: string;
  count: number;
}

const MAX_DEATHS = 5;
const MAX_PICKUPS = 5;
const PICKUP_MS = 5000;
const MONEY_DELTA_MS = 2500;

function el<K extends keyof HTMLElementTagNameMap>(szTag: K, szClass: string, szText = ''): HTMLElementTagNameMap[K] {
  const elNew = document.createElement(szTag);
  elNew.className = szClass;
  if (szText) {
    elNew.textContent = szText;
  }
  return elNew;
}

function teamTone(iTeam: number): string {
  return iTeam === TEAM_T ? 't' : iTeam === TEAM_CT ? 'ct' : '';
}

function formatMoney(iValue: number): string {
  return `$${iValue.toLocaleString('es-AR')}`;
}

function applySettings(values: SettingsValues): void {
  const elBody = document.body;
  elBody.style.setProperty('--hud-color', String(values.hudColor ?? '#f0a830'));
  elBody.style.setProperty('--hud-scale', String(values.hudScale ?? 1));
  elBody.style.setProperty('--hud-bg-alpha', String(values.hudOpacity ?? 0.7));
}

function initStats(): void {
  const elRoot = el('div', 'ui-hud');
  elRoot.hidden = true;

  const elLeft = el('div', 'ui-hud-left');
  const elHealth = el('div', 'ui-hud-box ui-hud-health');
  const elHealthValue = el('span', 'ui-hud-value');
  elHealth.append(elHealthValue);
  const elArmor = el('div', 'ui-hud-box ui-hud-armor');
  const elArmorValue = el('span', 'ui-hud-value');
  const elHelmet = el('span', 'ui-hud-tag', 'Casco');
  elArmor.append(elArmorValue, elHelmet);
  elLeft.append(elHealth, elArmor);

  const elRight = el('div', 'ui-hud-right');
  const elMoney = el('div', 'ui-hud-box ui-hud-money');
  const elMoneyValue = el('span', 'ui-hud-value');
  const elMoneyDelta = el('span', 'ui-hud-delta');
  elMoney.append(elMoneyDelta, elMoneyValue);
  const elAmmo = el('div', 'ui-hud-box ui-hud-ammo');
  const elClip = el('span', 'ui-hud-value');
  const elReserve = el('span', 'ui-hud-value ui-hud-reserve');
  const elAmmo2 = el('span', 'ui-hud-tag');
  elAmmo.append(elClip, elReserve, elAmmo2);
  elRight.append(elMoney, elAmmo);

  elRoot.append(elLeft, elRight);
  document.body.appendChild(elRoot);

  let g_bEnabled = true;
  let g_hud: HudState | null = null;
  let g_iLastCash = -1;
  let g_iDeltaTimer = 0;

  function render(): void {
    const hud = g_hud;
    elRoot.hidden = !g_bEnabled || !hud || !hud.show;
    if (!hud || elRoot.hidden) {
      return;
    }
    elLeft.hidden = !hud.health;
    elHealthValue.textContent = String(Math.max(0, hud.hp));
    elHealth.classList.toggle('low', hud.hp <= 25);
    elArmorValue.textContent = String(Math.max(0, hud.armor));
    elHelmet.hidden = !hud.helmet || hud.armor <= 0;

    elMoney.hidden = !hud.money;
    elMoneyValue.textContent = formatMoney(hud.cash);
    elMoney.classList.toggle('blink', hud.blink);

    // Sin balas (cuchillo) la caja se vuelve invisible pero sigue ocupando su lugar: el dinero no se mueve
    const bAmmo = hud.clip >= 0 || hud.ammo >= 0;
    elAmmo.hidden = !hud.weapons;
    elAmmo.style.visibility = hud.weapon && bAmmo ? '' : 'hidden';
    elReserve.hidden = hud.clip < 0;
    // Granadas y C4 no tienen cargador: se muestra la cantidad
    elClip.textContent = hud.clip >= 0 ? String(hud.clip) : String(Math.max(0, hud.ammo));
    elReserve.textContent = hud.clip >= 0 ? `/ ${Math.max(0, hud.ammo)}` : '';
    elClip.classList.toggle('low', hud.clip === 0);
    elAmmo2.hidden = hud.ammo2 <= 0;
    elAmmo2.textContent = `+${hud.ammo2}`;
  }

  onUi('hud', (data) => {
    const hud = data as unknown as HudState;
    if (g_iLastCash >= 0 && hud.cash !== g_iLastCash) {
      const iDelta = hud.cash - g_iLastCash;
      elMoneyDelta.textContent = `${iDelta > 0 ? '+' : '−'}${formatMoney(Math.abs(iDelta))}`;
      elMoneyDelta.dataset.sign = iDelta > 0 ? 'plus' : 'minus';
      elMoneyDelta.hidden = false;
      window.clearTimeout(g_iDeltaTimer);
      g_iDeltaTimer = window.setTimeout(() => { elMoneyDelta.hidden = true; }, MONEY_DELTA_MS);
    }
    g_iLastCash = hud.cash;
    g_hud = hud;
    render();
  });
  elMoneyDelta.hidden = true;

  onGameState((state) => {
    if (g_bEnabled !== state.enabled) {
      g_bEnabled = state.enabled;
      render();
    }
  });
}

function initDeathNotices(): void {
  const elList = el('div', 'ui-deaths');
  document.body.appendChild(elList);

  onUi('death', (data) => {
    const death = data as unknown as DeathEvent;
    const elRow = el('div', 'ui-death');
    const iMe = death.observed || death.local;
    elRow.classList.toggle('mine', death.killer === iMe && death.victim !== iMe);
    elRow.classList.toggle('me', death.victim === iMe);

    const bSuicide = !death.killer || death.killer === death.victim;
    if (!bSuicide && death.killerName) {
      const elKiller = el('span', 'ui-death-name', death.killerName);
      elKiller.dataset.tone = teamTone(death.killerTeam);
      elRow.appendChild(elKiller);
    }
    elRow.appendChild(el('span', 'ui-death-weapon', bSuicide && death.weapon === 'world' ? 'murió' : weaponName(death.weapon)));
    if (death.headshot) {
      elRow.appendChild(el('span', 'ui-death-hs', 'HS'));
    }
    const elVictim = el('span', 'ui-death-name', death.victimName);
    elVictim.dataset.tone = teamTone(death.victimTeam);
    elRow.appendChild(elVictim);

    elList.appendChild(elRow);
    while (elList.children.length > MAX_DEATHS) {
      elList.firstElementChild?.remove();
    }
    window.setTimeout(() => elRow.remove(), Math.max(1, death.time || 6) * 1000);
  });

  // Al apagar la UI de la página o salir de la partida se limpian
  onGameState((state) => {
    if (!state.enabled) {
      elList.replaceChildren();
    }
  });
}

function initWeaponList(): void {
  const elRoot = el('div', 'ui-wlist');
  elRoot.hidden = true;
  document.body.appendChild(elRoot);

  onUi('wlist', (data) => {
    const list = data as unknown as WeaponList;
    elRoot.hidden = !list.open;
    if (!list.open || !list.slots) {
      return;
    }
    const listColumns = list.slots.map((listWeapons, iSlot) => {
      const elColumn = el('div', 'ui-wlist-slot');
      elColumn.classList.toggle('active', iSlot === list.slot);
      const elHead = el('div', 'ui-wlist-head');
      elHead.append(el('span', 'ui-key', String(iSlot + 1)), el('span', '', WEAPON_SLOT_NAMES[iSlot] ?? ''));
      elColumn.appendChild(elHead);
      if (iSlot === list.slot) {
        for (const weapon of listWeapons) {
          const elWeapon = el('div', 'ui-wlist-weapon');
          elWeapon.classList.toggle('selected', weapon.id === list.selected);
          elWeapon.classList.toggle('empty', weapon.empty);
          elWeapon.appendChild(el('span', '', weaponName(weapon.name)));
          if (weapon.ammo >= 0) {
            elWeapon.appendChild(el('span', 'ui-wlist-ammo', weapon.clip >= 0 ? `${weapon.clip} / ${weapon.ammo}` : String(weapon.ammo)));
          }
          elColumn.appendChild(elWeapon);
        }
      } else if (!listWeapons.length) {
        elColumn.classList.add('none');
      }
      return elColumn;
    });
    elRoot.replaceChildren(...listColumns);
  });
}

function initPickups(): void {
  const elList = el('div', 'ui-pickups');
  document.body.appendChild(elList);

  onUi('pickup', (data) => {
    const pickup = data as unknown as PickupEvent;
    let szText = '';
    if (pickup.type === 'ammo') {
      szText = `+${pickup.count} ${AMMO_NAMES[pickup.id] ?? 'munición'}`;
    } else if (pickup.type === 'weapon') {
      szText = weaponName(pickup.name);
    } else {
      szText = ITEM_NAMES[pickup.name] ?? pickup.name;
    }
    if (!szText) {
      return;
    }
    const elRow = el('div', 'ui-pickup', szText);
    elList.appendChild(elRow);
    while (elList.children.length > MAX_PICKUPS) {
      elList.firstElementChild?.remove();
    }
    window.setTimeout(() => elRow.remove(), PICKUP_MS);
  });
}

export function initHud(): void {
  applySettings(loadValues());
  onSettingsChange(applySettings);
  initStats();
  initDeathNotices();
  initWeaponList();
  initPickups();
}
