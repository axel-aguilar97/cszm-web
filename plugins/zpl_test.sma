/*
 * ZPL Web - zpl_test (Ronda 2, Hito 0)
 *
 * Valida la cadena servidor -> cliente web:
 *   1. Regla modificada vía ReAPI/ReGameDLL: vida 200 al reaparecer (RG_CBasePlayer_Spawn).
 *   2. Mensaje de red propio "ZPLTest" (byte nivel) que el HUD del cs16-client web dibuja.
 *   3. Reporte de qué APIs de ReAPI están disponibles en xashds (ReGameDLL sí, ReHLDS no).
 */
#include <amxmodx>
#include <fakemeta>
#include <reapi>

#define PLUGIN_NAME    "ZPL Web Test"
#define PLUGIN_VERSION "0.1.0"
#define PLUGIN_AUTHOR  "ZPL"

const Float:SPAWN_HEALTH = 200.0;

new g_iMsgZplTest;
new g_iLevel[MAX_PLAYERS + 1];

public plugin_init()
{
	register_plugin(PLUGIN_NAME, PLUGIN_VERSION, PLUGIN_AUTHOR);

	// Mensaje propio: lo tiene que conocer el cliente (HOOK_MESSAGE en cs16-client)
	g_iMsgZplTest = engfunc(EngFunc_RegUserMsg, "ZPLTest", 1);

	RegisterHookChain(RG_CBasePlayer_Spawn, "onPlayerSpawnPost", true);

	register_clcmd("say /nivel", "onCmdLevel");
	register_srvcmd("zpl_test_status", "onSrvStatus");

	reportApis();
}

public client_putinserver(id)
{
	g_iLevel[id] = 1;

	// Verifica que llegue la IP real del jugador web (zpl-proxy -> sv_zpl_proxy_secret)
	if (!is_user_bot(id))
	{
		new szIp[64], szName[MAX_NAME_LENGTH]; // 64: admite IPv6
		get_user_ip(id, szIp, charsmax(szIp), 1);
		get_user_name(id, szName, charsmax(szName));
		server_print("[ZPL Web] %s entro con IP %s", szName, szIp);
	}
}

public onPlayerSpawnPost(const id)
{
	if (!is_user_alive(id))
		return HC_CONTINUE;

	set_entvar(id, var_health, SPAWN_HEALTH);
	sendLevelMessage(id);
	client_print(id, print_chat, "[ZPL Web] Reapareciste con %.0f de vida (nivel %d).", SPAWN_HEALTH, g_iLevel[id]);
	return HC_CONTINUE;
}

public onCmdLevel(const id)
{
	g_iLevel[id] = (g_iLevel[id] % 100) + 1;
	sendLevelMessage(id);
	client_print(id, print_chat, "[ZPL Web] Nivel de prueba: %d", g_iLevel[id]);
	return PLUGIN_HANDLED;
}

public onSrvStatus()
{
	reportApis();
	return PLUGIN_HANDLED;
}

sendLevelMessage(const id)
{
	if (!g_iMsgZplTest || !is_user_connected(id) || is_user_bot(id))
		return;

	// engfunc y no message_begin: AMXX no conoce los mensajes registrados con
	// EngFunc_RegUserMsg (no pasan por su hook) y message_begin los rechaza.
	engfunc(EngFunc_MessageBegin, MSG_ONE_UNRELIABLE, g_iMsgZplTest, Float:{ 0.0, 0.0, 0.0 }, id);
	write_byte(g_iLevel[id]);
	message_end();
}

reportApis()
{
	new bool:bReGame = is_regamedll();
	new bool:bReHlds = is_rehlds();
	server_print("[ZPL Web] ReAPI -> ReGameDLL: %s | ReHLDS: %s | msg ZPLTest id=%d",
		bReGame ? "OK" : "NO", bReHlds ? "OK" : "NO (esperado en xashds)", g_iMsgZplTest);
}

// Verifica que AMXX dispare client_disconnected en xashds (50 plugins de ZPL lo usan para guardar datos)
public client_disconnected(id, bool:bDrop, szMessage[], iMaxLen)
{
	if (!is_user_bot(id))
	{
		server_print("[ZPL Web] client_disconnected id=%d drop=%d", id, bDrop);
	}
}
