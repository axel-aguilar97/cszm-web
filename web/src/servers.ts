// Selector de servidores del inicio: lista con estado en vivo (GET /api/servers del proxy, ver proxy/servers.go),
// servidor elegido (?server=<id> en la URL, si no el último usado) y enlace para invitar.

export interface ServerInfo {
  id: string;
  name: string;
  mod: string;
  modName: string;
  map: string;
  players: number; // sin bots
  bots: number;
  maxPlayers: number;
  online: boolean;
}

export interface ServerPicker {
  getSelected(): ServerInfo | null;
  setLocked(bLocked: boolean): void; // mientras carga o se juega: sin cambiar de servidor ni pedir la lista
}

const SERVER_KEY = 'cszm-server';
const REFRESH_MS = 5000;

interface ServerRow {
  elRow: HTMLLabelElement;
  elInput: HTMLInputElement;
  elName: HTMLSpanElement;
  elMeta: HTMLSpanElement;
  elPlayers: HTMLSpanElement;
}

function playersText(server: ServerInfo): string {
  if (!server.online) {
    return 'Fuera de línea';
  }
  const szBots = server.bots > 0 ? ` + ${server.bots} bot${server.bots === 1 ? '' : 's'}` : '';
  return `${server.players}/${server.maxPlayers}${szBots}`;
}

export function getInviteUrl(szServerId: string): string {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('server', szServerId);
  return url.toString();
}

export function createServerPicker(
  elList: HTMLElement,
  elInvite: HTMLButtonElement,
  elMessage: HTMLElement,
  onChange: () => void,
): ServerPicker {
  const mapRows = new Map<string, ServerRow>();
  let listServers: ServerInfo[] = [];
  let szSelectedId = new URLSearchParams(location.search).get('server') ?? localStorage.getItem(SERVER_KEY) ?? '';
  let bFromUrl = new URLSearchParams(location.search).has('server');
  let bLocked = false;
  let iTimer = 0;
  let iInviteTimer = 0;

  function setMessage(szText: string): void {
    elMessage.textContent = szText;
    elMessage.hidden = !szText;
  }

  function getSelected(): ServerInfo | null {
    return listServers.find((server) => server.id === szSelectedId) ?? null;
  }

  function select(szId: string, bRemember: boolean): void {
    szSelectedId = szId;
    if (bRemember) {
      // Elegido a mano: guardarlo y sacar el aviso de "ese servidor no existe" (si lo había)
      localStorage.setItem(SERVER_KEY, szId);
      if (listServers.length) {
        setMessage('');
      }
    }
    // La URL lleva el servidor: al volver al inicio (recarga) sigue elegido y se puede compartir
    const url = new URL(location.href);
    url.searchParams.set('server', szId);
    history.replaceState(history.state, '', url);
    for (const [szRowId, row] of mapRows) {
      row.elInput.checked = szRowId === szId;
      row.elRow.classList.toggle('selected', szRowId === szId);
    }
    elInvite.disabled = !szId;
    onChange();
  }

  function createRow(server: ServerInfo): ServerRow {
    const elRow = document.createElement('label');
    elRow.className = 'server-row';
    const elInput = document.createElement('input');
    elInput.type = 'radio';
    elInput.name = 'server';
    elInput.value = server.id;
    elInput.addEventListener('change', () => select(server.id, true));
    const elDot = document.createElement('span');
    elDot.className = 'server-dot';
    elDot.setAttribute('aria-hidden', 'true');
    const elText = document.createElement('span');
    elText.className = 'server-text';
    const elName = document.createElement('span');
    elName.className = 'server-name';
    const elMeta = document.createElement('span');
    elMeta.className = 'server-meta';
    elText.append(elName, elMeta);
    const elPlayers = document.createElement('span');
    elPlayers.className = 'server-players';
    elRow.append(elInput, elDot, elText, elPlayers);
    return { elRow, elInput, elName, elMeta, elPlayers };
  }

  function render(): void {
    const setIds = new Set(listServers.map((server) => server.id));
    for (const [szId, row] of mapRows) {
      if (!setIds.has(szId)) {
        row.elRow.remove();
        mapRows.delete(szId);
      }
    }
    for (const server of listServers) {
      let row = mapRows.get(server.id);
      if (!row) {
        row = createRow(server);
        mapRows.set(server.id, row);
      }
      elList.append(row.elRow); // mismo orden que la lista
      row.elName.textContent = server.name;
      row.elInput.setAttribute('aria-label', `${server.name}, ${server.modName}, ${server.map}, ${playersText(server)}`);
      row.elMeta.textContent = `${server.modName} · ${server.map}`;
      row.elPlayers.textContent = playersText(server);
      row.elRow.classList.toggle('offline', !server.online);
      row.elInput.disabled = bLocked;
    }

    // Elegido: el de la URL o el último usado; si ya no existe, el primero en línea
    if (!getSelected()) {
      if (bFromUrl && szSelectedId) {
        setMessage(`El servidor "${szSelectedId}" no existe: elegí otro de la lista.`);
      }
      const fallback = listServers.find((server) => server.online) ?? listServers[0];
      if (fallback) {
        select(fallback.id, false);
      }
    } else {
      select(szSelectedId, false);
    }
    bFromUrl = false;
  }

  async function refresh(): Promise<void> {
    try {
      const response = await fetch('/api/servers', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`${response.status}`);
      }
      listServers = (await response.json()) as ServerInfo[];
      if (!listServers.length) {
        setMessage('No hay servidores disponibles.');
      } else if (elMessage.textContent?.startsWith('No se pudo')) {
        setMessage('');
      }
      render();
    } catch {
      setMessage('No se pudo obtener la lista de servidores. Reintentando…');
    }
  }

  function schedule(): void {
    window.clearTimeout(iTimer);
    if (!bLocked) {
      iTimer = window.setTimeout(() => void refresh().finally(schedule), REFRESH_MS);
    }
  }

  elInvite.disabled = true;
  elInvite.addEventListener('click', async () => {
    if (!szSelectedId) {
      return;
    }
    const szUrl = getInviteUrl(szSelectedId);
    const szLabel = elInvite.dataset.label ?? (elInvite.dataset.label = elInvite.textContent ?? '');
    try {
      await navigator.clipboard.writeText(szUrl);
      elInvite.textContent = 'Enlace copiado';
    } catch {
      window.prompt('Copiá este enlace para invitar:', szUrl);
    }
    window.clearTimeout(iInviteTimer);
    iInviteTimer = window.setTimeout(() => (elInvite.textContent = szLabel), 2000);
  });

  void refresh().finally(schedule);

  return {
    getSelected,
    setLocked(bValue: boolean): void {
      bLocked = bValue;
      for (const row of mapRows.values()) {
        row.elInput.disabled = bLocked;
      }
      elInvite.disabled = bLocked || !szSelectedId;
      if (bLocked) {
        window.clearTimeout(iTimer);
      } else {
        schedule();
      }
    },
  };
}
