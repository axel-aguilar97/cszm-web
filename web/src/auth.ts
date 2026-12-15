// Sesión web (ver proxy/auth.go). El navegador no maneja tokens: la sesión es una cookie HttpOnly.

export interface AuthState {
  logged: boolean;
  account: string; // authid en el servidor: DISCORD_<id> o DEV_<nombre> (sin sesión: invitado GUEST_<n>)
  name: string;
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
