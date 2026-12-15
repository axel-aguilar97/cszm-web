/*
	ZPL Web: canal del servidor a la UI de la página (modales por plantilla y widgets del HUD)

	Uso:
		#include <zpl_web_ui>

		public plugin_precache()
		{
			zplUiPrecache(); // registra el mensaje "ZplUi" (una vez por plugin; repetirlo no hace daño)
		}

		zplUiHudSet(id, "nivel", "Nivel 25", "top-left", "#5fbf7a");
		zplUiOpenInfo(id, "Bienvenido", "Texto largo...");
		zplUiOpenModal(id, "list", "{^"title^":^"Top^",^"columns^":[^"Jugador^",^"Nivel^"],^"rows^":[[^"Ana^",^"30^"]]}");

	id 0 = todos los jugadores. Los clientes de CS 1.6 normales ignoran el mensaje.

	Cómo viaja: un mensaje de usuario tiene tope de 192 bytes, así que el texto "<tipo>^t<json>" se parte en trozos de
	ZPL_UI_CHUNK bytes: byte secuencia | byte banderas (1 primero, 2 último) | string trozo. El cliente los junta
	(hasta 16 KB) y la página recibe el evento "srv.<tipo>" con el JSON.

	Tipos que entiende la página (web/src/ui/server.ts):
		modal        {"template":"info|list|menu|account|...", "data":{...}}
		modal.close  {}
		hud.set      {"id":"nivel","text":"Nivel 25","pos":"top-left|top-right|bottom-left|bottom-right|center","color":"#rrggbb"}
		hud.remove   {"id":"nivel"}
		hud.clear    {}

	Botones con comandos: la página solo ejecuta los que acepta su lista (SERVER_COMMANDS en web/src/ui/cstrike.ts),
	por defecto "say /algo", "say_team /algo", "menuselect N" y comandos "zpl_...".

	Nota de escapes: en AMXX el carácter de escape es ^ (^" es una comilla). Para textos que vienen del jugador o de
	la base, usar zplUiJsonString(), que escapa comillas, barras y saltos de línea.
*/

#if defined _zpl_web_ui_included
	#endinput
#endif
#define _zpl_web_ui_included

#include <amxmodx>
#include <fakemeta>

#define ZPL_UI_MSG_NAME   "ZplUi"
#define ZPL_UI_CHUNK      180
#define ZPL_UI_FLAG_FIRST 1
#define ZPL_UI_FLAG_LAST  2
#define ZPL_UI_MAX_JSON   4096

// En plugin_precache: registra el mensaje (si otro plugin ya lo hizo, el motor devuelve el mismo id).
// get_user_msgid() no lo ve (AMXX solo anota los que registra el juego): el id se guarda acá.
stock zplUiPrecache()
{
	zplUiMsgId(engfunc(EngFunc_RegUserMsg, ZPL_UI_MSG_NAME, -1));
}

stock zplUiMsgId(iSet = 0)
{
	static iMsgId;
	if (iSet > 0)
	{
		iMsgId = iSet;
	}
	return iMsgId;
}

// Manda "<tipo>\t<json>" a un jugador (id > 0) o a todos (id 0)
stock zplUiSend(id, const szType[], const szJson[])
{
	static iSequence;
	new iMsgId = zplUiMsgId();
	if (!iMsgId)
	{
		log_amx("[ZplUi] falta zplUiPrecache() en plugin_precache: no se manda ^"%s^"", szType);
		return 0;
	}
	if (id && (!is_user_connected(id) || is_user_bot(id)))
	{
		return 0;
	}

	static szPayload[ZPL_UI_MAX_JSON + 64];
	new iLength = formatex(szPayload, charsmax(szPayload), "%s^t%s", szType, szJson);
	iSequence = (iSequence + 1) & 255;

	new szChunk[ZPL_UI_CHUNK + 1];
	new iPos = 0;
	do
	{
		new iChunk = min(ZPL_UI_CHUNK, iLength - iPos);
		copy(szChunk, iChunk, szPayload[iPos]);

		new iFlags = 0;
		if (iPos == 0)
		{
			iFlags |= ZPL_UI_FLAG_FIRST;
		}
		if (iPos + iChunk >= iLength)
		{
			iFlags |= ZPL_UI_FLAG_LAST;
		}

		message_begin(id ? MSG_ONE : MSG_ALL, iMsgId, _, id);
		write_byte(iSequence);
		write_byte(iFlags);
		write_string(szChunk);
		message_end();

		iPos += iChunk;
	}
	while (iPos < iLength);
	return 1;
}

// Escribe szText como string JSON (con comillas) en szOut
stock zplUiJsonString(const szText[], szOut[], iOutLen)
{
	new iOut = 0;
	if (iOutLen < 3)
	{
		szOut[0] = EOS;
		return 0;
	}
	szOut[iOut++] = '^"';
	for (new i = 0; szText[i] != EOS && iOut < iOutLen - 3; i++)
	{
		new c = szText[i];
		switch (c)
		{
			case '^"', '\':
			{
				szOut[iOut++] = '\';
				szOut[iOut++] = c;
			}
			case '^n':
			{
				szOut[iOut++] = '\';
				szOut[iOut++] = 'n';
			}
			case '^r', '^t':
			{
				szOut[iOut++] = ' ';
			}
			default:
			{
				if (c >= 32 || c < 0)
				{
					szOut[iOut++] = c;
				}
			}
		}
	}
	szOut[iOut++] = '^"';
	szOut[iOut] = EOS;
	return iOut;
}

// Abre una plantilla de la página con datos (szDataJson es un objeto JSON)
stock zplUiOpenModal(id, const szTemplate[], const szDataJson[])
{
	static szJson[ZPL_UI_MAX_JSON];
	new szTemplateJson[64];
	zplUiJsonString(szTemplate, szTemplateJson, charsmax(szTemplateJson));
	formatex(szJson, charsmax(szJson), "{^"template^":%s,^"data^":%s}", szTemplateJson, szDataJson);
	return zplUiSend(id, "modal", szJson);
}

// Atajo: plantilla "info" con título y texto (los ^n son saltos de línea)
stock zplUiOpenInfo(id, const szTitle[], const szText[])
{
	static szData[ZPL_UI_MAX_JSON];
	static szTextJson[ZPL_UI_MAX_JSON - 256];
	new szTitleJson[128];
	zplUiJsonString(szTitle, szTitleJson, charsmax(szTitleJson));
	zplUiJsonString(szText, szTextJson, charsmax(szTextJson));
	formatex(szData, charsmax(szData), "{^"title^":%s,^"text^":%s}", szTitleJson, szTextJson);
	return zplUiOpenModal(id, "info", szData);
}

stock zplUiCloseModal(id)
{
	return zplUiSend(id, "modal.close", "{}");
}

// Widget persistente del HUD: se crea o se actualiza por id. szPos: top-left, top-right, bottom-left, bottom-right, center
stock zplUiHudSet(id, const szWidget[], const szText[], const szPos[] = "top-left", const szColor[] = "")
{
	new szJson[512], szIdJson[64], szTextJson[320], szPosJson[32], szColorJson[32];
	zplUiJsonString(szWidget, szIdJson, charsmax(szIdJson));
	zplUiJsonString(szText, szTextJson, charsmax(szTextJson));
	zplUiJsonString(szPos, szPosJson, charsmax(szPosJson));
	zplUiJsonString(szColor, szColorJson, charsmax(szColorJson));
	formatex(szJson, charsmax(szJson), "{^"id^":%s,^"text^":%s,^"pos^":%s,^"color^":%s}", szIdJson, szTextJson, szPosJson, szColorJson);
	return zplUiSend(id, "hud.set", szJson);
}

stock zplUiHudRemove(id, const szWidget[])
{
	new szJson[96], szIdJson[64];
	zplUiJsonString(szWidget, szIdJson, charsmax(szIdJson));
	formatex(szJson, charsmax(szJson), "{^"id^":%s}", szIdJson);
	return zplUiSend(id, "hud.remove", szJson);
}

stock zplUiHudClear(id)
{
	return zplUiSend(id, "hud.clear", "{}");
}
