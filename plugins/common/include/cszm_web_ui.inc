/*
	cszm-web: canal del servidor a la UI de la página (modales por plantilla y widgets del HUD)

	Uso:
		#include <cszm_web_ui>

		public plugin_precache()
		{
			cszmUiPrecache(); // registra el mensaje "CszmUi" (una vez por plugin; repetirlo no hace daño)
		}

		cszmUiHudSet(id, "nivel", "Nivel 25", "top-left", "#5fbf7a");
		cszmUiOpenInfo(id, "Bienvenido", "Texto largo...");
		cszmUiOpenModal(id, "list", "{^"title^":^"Top^",^"columns^":[^"Jugador^",^"Nivel^"],^"rows^":[[^"Ana^",^"30^"]]}");

	id 0 = todos los jugadores. Los clientes de CS 1.6 normales ignoran el mensaje.

	Cómo viaja: un mensaje de usuario tiene tope de 192 bytes, así que el texto "<tipo>^t<json>" se parte en trozos de
	CSZM_UI_CHUNK bytes: byte secuencia | byte banderas (1 primero, 2 último) | string trozo. El cliente los junta
	(hasta 16 KB) y la página recibe el evento "srv.<tipo>" con el JSON.

	Tipos que entiende la página (web/src/ui/server.ts):
		modal        {"template":"info|list|menu|account|...", "data":{...}}
		modal.close  {}
		hud.set      {"id":"nivel","text":"Nivel 25","pos":"top-left|top-right|bottom-left|bottom-right|center","color":"#rrggbb"}
		hud.remove   {"id":"nivel"}
		hud.clear    {}

	Botones con comandos: la página solo ejecuta los que acepta su lista (SERVER_COMMANDS en web/src/ui/cstrike.ts),
	por defecto "say /algo", "say_team /algo", "menuselect N" y comandos "cszm_...".

	Nota de escapes: en AMXX el carácter de escape es ^ (^" es una comilla). Para textos que vienen del jugador o de
	la base, usar cszmUiJsonString(), que escapa comillas, barras y saltos de línea.
*/

#if defined _cszm_web_ui_included
	#endinput
#endif
#define _cszm_web_ui_included

#include <amxmodx>
#include <fakemeta>

#define CSZM_UI_MSG_NAME   "CszmUi"
#define CSZM_UI_CHUNK      180
#define CSZM_UI_FLAG_FIRST 1
#define CSZM_UI_FLAG_LAST  2
#define CSZM_UI_MAX_JSON   4096

// En plugin_precache: registra el mensaje (si otro plugin ya lo hizo, el motor devuelve el mismo id).
// get_user_msgid() no lo ve (AMXX solo anota los que registra el juego): el id se guarda acá.
stock cszmUiPrecache()
{
	cszmUiMsgId(engfunc(EngFunc_RegUserMsg, CSZM_UI_MSG_NAME, -1));
}

stock cszmUiMsgId(iSet = 0)
{
	static iMsgId;
	if (iSet > 0)
	{
		iMsgId = iSet;
	}
	return iMsgId;
}

// Manda "<tipo>\t<json>" a un jugador (id > 0) o a todos (id 0)
stock cszmUiSend(id, const szType[], const szJson[])
{
	static iSequence;
	new iMsgId = cszmUiMsgId();
	if (!iMsgId)
	{
		log_amx("[CszmUi] falta cszmUiPrecache() en plugin_precache: no se manda ^"%s^"", szType);
		return 0;
	}
	if (id && (!is_user_connected(id) || is_user_bot(id)))
	{
		return 0;
	}

	static szPayload[CSZM_UI_MAX_JSON + 64];
	new iLength = formatex(szPayload, charsmax(szPayload), "%s^t%s", szType, szJson);
	iSequence = (iSequence + 1) & 255;

	new szChunk[CSZM_UI_CHUNK + 1];
	new iPos = 0;
	do
	{
		new iChunk = min(CSZM_UI_CHUNK, iLength - iPos);
		copy(szChunk, iChunk, szPayload[iPos]);

		new iFlags = 0;
		if (iPos == 0)
		{
			iFlags |= CSZM_UI_FLAG_FIRST;
		}
		if (iPos + iChunk >= iLength)
		{
			iFlags |= CSZM_UI_FLAG_LAST;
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
stock cszmUiJsonString(const szText[], szOut[], iOutLen)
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
stock cszmUiOpenModal(id, const szTemplate[], const szDataJson[])
{
	static szJson[CSZM_UI_MAX_JSON];
	new szTemplateJson[64];
	cszmUiJsonString(szTemplate, szTemplateJson, charsmax(szTemplateJson));
	formatex(szJson, charsmax(szJson), "{^"template^":%s,^"data^":%s}", szTemplateJson, szDataJson);
	return cszmUiSend(id, "modal", szJson);
}

// Atajo: plantilla "info" con título y texto (los ^n son saltos de línea)
stock cszmUiOpenInfo(id, const szTitle[], const szText[])
{
	static szData[CSZM_UI_MAX_JSON];
	static szTextJson[CSZM_UI_MAX_JSON - 256];
	new szTitleJson[128];
	cszmUiJsonString(szTitle, szTitleJson, charsmax(szTitleJson));
	cszmUiJsonString(szText, szTextJson, charsmax(szTextJson));
	formatex(szData, charsmax(szData), "{^"title^":%s,^"text^":%s}", szTitleJson, szTextJson);
	return cszmUiOpenModal(id, "info", szData);
}

stock cszmUiCloseModal(id)
{
	return cszmUiSend(id, "modal.close", "{}");
}

// Widget persistente del HUD: se crea o se actualiza por id. szPos: top-left, top-right, bottom-left, bottom-right, center
stock cszmUiHudSet(id, const szWidget[], const szText[], const szPos[] = "top-left", const szColor[] = "")
{
	new szJson[512], szIdJson[64], szTextJson[320], szPosJson[32], szColorJson[32];
	cszmUiJsonString(szWidget, szIdJson, charsmax(szIdJson));
	cszmUiJsonString(szText, szTextJson, charsmax(szTextJson));
	cszmUiJsonString(szPos, szPosJson, charsmax(szPosJson));
	cszmUiJsonString(szColor, szColorJson, charsmax(szColorJson));
	formatex(szJson, charsmax(szJson), "{^"id^":%s,^"text^":%s,^"pos^":%s,^"color^":%s}", szIdJson, szTextJson, szPosJson, szColorJson);
	return cszmUiSend(id, "hud.set", szJson);
}

stock cszmUiHudRemove(id, const szWidget[])
{
	new szJson[96], szIdJson[64];
	cszmUiJsonString(szWidget, szIdJson, charsmax(szIdJson));
	formatex(szJson, charsmax(szJson), "{^"id^":%s}", szIdJson);
	return cszmUiSend(id, "hud.remove", szJson);
}

stock cszmUiHudClear(id)
{
	return cszmUiSend(id, "hud.clear", "{}");
}
