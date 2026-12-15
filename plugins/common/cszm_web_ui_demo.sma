/*
	cszm-web: demostración del canal CszmUi (plantillas de modales y widgets del HUD de la página)

	Comandos (en el chat):
		/webui       menú con todo lo que se puede probar
		/webui_info  plantilla "info" con un texto largo (viaja en varios trozos)
		/webui_rank  plantilla "list" con una tabla
		/webui_cuenta plantilla "account": la página pide los datos a la API del proxy (/api/player)
		/webui_nivel suma 1 al widget de nivel
		/webui_hud   muestra u oculta el widget de nivel (arranca oculto)
		/webui_barra barra de progreso de 4 s (BarTime), como las de plugins
		/webui_centro tres avisos del centro seguidos (print_center)
		/webui_colores mensaje de chat con los colores de CS (^1 normal, ^3 equipo, ^4 verde)
		/webui_colores2 prueba de todos los caminos: print_chat, client_print_color con cada color de equipo,
		              print_center con códigos y bytes ^5..^8 (para ver qué llega)

	Es solo para probar: sacarlo de plugins.ini en el servidor de verdad.
*/
#include <amxmodx>
#include <cszm_web_ui>

#pragma semicolon 1

#define PLUGIN_NAME    "cszm-web: demo de UI"
#define PLUGIN_VERSION "1.0"
#define PLUGIN_AUTHOR  "CSZM"

new g_iLevel[MAX_PLAYERS + 1];
new bool:g_bHudVisible[MAX_PLAYERS + 1];

public plugin_precache()
{
	cszmUiPrecache();
}

public plugin_init()
{
	register_plugin(PLUGIN_NAME, PLUGIN_VERSION, PLUGIN_AUTHOR);
	register_clcmd("say /webui", "cmdMenu");
	register_clcmd("say /webui_info", "cmdInfo");
	register_clcmd("say /webui_rank", "cmdRank");
	register_clcmd("say /webui_cuenta", "cmdAccount");
	register_clcmd("say /webui_nivel", "cmdLevel");
	register_clcmd("say /webui_hud", "cmdToggleHud");
	register_clcmd("say /webui_barra", "cmdBar");
	register_clcmd("say /webui_centro", "cmdCenter");
	register_clcmd("say /webui_colores", "cmdColors");
	register_clcmd("say /webui_colores2", "cmdColorsTest");
}

public client_putinserver(id)
{
	g_iLevel[id] = 1;
	g_bHudVisible[id] = false;
}

showHud(id)
{
	new szText[32];
	formatex(szText, charsmax(szText), "Nivel %d", g_iLevel[id]);
	cszmUiHudSet(id, "nivel", szText, "top-left", "#5fbf7a");
}

public cmdMenu(id)
{
	static szData[1024];
	copy(szData, charsmax(szData), "{^"title^":^"Demo de la UI web^",^"options^":[");
	add(szData, charsmax(szData), "{^"label^":^"Texto largo^",^"detail^":^"plantilla info^",^"command^":^"say /webui_info^"},");
	add(szData, charsmax(szData), "{^"label^":^"Ranking^",^"detail^":^"plantilla list^",^"command^":^"say /webui_rank^"},");
	add(szData, charsmax(szData), "{^"label^":^"Mi cuenta^",^"detail^":^"datos del proxy^",^"command^":^"say /webui_cuenta^"},");
	add(szData, charsmax(szData), "{^"label^":^"Subir de nivel^",^"detail^":^"widget del HUD^",^"command^":^"say /webui_nivel^"},");
	add(szData, charsmax(szData), "{^"label^":^"Mostrar u ocultar widgets^",^"command^":^"say /webui_hud^"},");
	add(szData, charsmax(szData), "{^"label^":^"Comando no permitido^",^"detail^":^"la página lo rechaza^",^"command^":^"quit^"}]}");
	cszmUiOpenModal(id, "menu", szData);
	return PLUGIN_HANDLED;
}

public cmdInfo(id)
{
	new szName[32];
	get_user_name(id, szName, charsmax(szName));

	static szText[1024];
	formatex(szText, charsmax(szText), "Hola %s.^n^n", szName);
	add(szText, charsmax(szText), "Este texto lo manda el servidor con cszmUiOpenInfo() y viaja partido en varios mensajes de 180 bytes: ");
	add(szText, charsmax(szText), "el cliente los junta y la página lo muestra con la plantilla ^"info^".^n^n");
	add(szText, charsmax(szText), "Los saltos de línea, las comillas ^"así^" y las barras \ se escapan solas. ");
	add(szText, charsmax(szText), "Tampoco se puede inyectar HTML: <b>esto no sale en negrita</b>.^n^n");
	add(szText, charsmax(szText), "Se cierra con 0, Escape o el botón.");
	cszmUiOpenInfo(id, "Mensaje del servidor", szText);
	return PLUGIN_HANDLED;
}

public cmdRank(id)
{
	static szData[2048];
	new iLength = formatex(szData, charsmax(szData), "{^"title^":^"Ranking (ejemplo)^",^"columns^":[^"#^",^"Jugador^",^"Nivel^",^"Kills^"],^"rows^":[");

	new iPlayers[MAX_PLAYERS], iCount;
	get_players(iPlayers, iCount);
	for (new i = 0; i < iCount && i < 10; i++)
	{
		new szName[32], szNameJson[80];
		get_user_name(iPlayers[i], szName, charsmax(szName));
		cszmUiJsonString(szName, szNameJson, charsmax(szNameJson));
		iLength += formatex(szData[iLength], charsmax(szData) - iLength, "%s[^"%d^",%s,^"%d^",^"%d^"]",
			i ? "," : "", i + 1, szNameJson, g_iLevel[iPlayers[i]], get_user_frags(iPlayers[i]));
	}
	formatex(szData[iLength], charsmax(szData) - iLength, "],^"buttons^":[{^"label^":^"Volver^",^"command^":^"say /webui^"}]}");
	cszmUiOpenModal(id, "list", szData);
	return PLUGIN_HANDLED;
}

public cmdAccount(id)
{
	cszmUiOpenModal(id, "account", "{}");
	return PLUGIN_HANDLED;
}

public cmdLevel(id)
{
	g_iLevel[id]++;
	if (g_bHudVisible[id])
	{
		showHud(id);
	}
	client_print(id, print_chat, "[CSZM] Nivel %d", g_iLevel[id]);
	return PLUGIN_HANDLED;
}

public cmdToggleHud(id)
{
	g_bHudVisible[id] = !g_bHudVisible[id];
	if (g_bHudVisible[id])
	{
		showHud(id);
	}
	else
	{
		cszmUiHudClear(id);
	}
	return PLUGIN_HANDLED;
}

public cmdBar(id)
{
	message_begin(MSG_ONE, get_user_msgid("BarTime"), _, id);
	write_short(4);
	message_end();
	return PLUGIN_HANDLED;
}

public cmdCenter(id)
{
	client_print(id, print_center, "Primer aviso del centro");
	set_task(0.6, "taskCenterTwo", id);
	set_task(1.2, "taskCenterThree", id);
	return PLUGIN_HANDLED;
}

public taskCenterTwo(id)
{
	if (is_user_connected(id))
	{
		client_print(id, print_center, "Segundo aviso: no pisa al primero");
	}
}

public taskCenterThree(id)
{
	if (is_user_connected(id))
	{
		client_print(id, print_center, "Tercero, con acentos: ¡atención!");
	}
}

public cmdColors(id)
{
	client_print_color(id, id, "^4[CSZM]^1 Texto normal, ^3tu color de equipo^1 y ^4verde^1. Comillas ^"así^" y <b>sin HTML</b>.");
	return PLUGIN_HANDLED;
}

public cmdColorsTest(id)
{
	client_print(id, print_chat, "1 print_chat: ^4verde^1 normal ^3equipo^1 fin");
	client_print_color(id, print_team_red, "2 ^4[rojo]^1 normal ^3color rojo (print_team_red)");
	client_print_color(id, print_team_blue, "3 ^4[azul]^1 normal ^3color azul (print_team_blue)");
	client_print_color(id, print_team_grey, "4 ^4[gris]^1 normal ^3color gris (print_team_grey)");
	client_print_color(id, print_team_default, "5 ^4[propio]^1 normal ^3tu color (print_team_default)");
	client_print_color(id, id, "6 bytes extra: ^5cinco ^6seis ^7siete ^8ocho^1 fin");
	client_print(id, print_center, "^4Centro verde^1 y normal ^3y equipo");
	return PLUGIN_HANDLED;
}
