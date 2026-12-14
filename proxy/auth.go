// Cuentas de ZPL Web: login con Discord y sesión firmada.
//
// El navegador nunca ve un token: la sesión vive en una cookie HttpOnly firmada con HMAC-SHA256.
// POST /rtc exige una sesión válida y el proxy le pasa a xashds el id de la cuenta
// ("DISCORD_<id>"), que pasa a ser el authid del jugador (bans con banid / amx_ban).
//
// Variables de entorno:
//
//	ZPL_AUTH_SECRET        clave HMAC de las sesiones (>= 32 caracteres). Vacía = login apagado (cualquiera entra)
//	ZPL_PUBLIC_URL         URL pública del sitio (ej. https://zpl.example.com); arma el redirect de Discord
//	DISCORD_CLIENT_ID      app de Discord (https://discord.com/developers/applications)
//	DISCORD_CLIENT_SECRET  secreto de esa app
//	ZPL_AUTH_DEV           "1" habilita POST /auth/dev (login sin Discord, SOLO desarrollo local)
//
// Rutas:
//
//	GET  /auth/me                estado de la sesión y proveedores disponibles
//	GET  /auth/discord/login     redirige a Discord
//	GET  /auth/discord/callback  vuelve de Discord, crea la sesión y redirige a /
//	POST /auth/logout            borra la sesión
//	POST /auth/dev               {"name": "..."} (solo con ZPL_AUTH_DEV=1)
package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	sessionCookie   = "zpl_session"
	stateCookie     = "zpl_oauth_state"
	sessionLifetime = 7 * 24 * time.Hour
	discordApi      = "https://discord.com/api/v10"
	discordAuthUrl  = "https://discord.com/oauth2/authorize"
)

var (
	g_bufAuthSecret      []byte
	g_szPublicUrl        string
	g_szDiscordId        string
	g_szDiscordSecret    string
	g_bAuthDev           bool
	g_bSecureCookies     bool
	g_httpClient         = &http.Client{Timeout: 10 * time.Second}
	g_reDiscordSnowflake = regexp.MustCompile(`^[0-9]{5,25}$`)
	g_reDevName          = regexp.MustCompile(`^[a-z0-9_]{1,24}$`)
)

// Sesión firmada: base64url(json) + "." + base64url(hmac)
type session struct {
	Account string `json:"acc"`  // authid en el servidor: DISCORD_<id> o DEV_<nombre>
	Name    string `json:"name"` // nombre visible (solo para la UI)
	Expires int64  `json:"exp"`
}

func initAuth() {
	szSecret := os.Getenv("ZPL_AUTH_SECRET")
	g_szPublicUrl = strings.TrimRight(getEnv("ZPL_PUBLIC_URL", "http://localhost:5173"), "/")
	g_szDiscordId = os.Getenv("DISCORD_CLIENT_ID")
	g_szDiscordSecret = os.Getenv("DISCORD_CLIENT_SECRET")
	g_bAuthDev = os.Getenv("ZPL_AUTH_DEV") == "1"
	g_bSecureCookies = strings.HasPrefix(g_szPublicUrl, "https://")

	if szSecret == "" {
		log.Printf("auth: APAGADO (sin ZPL_AUTH_SECRET): cualquiera puede jugar, sin authid de cuenta")
		return
	}
	if len(szSecret) < 32 {
		log.Fatalf("auth: ZPL_AUTH_SECRET debe tener al menos 32 caracteres")
	}
	if !isValidPublicUrl(g_szPublicUrl) {
		log.Fatalf("auth: ZPL_PUBLIC_URL inválida (%q): tiene que ser http(s)://host[:puerto], ej. http://localhost:5173", g_szPublicUrl)
	}
	g_bufAuthSecret = []byte(szSecret)
	log.Printf("auth: discord %v | dev %v | sitio %s", isDiscordEnabled(), g_bAuthDev, g_szPublicUrl)
	// Las claves de desarrollo están en el repo (docker-compose.yml): nunca fuera de localhost
	if strings.HasPrefix(szSecret, "dev-local-only") && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("auth: ZPL_AUTH_SECRET es la de desarrollo y el sitio no es local: definir una propia en server/.env")
	}
	if g_bAuthDev && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("auth: ZPL_AUTH_DEV=1 solo se permite con ZPL_PUBLIC_URL local (localhost / 127.0.0.1), no en %s", g_szPublicUrl)
	}
	if g_bAuthDev {
		log.Printf("auth: ATENCIÓN ZPL_AUTH_DEV=1: cualquiera puede entrar con el nombre que quiera. Nunca en producción.")
	}
}

func isValidPublicUrl(szUrl string) bool {
	parsed, err := url.Parse(szUrl)
	if err != nil {
		return false
	}
	return (parsed.Scheme == "http" || parsed.Scheme == "https") && parsed.Hostname() != "" && parsed.Path == ""
}

func isLocalUrl(szUrl string) bool {
	parsed, err := url.Parse(szUrl)
	if err != nil {
		return false
	}
	szHost := parsed.Hostname()
	return szHost == "localhost" || szHost == "127.0.0.1" || szHost == "::1"
}

func isAuthEnabled() bool    { return g_bufAuthSecret != nil }
func isDiscordEnabled() bool { return g_szDiscordId != "" && g_szDiscordSecret != "" }

func registerAuthRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /auth/me", handleAuthMe)
	mux.HandleFunc("POST /auth/logout", handleAuthLogout)
	if !isAuthEnabled() {
		return
	}
	if isDiscordEnabled() {
		mux.HandleFunc("GET /auth/discord/login", handleDiscordLogin)
		mux.HandleFunc("GET /auth/discord/callback", handleDiscordCallback)
	}
	if g_bAuthDev {
		mux.HandleFunc("POST /auth/dev", handleDevLogin)
	}
}

// ---------------------------------------------------------------------------------------------
// Sesión

func signSession(sess session) string {
	bufPayload, _ := json.Marshal(sess)
	szPayload := base64.RawURLEncoding.EncodeToString(bufPayload)
	return szPayload + "." + base64.RawURLEncoding.EncodeToString(computeMac(szPayload))
}

func computeMac(szPayload string) []byte {
	mac := hmac.New(sha256.New, g_bufAuthSecret)
	mac.Write([]byte(szPayload))
	return mac.Sum(nil)
}

func parseSession(szToken string) (session, error) {
	var sess session
	szPayload, szMac, bOk := strings.Cut(szToken, ".")
	if !bOk {
		return sess, errors.New("formato")
	}
	bufMac, err := base64.RawURLEncoding.DecodeString(szMac)
	if err != nil || !hmac.Equal(bufMac, computeMac(szPayload)) {
		return sess, errors.New("firma")
	}
	bufPayload, err := base64.RawURLEncoding.DecodeString(szPayload)
	if err != nil || json.Unmarshal(bufPayload, &sess) != nil {
		return sess, errors.New("contenido")
	}
	if time.Now().Unix() > sess.Expires {
		return sess, errors.New("vencida")
	}
	return sess, nil
}

// Sesión del pedido; ok=false si no hay o es inválida
func getRequestSession(r *http.Request) (session, bool) {
	if !isAuthEnabled() {
		return session{}, false
	}
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return session{}, false
	}
	sess, err := parseSession(cookie.Value)
	return sess, err == nil
}

func setSessionCookie(w http.ResponseWriter, szAccount, szName string) {
	sess := session{Account: szAccount, Name: szName, Expires: time.Now().Add(sessionLifetime).Unix()}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: signSession(sess), Path: "/",
		MaxAge: int(sessionLifetime.Seconds()), HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode,
	})
	log.Printf("auth: sesión iniciada %s", szAccount)
}

func clearCookie(w http.ResponseWriter, szName, szPath string) {
	http.SetCookie(w, &http.Cookie{Name: szName, Value: "", Path: szPath, MaxAge: -1, HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode})
}

// ---------------------------------------------------------------------------------------------
// Rutas

func handleAuthMe(w http.ResponseWriter, r *http.Request) {
	sess, bLogged := getRequestSession(r)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(map[string]any{
		"required":  false, // el login es opcional: sin sesión se juega como invitado
		"logged":    bLogged,
		"account":   sess.Account,
		"name":      sess.Name,
		"providers": map[string]bool{"discord": isAuthEnabled() && isDiscordEnabled(), "dev": isAuthEnabled() && g_bAuthDev},
	})
}

func handleAuthLogout(w http.ResponseWriter, _ *http.Request) {
	clearCookie(w, sessionCookie, "/")
	w.WriteHeader(http.StatusNoContent)
}

func handleDevLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		http.Error(w, "pedido inválido", http.StatusBadRequest)
		return
	}
	szName := strings.ToLower(strings.TrimSpace(body.Name))
	if !g_reDevName.MatchString(szName) {
		http.Error(w, "nombre: 1 a 24 de a-z, 0-9, _", http.StatusBadRequest)
		return
	}
	setSessionCookie(w, "DEV_"+szName, szName)
	w.WriteHeader(http.StatusNoContent)
}

func handleDiscordLogin(w http.ResponseWriter, r *http.Request) {
	bufState := make([]byte, 16)
	rand.Read(bufState)
	szState := hex.EncodeToString(bufState)

	http.SetCookie(w, &http.Cookie{
		Name: stateCookie, Value: szState, Path: "/auth/discord", MaxAge: 600,
		HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode,
	})
	query := url.Values{
		"client_id":     {g_szDiscordId},
		"redirect_uri":  {getDiscordRedirectUri()},
		"response_type": {"code"},
		"scope":         {"identify"},
		"state":         {szState},
		"prompt":        {"none"},
	}
	http.Redirect(w, r, discordAuthUrl+"?"+query.Encode(), http.StatusFound)
}

func getDiscordRedirectUri() string {
	return g_szPublicUrl + "/auth/discord/callback"
}

func handleDiscordCallback(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(stateCookie)
	szState := r.URL.Query().Get("state")
	if err != nil || szState == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(szState)) != 1 {
		http.Error(w, "login vencido o inválido: volvé a intentar", http.StatusBadRequest)
		return
	}
	clearCookie(w, stateCookie, "/auth/discord")

	szCode := r.URL.Query().Get("code")
	if szCode == "" {
		// El usuario canceló en Discord
		http.Redirect(w, r, "/?login=cancelado", http.StatusFound)
		return
	}

	szAccessToken, err := exchangeDiscordCode(szCode)
	if err != nil {
		log.Printf("auth: discord token: %v", err)
		http.Error(w, "Discord no respondió, probá de nuevo", http.StatusBadGateway)
		return
	}
	szUserId, szName, err := getDiscordUser(szAccessToken)
	if err != nil {
		log.Printf("auth: discord usuario: %v", err)
		http.Error(w, "Discord no respondió, probá de nuevo", http.StatusBadGateway)
		return
	}

	setSessionCookie(w, "DISCORD_"+szUserId, szName)
	http.Redirect(w, r, "/", http.StatusFound)
}

func exchangeDiscordCode(szCode string) (string, error) {
	form := url.Values{
		"client_id":     {g_szDiscordId},
		"client_secret": {g_szDiscordSecret},
		"grant_type":    {"authorization_code"},
		"code":          {szCode},
		"redirect_uri":  {getDiscordRedirectUri()},
	}
	resp, err := g_httpClient.PostForm(discordApi+"/oauth2/token", form)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("estado %d", resp.StatusCode)
	}
	var body struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 64*1024)).Decode(&body); err != nil || body.AccessToken == "" {
		return "", errors.New("respuesta sin access_token")
	}
	return body.AccessToken, nil
}

func getDiscordUser(szAccessToken string) (string, string, error) {
	req, _ := http.NewRequest(http.MethodGet, discordApi+"/users/@me", nil)
	req.Header.Set("Authorization", "Bearer "+szAccessToken)
	resp, err := g_httpClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("estado %d", resp.StatusCode)
	}
	var user struct {
		Id         string `json:"id"`
		Username   string `json:"username"`
		GlobalName string `json:"global_name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 64*1024)).Decode(&user); err != nil {
		return "", "", err
	}
	if !g_reDiscordSnowflake.MatchString(user.Id) {
		return "", "", errors.New("id de Discord inválido")
	}
	szName := user.GlobalName
	if szName == "" {
		szName = user.Username
	}
	return user.Id, szName, nil
}
