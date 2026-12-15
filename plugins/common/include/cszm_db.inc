/*
	cszm-web: base de datos y datos del servidor para los plugins propios

	Uso:
		#include <cszm_db>

		new Handle:g_hTuple;

		public plugin_cfg()
		{
			g_hTuple = cszmDbTuple(); // Empty_Handle si la base está apagada
		}

		public client_putinserver(id)
		{
			new szAccount[CSZM_ACCOUNT_LEN];
			if (!cszmGetAccount(id, szAccount, charsmax(szAccount)))
				return; // invitado: juega, pero no se guarda nada

			new szQuery[256], szServerId[CSZM_SERVER_ID_LEN];
			cszmServerId(szServerId, charsmax(szServerId));
			// ... SQL_ThreadQuery(g_hTuple, "onQueryDone", szQuery, ...) SIEMPRE en hilo: nunca frenar el servidor
		}

	De dónde salen los datos: server/base/entrypoint.sh escribe addons/amxmodx/configs/cszm_server.ini en cada
	arranque con las variables CSZM_* de docker compose (id del servidor y usuario cszm_game de la base).

	Reglas de la base (detalles en server/db/migrations/001_base.sql):
	  - El usuario de los servidores lee y escribe datos, pero NO crea ni cambia tablas: las tablas de cada mod van en
	    mods/<id>/sql/NNN_nombre.sql (las aplica el proxy al arrancar), con el prefijo del mod (ej. zombie_levels).
	  - Las cuentas las crea el proxy en el login: un plugin no inserta en accounts.
	  - Fechas en UTC: UTC_TIMESTAMP(), no NOW().
	  - Escapar todo texto del jugador con SQL_QuoteString o usar formato con ^"%s^" ya escapado.
	  - Ids: DISCORD_<id> (o DEV_<nombre> en desarrollo) = cuenta; GUEST_<n> = invitado (sin progreso, nunca admin).
*/

#if defined _cszm_db_included
	#endinput
#endif
#define _cszm_db_included

#include <amxmodx>
#include <sqlx>

#define CSZM_SERVER_CONFIG  "/cszm_server.ini" // dentro de amxx_configsdir
#define CSZM_SERVER_ID_LEN  32
#define CSZM_ACCOUNT_LEN    40
#define CSZM_DB_TIMEOUT     5

enum _:CszmServerConfig
{
	CszmServerId[CSZM_SERVER_ID_LEN],
	CszmDbHost[64],
	CszmDbName[64],
	CszmDbUser[64],
	CszmDbPassword[128]
}

// Lee cszm_server.ini una sola vez por plugin y devuelve una copia
stock cszmServerConfig(dataOut[CszmServerConfig])
{
	static dataConfig[CszmServerConfig], bool:bLoaded;
	if (!bLoaded)
	{
		bLoaded = true;
		new szPath[128];
		get_localinfo("amxx_configsdir", szPath, charsmax(szPath));
		add(szPath, charsmax(szPath), CSZM_SERVER_CONFIG);
		new hFile = fopen(szPath, "rt");
		if (hFile)
		{
			new szLine[256], szKey[32], szValue[160];
			while (fgets(hFile, szLine, charsmax(szLine)))
			{
				trim(szLine);
				if (szLine[0] == ';' || szLine[0] == EOS)
					continue;
				strtok2(szLine, szKey, charsmax(szKey), szValue, charsmax(szValue), '=', TRIM_FULL);
				if (equal(szKey, "server_id"))
					copy(dataConfig[CszmServerId], charsmax(dataConfig[CszmServerId]), szValue);
				else if (equal(szKey, "db_host"))
					copy(dataConfig[CszmDbHost], charsmax(dataConfig[CszmDbHost]), szValue);
				else if (equal(szKey, "db_name"))
					copy(dataConfig[CszmDbName], charsmax(dataConfig[CszmDbName]), szValue);
				else if (equal(szKey, "db_user"))
					copy(dataConfig[CszmDbUser], charsmax(dataConfig[CszmDbUser]), szValue);
				else if (equal(szKey, "db_password"))
					copy(dataConfig[CszmDbPassword], charsmax(dataConfig[CszmDbPassword]), szValue);
			}
			fclose(hFile);
		}
		else
		{
			log_amx("cszm_db: no se encontró %s (¿el servidor no arrancó con entrypoint.sh?)", szPath);
		}
	}
	dataOut = dataConfig;
}

// Id del servidor en servers/servers.json (baneos y admins por servidor). Devuelve el largo (0 = desconocido).
stock cszmServerId(szOut[], iLen)
{
	new dataConfig[CszmServerConfig];
	cszmServerConfig(dataConfig);
	return copy(szOut, iLen, dataConfig[CszmServerId]);
}

// Tupla de conexión (se arma una vez por plugin; no liberarla). Empty_Handle si la base está apagada.
stock Handle:cszmDbTuple()
{
	static Handle:hTuple = Empty_Handle;
	if (hTuple == Empty_Handle)
	{
		new dataConfig[CszmServerConfig];
		cszmServerConfig(dataConfig);
		if (dataConfig[CszmDbHost][0] == EOS)
			return Empty_Handle;
		hTuple = SQL_MakeDbTuple(dataConfig[CszmDbHost], dataConfig[CszmDbUser], dataConfig[CszmDbPassword],
			dataConfig[CszmDbName], CSZM_DB_TIMEOUT);
		SQL_SetCharset(hTuple, "utf8mb4");
	}
	return hTuple;
}

// true si el jugador es invitado (GUEST_<n>): juega, pero sin progreso guardado ni permisos de admin
stock bool:cszmIsGuest(id)
{
	new szAuth[CSZM_ACCOUNT_LEN];
	get_user_authid(id, szAuth, charsmax(szAuth));
	return !(equal(szAuth, "DISCORD_", 8) || equal(szAuth, "DEV_", 4));
}

// Cuenta del jugador (DISCORD_<id> / DEV_<nombre>) en szOut. Devuelve el largo; 0 si es invitado.
stock cszmGetAccount(id, szOut[], iLen)
{
	szOut[0] = EOS;
	if (cszmIsGuest(id))
		return 0;
	return get_user_authid(id, szOut, iLen);
}
