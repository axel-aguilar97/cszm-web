// Cuentas de cszm-web: login con Discord y sesión firmada.
//
// El navegador nunca ve un token: la sesión vive en una cookie HttpOnly firmada con HMAC-SHA256.
// POST /rtc exige una sesión válida y el proxy le pasa a xashds el id de la cuenta
// ("DISCORD_<id>"), que pasa a ser el authid del jugador (bans con banid / amx_ban).
//
// Variables de entorno:
//
//	CSZM_AUTH_SECRET        clave HMAC de las sesiones (>= 32 caracteres). Vacía = login apagado (cualquiera entra)
//	CSZM_PUBLIC_URL         URL pública del sitio (ej. https://cszm.example.com); arma el redirect de Discord
//	DISCORD_CLIENT_ID      app de Discord (https://discord.com/developers/applications)
//	DISCORD_CLIENT_SECRET  secreto de esa app
//	CSZM_AUTH_DEV           "1" habilita POST /auth/dev (login sin Discord, SOLO desarrollo local)
//
// Rutas:
//
//	GET  /auth/me                estado de la sesión y proveedores disponibles
//	GET  /auth/discord/login     redirige a Discord (?popup=1: login en una ventana emergente, ver abajo)
//	GET  /auth/discord/callback  vuelve de Discord, crea la sesión y redirige a /
//
// Login en ventana emergente (para no cortar la partida): con ?popup=1 el callback no redirige.
// Responde una página mínima que avisa el resultado a la página del juego por BroadcastChannel
// ("cszm-auth", mismo origen) y se cierra sola.
//
//	POST /auth/logout            borra la sesión
//	POST /auth/dev               {"name": "..."} (solo con CSZM_AUTH_DEV=1)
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
	"html"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	sessionCookie   = "cszm_session"
	stateCookie     = "cszm_oauth_state"
	popupCookie     = "cszm_oauth_popup"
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
	szSecret := os.Getenv("CSZM_AUTH_SECRET")
	g_szPublicUrl = strings.TrimRight(getEnv("CSZM_PUBLIC_URL", "http://localhost:5173"), "/")
	g_szDiscordId = os.Getenv("DISCORD_CLIENT_ID")
	g_szDiscordSecret = os.Getenv("DISCORD_CLIENT_SECRET")
	g_bAuthDev = os.Getenv("CSZM_AUTH_DEV") == "1"
	g_bSecureCookies = strings.HasPrefix(g_szPublicUrl, "https://")

	if szSecret == "" {
		log.Printf("auth: APAGADO (sin CSZM_AUTH_SECRET): cualquiera puede jugar, sin authid de cuenta")
		return
	}
	if len(szSecret) < 32 {
		log.Fatalf("auth: CSZM_AUTH_SECRET debe tener al menos 32 caracteres")
	}
	if !isValidPublicUrl(g_szPublicUrl) {
		log.Fatalf("auth: CSZM_PUBLIC_URL inválida (%q): tiene que ser http(s)://host[:puerto], ej. http://localhost:5173", g_szPublicUrl)
	}
	g_bufAuthSecret = []byte(szSecret)
	log.Printf("auth: discord %v | dev %v | sitio %s", isDiscordEnabled(), g_bAuthDev, g_szPublicUrl)
	// Las claves de desarrollo están en el repo (docker-compose.yml): nunca fuera de localhost
	if strings.HasPrefix(szSecret, "dev-local-only") && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("auth: CSZM_AUTH_SECRET es la de desarrollo y el sitio no es local: definir una propia en server/.env")
	}
	if g_bAuthDev && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("auth: CSZM_AUTH_DEV=1 solo se permite con CSZM_PUBLIC_URL local (localhost / 127.0.0.1), no en %s", g_szPublicUrl)
	}
	if g_bAuthDev {
		log.Printf("auth: ATENCIÓN CSZM_AUTH_DEV=1: cualquiera puede entrar con el nombre que quiera. Nunca en producción.")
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
	if err != nil {
		return session{}, false
	}
	// Una cuenta de prueba solo vale mientras el login de prueba esté prendido
	if strings.HasPrefix(sess.Account, "DEV_") && !g_bAuthDev {
		return session{}, false
	}
	return sess, true
}

func setSessionCookie(w http.ResponseWriter, szAccount, szName string) {
	sess := session{Account: szAccount, Name: szName, Expires: time.Now().Add(sessionLifetime).Unix()}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: signSession(sess), Path: "/",
		MaxAge: int(sessionLifetime.Seconds()), HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode,
	})
	log.Printf("auth: sesión iniciada %s", szAccount)
	dbSaveAccount(szAccount, szName)
}

func clearCookie(w http.ResponseWriter, szName, szPath string) {
	http.SetCookie(w, &http.Cookie{Name: szName, Value: "", Path: szPath, MaxAge: -1, HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode})
}

// ---------------------------------------------------------------------------------------------
// Rutas

func handleAuthMe(w http.ResponseWriter, r *http.Request) {
	sess, bLogged := getRequestSession(r)
	// Nickname de la cuenta (nickname.go): vacío si es invitado o si la base está apagada
	nickname := nicknameState{}
	bNicknames := false
	if bLogged {
		nickname, bNicknames = getAccountNickname(sess.Account, sess.Name)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(map[string]any{
		"logged":   bLogged,
		"account":  sess.Account,
		"name":     sess.Name,
		"nickname": nickname.szNickname,
		// Próximo cambio de nickname permitido (RFC 3339, UTC); vacío = puede cambiarlo ahora
		"nicknameNextChange": formatNextChange(nickname),
		"nicknames":          bNicknames,
		"providers":          map[string]bool{"discord": isAuthEnabled() && isDiscordEnabled(), "dev": isAuthEnabled() && g_bAuthDev},
		// Acceso al sitio (access.go): la página deshabilita "Jugar" y muestra el motivo
		"access": map[string]any{"mode": g_szSiteAccess, "denied": checkAccess(r)},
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
	if r.URL.Query().Get("popup") == "1" {
		http.SetCookie(w, &http.Cookie{
			Name: popupCookie, Value: "1", Path: "/auth/discord", MaxAge: 600,
			HttpOnly: true, Secure: g_bSecureCookies, SameSite: http.SameSiteLaxMode,
		})
	} else {
		clearCookie(w, popupCookie, "/auth/discord")
	}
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

// Resultado del login de Discord. En ventana emergente siempre responde la página que avisa y se cierra;
// si no, redirige al inicio o muestra el error como antes.
func finishDiscordLogin(w http.ResponseWriter, r *http.Request, bPopup bool, iStatus int, szMessage string) {
	if bPopup {
		writeLoginPopupResult(w, iStatus == http.StatusOK, szMessage)
		return
	}
	switch iStatus {
	case http.StatusOK:
		http.Redirect(w, r, "/", http.StatusFound)
	case http.StatusNoContent: // cancelado en Discord
		http.Redirect(w, r, "/?login=cancelado", http.StatusFound)
	default:
		http.Error(w, szMessage, iStatus)
	}
}

// Página mínima de la ventana emergente: avisa por BroadcastChannel y se cierra
func writeLoginPopupResult(w http.ResponseWriter, bOk bool, szMessage string) {
	bufResult, _ := json.Marshal(map[string]any{"type": "login", "ok": bOk, "message": szMessage}) // escapa < y >
	szText := "Listo: ya podés volver al juego."
	if !bOk {
		szText = szMessage
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintf(w, `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Counter-Strike-Zombies: Web</title></head>
<body style="margin:0;display:grid;place-items:center;height:100vh;background:#0c0f0d;color:#dfe6e1;font:16px system-ui,sans-serif">
<p>%s</p>
<script>
try { new BroadcastChannel("cszm-auth").postMessage(%s); } catch (error) {}
setTimeout(function () { window.close(); }, %d);
</script>
</body></html>`, html.EscapeString(szText), bufResult, map[bool]int{true: 300, false: 2500}[bOk])
}

func handleDiscordCallback(w http.ResponseWriter, r *http.Request) {
	bPopup := false
	if popup, err := r.Cookie(popupCookie); err == nil && popup.Value == "1" {
		bPopup = true
		clearCookie(w, popupCookie, "/auth/discord")
	}

	cookie, err := r.Cookie(stateCookie)
	szState := r.URL.Query().Get("state")
	if err != nil || szState == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(szState)) != 1 {
		finishDiscordLogin(w, r, bPopup, http.StatusBadRequest, "Login vencido o inválido: volvé a intentar.")
		return
	}
	clearCookie(w, stateCookie, "/auth/discord")

	szCode := r.URL.Query().Get("code")
	if szCode == "" {
		// El usuario canceló en Discord
		finishDiscordLogin(w, r, bPopup, http.StatusNoContent, "Login cancelado.")
		return
	}

	szAccessToken, err := exchangeDiscordCode(szCode)
	if err != nil {
		log.Printf("auth: discord token: %v", err)
		finishDiscordLogin(w, r, bPopup, http.StatusBadGateway, "Discord no respondió, probá de nuevo.")
		return
	}
	szUserId, szName, err := getDiscordUser(szAccessToken)
	if err != nil {
		log.Printf("auth: discord usuario: %v", err)
		finishDiscordLogin(w, r, bPopup, http.StatusBadGateway, "Discord no respondió, probá de nuevo.")
		return
	}

	setSessionCookie(w, "DISCORD_"+szUserId, szName)
	finishDiscordLogin(w, r, bPopup, http.StatusOK, "")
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
