package main

// API para las plantillas de la página (web/src/ui/templates.ts): datos que no vienen del servidor de juego sino
// de la base (cuenta, rankings, estadísticas). Todo con la sesión del jugador (cookie firmada de auth.go): el
// navegador no manda ningún id propio, así nadie puede pedir datos de otra cuenta.
//
// Todavía no hay base de datos: /api/player devuelve lo que sabe la sesión. Los endpoints de la base van acá,
// con withPlayer() para leer la cuenta.

import (
	"encoding/json"
	"net/http"
	"strings"
)

type apiPlayer struct {
	Logged   bool   `json:"logged"`
	Account  string `json:"account"`  // authid en el servidor: DISCORD_<id> o DEV_<nombre>; vacío si es invitado
	Name     string `json:"name"`
	Provider string `json:"provider"` // discord, dev o vacío
}

func registerApiRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/player", withPlayer(func(w http.ResponseWriter, _ *http.Request, player apiPlayer) {
		writeApiJson(w, http.StatusOK, player)
	}))
	// Cualquier otra ruta de /api: 404 en JSON (la página muestra el error en la plantilla)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeApiJson(w, http.StatusNotFound, map[string]string{"error": "no existe"})
	})
}

// Pasa al handler la cuenta de la sesión (o un invitado si no hay sesión válida)
func withPlayer(handler func(http.ResponseWriter, *http.Request, apiPlayer)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		player := apiPlayer{}
		if sess, bLogged := getRequestSession(r); bLogged {
			player = apiPlayer{Logged: true, Account: sess.Account, Name: sess.Name, Provider: providerOf(sess.Account)}
		}
		handler(w, r, player)
	}
}

func providerOf(szAccount string) string {
	switch {
	case strings.HasPrefix(szAccount, "DISCORD_"):
		return "discord"
	case strings.HasPrefix(szAccount, "DEV_"):
		return "dev"
	}
	return ""
}

func writeApiJson(w http.ResponseWriter, iStatus int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(iStatus)
	json.NewEncoder(w).Encode(value)
}
