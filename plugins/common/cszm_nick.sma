/*
	cszm-web: nicknames de las cuentas dentro del juego (ver proxy/nickname.go)

	- Cuenta (DISCORD_<id> / DEV_<nombre>): juega con su nickname de accounts.nickname. Si intenta otro nombre (consola)
	  se le deja el que tenía y se relee la cuenta: si el nickname cambió desde Opciones > Cuenta de la página, se le
	  pone el nuevo; si no, se le avisa dónde se cambia.
	- Invitado: cualquier nombre que no sea el nickname de una cuenta. Al entrar con uno registrado pasa a
	  "Invitado <n>"; si se lo cambia por uno registrado, se le deja el anterior.
	- Bots y base apagada: nada.

	Las consultas van siempre en hilo; mientras se revisa un nombre nuevo, el jugador sigue con el que tenía.
	Va después de cszm_web_compat en plugins.ini (necesita client_disconnected en xashds).
*/
#include <amxmodx>
#include <cszm_db>

#pragma semicolon 1

#define PLUGIN_NAME    "cszm-web: nicknames"
#define PLUGIN_VERSION "1.0"
#define PLUGIN_AUTHOR  "CSZM"

#define NAME_LEN 32

enum _:QueryData
{
	QueryPlayer,
	QuerySerial,
	bool:QueryOnConnect // true: al entrar (sin nombre anterior que devolver)
}

new Handle:g_hTuple = Empty_Handle;
new g_szNickname[MAX_PLAYERS + 1][NAME_LEN];    // nickname de la cuenta (vacío = invitado o todavía sin leer)
new g_szCheckName[MAX_PLAYERS + 1][NAME_LEN];   // nombre que se está revisando
new g_szAllowedName[MAX_PLAYERS + 1][NAME_LEN]; // nombre ya revisado: pasa en el próximo cambio
new g_iQuerySerial[MAX_PLAYERS + 1];            // solo cuenta la última consulta de cada jugador

public plugin_init()
{
	register_plugin(PLUGIN_NAME, PLUGIN_VERSION, PLUGIN_AUTHOR);
}

public plugin_cfg()
{
	g_hTuple = cszmDbTuple();
	if (g_hTuple == Empty_Handle)
		log_amx("cszm_nick: base apagada, no se revisan nombres");
}

public client_putinserver(id)
{
	resetPlayer(id);
	if (g_hTuple == Empty_Handle || is_user_bot(id) || is_user_hltv(id))
		return;

	new szAccount[CSZM_ACCOUNT_LEN];
	if (cszmGetAccount(id, szAccount, charsmax(szAccount)))
	{
		queryAccount(id, szAccount, true);
		return;
	}
	new szName[NAME_LEN];
	get_user_name(id, szName, charsmax(szName));
	queryGuestName(id, szName, true);
}

public client_disconnected(id)
{
	resetPlayer(id);
}

resetPlayer(id)
{
	g_iQuerySerial[id]++;
	g_szNickname[id][0] = EOS;
	g_szCheckName[id][0] = EOS;
	g_szAllowedName[id][0] = EOS;
}

public client_infochanged(id)
{
	if (g_hTuple == Empty_Handle || !is_user_connected(id) || is_user_bot(id) || is_user_hltv(id))
		return PLUGIN_CONTINUE;

	new szNew[NAME_LEN], szOld[NAME_LEN];
	get_user_info(id, "name", szNew, charsmax(szNew));
	get_user_name(id, szOld, charsmax(szOld));
	if (equal(szNew, szOld))
		return PLUGIN_CONTINUE;

	if (g_szAllowedName[id][0] != EOS && equal(szNew, g_szAllowedName[id]))
	{
		g_szAllowedName[id][0] = EOS;
		return PLUGIN_CONTINUE;
	}

	new szAccount[CSZM_ACCOUNT_LEN];
	if (cszmGetAccount(id, szAccount, charsmax(szAccount)))
	{
		if (g_szNickname[id][0] != EOS && equal(szNew, g_szNickname[id]))
			return PLUGIN_CONTINUE;
		// Otro nombre: queda el actual y se relee la cuenta (puede haberlo cambiado desde la página)
		set_user_info(id, "name", szOld);
		queryAccount(id, szAccount, false);
		return PLUGIN_CONTINUE;
	}

	// Invitado: sigue con el anterior hasta saber si el nuevo está libre
	set_user_info(id, "name", szOld);
	queryGuestName(id, szNew, false);
	return PLUGIN_CONTINUE;
}

queryAccount(id, const szAccount[], bool:bOnConnect)
{
	new szAccountSafe[CSZM_ACCOUNT_LEN * 2 + 1], szQuery[160];
	SQL_QuoteString(Empty_Handle, szAccountSafe, charsmax(szAccountSafe), szAccount);
	formatex(szQuery, charsmax(szQuery), "SELECT nickname FROM accounts WHERE id = '%s' AND nickname IS NOT NULL", szAccountSafe);
	runQuery(id, "onAccountQuery", szQuery, bOnConnect);
}

queryGuestName(id, const szName[], bool:bOnConnect)
{
	copy(g_szCheckName[id], charsmax(g_szCheckName[]), szName);
	new szNameSafe[NAME_LEN * 2 + 1], szQuery[160];
	SQL_QuoteString(Empty_Handle, szNameSafe, charsmax(szNameSafe), szName);
	formatex(szQuery, charsmax(szQuery), "SELECT 1 FROM accounts WHERE nickname = TRIM('%s') LIMIT 1", szNameSafe);
	runQuery(id, "onGuestQuery", szQuery, bOnConnect);
}

runQuery(id, const szHandler[], const szQuery[], bool:bOnConnect)
{
	new dataQuery[QueryData];
	dataQuery[QueryPlayer] = id;
	dataQuery[QuerySerial] = ++g_iQuerySerial[id];
	dataQuery[QueryOnConnect] = bOnConnect;
	SQL_ThreadQuery(g_hTuple, szHandler, szQuery, dataQuery, sizeof(dataQuery));
}

// true si la respuesta sigue valiendo (el jugador no se fue ni hubo otra consulta después)
bool:isCurrentQuery(iFailState, const szError[], const dataQuery[])
{
	new id = dataQuery[QueryPlayer];
	if (iFailState != TQUERY_SUCCESS)
	{
		log_amx("cszm_nick: error en la base: %s", szError);
		return false;
	}
	return is_user_connected(id) && dataQuery[QuerySerial] == g_iQuerySerial[id];
}

public onAccountQuery(iFailState, Handle:hQuery, szError[], iError, dataQuery[], iDataSize)
{
	if (!isCurrentQuery(iFailState, szError, dataQuery))
		return;
	new id = dataQuery[QueryPlayer];
	if (!SQL_NumResults(hQuery))
		return; // sin nickname todavía (lo pone el proxy en el login)

	new szNickname[NAME_LEN], szName[NAME_LEN];
	SQL_ReadResult(hQuery, 0, szNickname, charsmax(szNickname));
	get_user_name(id, szName, charsmax(szName));

	new bool:bChanged = g_szNickname[id][0] != EOS && !equal(szNickname, g_szNickname[id]);
	copy(g_szNickname[id], charsmax(g_szNickname[]), szNickname);
	if (!equal(szName, szNickname))
		set_user_info(id, "name", szNickname);

	if (!dataQuery[QueryOnConnect] && !bChanged)
		client_print_color(id, print_team_default, "^4[CSZM]^1 Tu nombre es el de tu cuenta: se cambia desde ^4Opciones > Cuenta^1 en la página.");
}

public onGuestQuery(iFailState, Handle:hQuery, szError[], iError, dataQuery[], iDataSize)
{
	if (!isCurrentQuery(iFailState, szError, dataQuery))
		return;
	new id = dataQuery[QueryPlayer];
	new bool:bTaken = SQL_NumResults(hQuery) > 0;

	if (dataQuery[QueryOnConnect])
	{
		if (!bTaken)
			return;
		new szGuest[NAME_LEN];
		formatex(szGuest, charsmax(szGuest), "Invitado %d", get_user_userid(id));
		copy(g_szAllowedName[id], charsmax(g_szAllowedName[]), szGuest);
		set_user_info(id, "name", szGuest);
		client_print_color(id, print_team_default, "^4[CSZM]^1 Ese nombre pertenece a una cuenta registrada: ahora sos ^4%s^1.", szGuest);
		return;
	}

	if (bTaken)
	{
		client_print_color(id, print_team_default, "^4[CSZM]^1 El nombre ^4%s^1 pertenece a una cuenta registrada: elegí otro.", g_szCheckName[id]);
		return;
	}
	copy(g_szAllowedName[id], charsmax(g_szAllowedName[]), g_szCheckName[id]);
	set_user_info(id, "name", g_szCheckName[id]);
}
