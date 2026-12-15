// Cambio de nombre zpl -> cszm (diciembre de 2026): pasa lo guardado con las claves viejas a las nuevas, una vez.
// Se importa primero en main.ts para correr antes de que nada lea localStorage. Borrar este archivo cuando ya no
// queden navegadores con datos viejos.

const OLD_PREFIX = 'zpl-';
const NEW_PREFIX = 'cszm-';
const OLD_CACHE_PREFIX = 'zpl-web-assets-';

function migrateStorage(storage: Storage): void {
  const listOldKeys: string[] = [];
  for (let iIndex = 0; iIndex < storage.length; iIndex++) {
    const szKey = storage.key(iIndex);
    if (szKey?.startsWith(OLD_PREFIX)) {
      listOldKeys.push(szKey);
    }
  }
  for (const szKey of listOldKeys) {
    const szNewKey = NEW_PREFIX + szKey.slice(OLD_PREFIX.length);
    const szValue = storage.getItem(szKey);
    if (szValue !== null && storage.getItem(szNewKey) === null && szKey !== 'zpl-web-id') {
      storage.setItem(szNewKey, szValue);
    }
    storage.removeItem(szKey);
  }
}

try {
  migrateStorage(localStorage);
  migrateStorage(sessionStorage);
} catch {
  // sin acceso al almacenamiento: no hay nada que pasar
}

// Recursos guardados con el nombre viejo: se vuelven a bajar una vez con el nuevo
void caches?.keys().then((listNames) => Promise.all(
  listNames.filter((szName) => szName.startsWith(OLD_CACHE_PREFIX)).map((szName) => caches.delete(szName)),
)).catch(() => { /* sin Cache Storage */ });
