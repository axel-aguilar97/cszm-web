// Menús de equipo, personaje y compra en HTML (reemplazan al menú nativo de cs16-client).
// El cliente manda "menu.open" cuando llega VGUIMenu y "menu.close" con BuyClose (ver cszm_web_ui.cpp).
// Las elecciones son los mismos comandos que usaba el menú nativo (jointeam, joinclass, alias de armas).

import { onUi } from './bridge';
import {
  BUY_AMMO, BUY_CATEGORIES, BUY_MENU_INSTANT, CLASSES, CZERO_CLASS, TEAM_CT, TEAM_NAMES, TEAM_T, type BuyCategory,
} from './cstrike';
import type { GameModal, ModalOption } from './modal';
import { afterMotd } from './motd';
import { getGameState } from './state';

interface MenuData {
  menu: 'team' | 'class' | 'buy';
  category: string;
  team: number;
  canCancel: boolean;
  canSpectate: boolean;
  vip: boolean;
  czero: boolean;
  money: number;
  players: { t: number; ct: number };
  score: { t: number; ct: number };
  server: string;
}

function plural(iCount: number, szOne: string, szMany: string): string {
  return `${iCount} ${iCount === 1 ? szOne : szMany}`;
}

function formatMoney(iMoney: number): string {
  return `$${iMoney.toLocaleString('es-AR')}`;
}

// Lo que la página abre sola, sin esperar al servidor
export interface GameMenus {
  openBuyNow(): boolean;
}

// La respuesta del servidor al "buy" que también se mandó llega en ~100 ms: se ignora si la compra ya está abierta
const LOCAL_BUY_IGNORE_MS = 1500;

export function initGameMenus(modal: GameModal, sendCommand: (szCommand: string) => void): GameMenus {
  let g_iMoney = 0;
  let g_bBuyZone = false;
  let g_bAlive = false;
  let g_szServer = '';
  let g_flLocalBuyAt = 0;

  onUi('hud', (data) => {
    g_iMoney = Number(data.cash) || 0;
    g_bBuyZone = data.buyzone === true;
    g_bAlive = data.show === true;
  });

  function teamDetail(iPlayers: number, iScore: number): string {
    return `${plural(iPlayers, 'jugador', 'jugadores')} · ${plural(iScore, 'ronda', 'rondas')}`;
  }

  function openTeamMenu(data: MenuData): void {
    const listOptions: ModalOption[] = [
      {
        key: '1', label: TEAM_NAMES[TEAM_T], detail: teamDetail(data.players.t, data.score.t), tone: 't',
        awaitsMenu: true, onSelect: () => sendCommand('jointeam 1'),
      },
      {
        key: '2', label: TEAM_NAMES[TEAM_CT], detail: teamDetail(data.players.ct, data.score.ct), tone: 'ct',
        awaitsMenu: true, onSelect: () => sendCommand('jointeam 2'),
      },
    ];
    if (data.vip) {
      listOptions.push({ key: '3', label: 'VIP', tone: 'accent', onSelect: () => sendCommand('jointeam 3') });
    }

    const listActions: ModalOption[] = [
      { key: '5', label: 'Automático', awaitsMenu: true, onSelect: () => sendCommand('jointeam 5') },
    ];
    if (data.canSpectate) {
      listActions.push({ key: '6', label: 'Espectador', onSelect: () => sendCommand('jointeam 6') });
    }
    if (data.canCancel) {
      listActions.push({ key: '0', label: 'Cancelar', onSelect: () => { /* solo cerrar */ } });
    }

    modal.open({
      id: 'team',
      title: 'Elegí tu equipo',
      options: listOptions,
      columns: listOptions.length,
      actions: listActions,
      dismissable: data.canCancel,
    });
  }

  function openClassMenu(data: MenuData): void {
    const iTeam = data.team === TEAM_CT ? TEAM_CT : TEAM_T;
    const szTone = iTeam === TEAM_CT ? 'ct' : 't';
    const listNames = [...CLASSES[iTeam]];
    if (data.czero) {
      listNames.push(CZERO_CLASS[iTeam]);
    }
    const listOptions: ModalOption[] = listNames.map((szName, iIndex) => ({
      key: String(iIndex + 1),
      label: szName,
      tone: szTone,
      onSelect: () => sendCommand(`joinclass ${iIndex + 1}`),
    }));
    const iAuto = listNames.length + 1;
    listOptions.push({ key: String(iAuto), label: 'Automático', tone: szTone, onSelect: () => sendCommand(`joinclass ${iAuto}`) });

    modal.open({
      id: 'class',
      title: 'Elegí tu personaje',
      badge: TEAM_NAMES[iTeam],
      badgeTone: szTone,
      options: listOptions,
      columns: listOptions.length,
      size: 'lg',
      actions: data.canCancel ? [{ key: '0', label: 'Cancelar', onSelect: () => { /* solo cerrar */ } }] : [],
      dismissable: data.canCancel,
    });
  }

  function openBuyMenu(data: MenuData): void {
    const listOptions: ModalOption[] = BUY_CATEGORIES.map((category) => ({
      key: category.key,
      label: category.label,
      onSelect: () => openBuyCategory(data, category),
    }));
    const listActions: ModalOption[] = BUY_AMMO.map((ammo) => ({
      key: ammo.key,
      label: ammo.label,
      onSelect: () => sendCommand(ammo.command),
    }));
    listActions.push({ key: '0', label: 'Cerrar', onSelect: () => { /* solo cerrar */ } });

    modal.open({
      id: 'buy',
      title: 'Comprar',
      badge: formatMoney(data.money),
      badgeTone: 'money',
      options: listOptions,
      columns: 3,
      actions: listActions,
    });
  }

  function openBuyCategory(data: MenuData, category: BuyCategory): void {
    const listItems = category.items.filter((item) => !item.team || item.team === data.team);
    const listOptions: ModalOption[] = listItems.map((item, iIndex) => ({
      key: String(iIndex + 1),
      label: item.label,
      detail: formatMoney(item.price),
      disabled: item.price > data.money,
      onSelect: () => sendCommand(item.command),
    }));

    modal.open({
      id: 'buy',
      title: category.label,
      badge: formatMoney(data.money),
      badgeTone: 'money',
      layout: 'list',
      options: listOptions,
      actions: [{ key: '0', label: 'Volver', onSelect: () => openBuyMenu(data) }],
    });
  }

  onUi('menu.open', (raw) => {
    const data = raw as unknown as MenuData;
    // Al entrar llegan el MOTD y enseguida el menú de equipo: como en el CS original, primero se lee el MOTD
    if (afterMotd(() => openFromServer(data))) {
      return;
    }
    openFromServer(data);
  });

  function openFromServer(data: MenuData): void {
    g_szServer = data.server;
    if (data.menu === 'buy' && !data.category && modal.currentId() === 'buy'
      && performance.now() - g_flLocalBuyAt < LOCAL_BUY_IGNORE_MS) {
      g_flLocalBuyAt = 0;
      return;
    }
    modal.setHeading(data.server);
    switch (data.menu) {
      case 'team':
        openTeamMenu(data);
        break;
      case 'class':
        openClassMenu(data);
        break;
      case 'buy': {
        const category = BUY_CATEGORIES.find((item) => item.id === data.category);
        if (category) {
          openBuyCategory(data, category);
        } else {
          openBuyMenu(data);
        }
        break;
      }
    }
  }

  // El servidor cerró el menú (salió de la zona o se terminó el tiempo de compra)
  onUi('menu.close', (raw) => {
    modal.close(String(raw.menu ?? ''));
  });

  return {
    openBuyNow(): boolean {
      if (!BUY_MENU_INSTANT || !g_bBuyZone || !g_bAlive || modal.isOpen()) {
        return false;
      }
      const state = getGameState();
      const iTeam = state.players.find((player) => player.id === state.local)?.team ?? 0;
      if (iTeam !== TEAM_T && iTeam !== TEAM_CT) {
        return false;
      }
      g_flLocalBuyAt = performance.now();
      if (g_szServer) {
        modal.setHeading(g_szServer);
      }
      openBuyMenu({
        menu: 'buy', category: '', team: iTeam, canCancel: true, canSpectate: false, vip: false, czero: false,
        money: g_iMoney, players: { t: 0, ct: 0 }, score: { t: 0, ct: 0 }, server: g_szServer,
      });
      return true;
    },
  };
}
