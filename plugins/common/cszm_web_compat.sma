/*
	cszm-web: compatibilidad de AMXX con xashds

	AMXX 1.10 solo dispara client_disconnected y client_remove si puede interceptar SV_DropClient
	del motor (ReHLDS o firma de gamedata). En xashds no puede: SV_DropClient tiene otra firma y
	AMXX lo informa al cargar ("client_disconnected and client_remove forwards have been disabled").
	El forward deprecado client_disconnect sí se dispara siempre (desde ClientDisconnect).

	Este plugin (con cszm_web_disconnect_compat 1), al recibir client_disconnect, llama a client_disconnected en todos los plugins que
	lo definen y a client_remove en el frame siguiente (el jugador ya salió). Si AMXX llegara a
	disparar client_disconnected por su cuenta, se detecta y no se duplica.

	Va PRIMERO en plugins.ini para que el resto vea el evento lo antes posible.
*/
#include <amxmodx>

#pragma semicolon 1

#define PLUGIN_NAME    "cszm-web: compat xashds"
#define PLUGIN_VERSION "1.0"
#define PLUGIN_AUTHOR  "CSZM"

new bool:g_bDisconnectedFired[MAX_PLAYERS + 1];
new g_iPluginSelf;
new g_pCvarEnabled;

public plugin_init()
{
	register_plugin(PLUGIN_NAME, PLUGIN_VERSION, PLUGIN_AUTHOR);
	g_iPluginSelf = get_plugin(-1);

	// Poner en 0 si el motor pasa a tener el hook (ReHLDS): AMXX ya dispara client_disconnected
	g_pCvarEnabled = create_cvar("cszm_web_disconnect_compat", "1");
}

public client_connect(id)
{
	g_bDisconnectedFired[id] = false;
}

// Se ejecuta tanto si lo dispara AMXX (motor con hook) como si lo despachamos nosotros
public client_disconnected(id, bool:bDrop, szMessage[], iMaxLen)
{
	g_bDisconnectedFired[id] = true;
}

// Deprecado en AMXX (el compilador avisa), pero es el único que xashds dispara
public client_disconnect(id)
{
	if (!get_pcvar_num(g_pCvarEnabled) || g_bDisconnectedFired[id])
	{
		return; // AMXX ya lo disparó: hook disponible, nada que hacer
	}

	g_bDisconnectedFired[id] = true;
	dispatchDisconnected(id);
	RequestFrame("onRemoveFrame", id);
}

public onRemoveFrame(id)
{
	dispatchRemove(id);
}

// client_disconnected(id, bool:drop, message[], maxlen): drop = false (no hay motivo de kick que reportar)
dispatchDisconnected(id)
{
	new szMessage[2];
	new iPlugins = get_pluginsnum();

	for (new iPlugin = 0; iPlugin < iPlugins; iPlugin++)
	{
		if (iPlugin == g_iPluginSelf)
		{
			continue;
		}

		new iFunc = get_func_id("client_disconnected", iPlugin);
		if (iFunc < 0 || callfunc_begin_i(iFunc, iPlugin) != 1)
		{
			continue;
		}

		callfunc_push_int(id);
		callfunc_push_int(false);
		callfunc_push_array(szMessage, sizeof(szMessage), false);
		callfunc_push_int(0);
		callfunc_end();
	}
}

// client_remove(id, bool:drop, const message[])
dispatchRemove(id)
{
	new iPlugins = get_pluginsnum();

	for (new iPlugin = 0; iPlugin < iPlugins; iPlugin++)
	{
		if (iPlugin == g_iPluginSelf)
		{
			continue;
		}

		new iFunc = get_func_id("client_remove", iPlugin);
		if (iFunc < 0 || callfunc_begin_i(iFunc, iPlugin) != 1)
		{
			continue;
		}

		callfunc_push_int(id);
		callfunc_push_int(false);
		callfunc_push_str("", false);
		callfunc_end();
	}
}
