// Sesión web (ver proxy/auth.go). El navegador no maneja tokens: la sesión es una cookie HttpOnly.

export interface AuthState {
  logged: boolean;
  account: string; // authid en el servidor: DISCORD_<id> o DEV_<nombre> (sin sesión: invitado GUEST_<n>)
  name: string; // nombre en Discord
  // Nickname de la cuenta (proxy/nickname.go): el nombre en los servidores. Vacío si es invitado o sin base.
  nickname?: string;
  nicknameNextChange?: string; // RFC 3339; vacío = puede cambiarlo ahora
  nicknames?: boolean; // la cuenta tiene nickname y se puede cambiar desde Opciones
  providers: { discord: boolean; dev: boolean };
  // Acceso al sitio (proxy/access.go): denied vacío = puede jugar; si no, el motivo para mostrar
  access?: { mode: string; denied: string };
}

const AUTH_OFF: AuthState = { logged: false, account: '', name: '', providers: { discord: false, dev: false } };

export async function getAuthState(): Promise<AuthState> {
  try {
    const response = await fetch('/auth/me', { cache: 'no-store' });
    if (!response.ok) {
      return AUTH_OFF;
    }
    return (await response.json()) as AuthState;
  } catch {
    return AUTH_OFF; // proxy caído: el error real aparece al conectar
  }
}

export function startDiscordLogin(): void {
  location.assign('/auth/discord/login');
}

// Login en una ventana emergente: la página (y la partida) siguen vivas. Devuelve false si el navegador
// la bloqueó. El resultado llega por onLoginResult (BroadcastChannel desde /auth/discord/callback).
export function openDiscordLoginPopup(): boolean {
  const iWidth = 520;
  const iHeight = 760;
  const iLeft = Math.max(0, Math.round(window.screenX + (window.outerWidth - iWidth) / 2));
  const iTop = Math.max(0, Math.round(window.screenY + (window.outerHeight - iHeight) / 2));
  const popup = window.open(
    '/auth/discord/login?popup=1',
    'cszm-login',
    `popup,width=${iWidth},height=${iHeight},left=${iLeft},top=${iTop}`,
  );
  if (!popup) {
    return false;
  }
  popup.focus();
  return true;
}

export interface LoginResult {
  ok: boolean;
  message: string;
}

export function onLoginResult(onResult: (result: LoginResult) => void): void {
  if (typeof BroadcastChannel === 'undefined') {
    return;
  }
  const channel = new BroadcastChannel('cszm-auth');
  channel.onmessage = (event: MessageEvent<{ type?: string; ok?: boolean; message?: string }>) => {
    if (event.data?.type === 'login') {
      onResult({ ok: event.data.ok === true, message: String(event.data.message ?? '') });
    }
  };
}

export async function devLogin(szName: string): Promise<void> {
  const response = await fetch('/auth/dev', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: szName }),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export async function logout(): Promise<void> {
  await fetch('/auth/logout', { method: 'POST' });
}

export interface NicknameResult {
  ok: boolean;
  error: string;
  nickname: string;
  nextChange: string;
}

// Cambia el nickname de la cuenta (una vez cada 30 días)
export async function changeNickname(szNickname: string): Promise<NicknameResult> {
  try {
    const response = await fetch('/api/nickname', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: szNickname }),
    });
    const data = (await response.json()) as { error?: string; nickname?: string; nextChange?: string };
    return {
      ok: response.ok,
      error: String(data.error ?? (response.ok ? '' : 'No se pudo cambiar el nombre.')),
      nickname: String(data.nickname ?? ''),
      nextChange: String(data.nextChange ?? ''),
    };
  } catch {
    return { ok: false, error: 'No se pudo conectar: probá de nuevo.', nickname: '', nextChange: '' };
  }
}

// Invitados: el nombre no puede ser el nickname de una cuenta. Devuelve el motivo si no se puede usar ('' = libre).
// Si el proxy no responde se deja seguir: lo revisan el proxy al conectar y el servidor.
export async function checkGuestName(szName: string): Promise<string> {
  try {
    const response = await fetch(`/api/nickname/available?name=${encodeURIComponent(szName)}`, { cache: 'no-store' });
    if (!response.ok) {
      return '';
    }
    const data = (await response.json()) as { available?: boolean; error?: string };
    return data.available === false ? String(data.error ?? 'Ese nombre no está disponible.') : '';
  } catch {
    return '';
  }
}
