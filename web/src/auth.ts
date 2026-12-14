// Sesión web (ver proxy/auth.go). El navegador no maneja tokens: la sesión es una cookie HttpOnly.

export interface AuthState {
  required: boolean; // false = login apagado en el proxy (cualquiera juega)
  logged: boolean;
  account: string; // authid en el servidor: DISCORD_<id> o DEV_<nombre>
  name: string;
  providers: { discord: boolean; dev: boolean };
}

const AUTH_OFF: AuthState = { required: false, logged: false, account: '', name: '', providers: { discord: false, dev: false } };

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
