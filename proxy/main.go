// zpl-proxy: puente WebRTC DataChannel <-> UDP para ZPL Web.
//
// Cada navegador abre un PeerConnection con un DataChannel no confiable ("game").
// El proxy abre un socket UDP propio por jugador hacia el servidor elegido y copia paquetes en ambos sentidos.
// Puede haber varios servidores (servers.go): la página elige uno en el inicio.
//
// Señalización (sin trickle): POST /rtc  {"sdp": "...", "type": "offer", "server": "<id>"}  ->  {"sdp": "...", "type": "answer"}
// El login (ver auth.go) es opcional: con cookie de sesión se juega con la cuenta (una sesión de juego por
// cuenta); sin ella, como invitado (con tope de sesiones por IP).
//
// Variables de entorno:
//
//	ZPL_HTTP_ADDR     escucha HTTP de señalización (default ":8080")
//	ZPL_ICE_PORT      puerto UDP único para todo el tráfico WebRTC (default 8443)
//	ZPL_PUBLIC_IP     IP que se anuncia a los navegadores (default "127.0.0.1", desarrollo local)
//	ZPL_MAX_SESSIONS  límite de jugadores simultáneos (default 64)
//	ZPL_MAX_GUESTS_PER_IP  partidas de invitado a la vez desde una misma IP (default 4)
//	ZPL_PROXY_SECRET  secreto compartido con xashds (sv_zpl_proxy_secret) para informar IP real y cuenta
//	(servidores: ver servers.go; login: ver auth.go)
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/webrtc/v4"
)

const (
	maxPacketSize      = 4096 // NET_MAX_FRAGMENT del motor es menor; margen de sobra
	udpIdleTimeout     = 2 * time.Minute
	realIpCommand      = "zplrealip" // ver engine/server/sv_zplweb.c
	dropCommand        = "zpldrop"   // el jugador cerró el canal: liberar su slot ya
	proxyCommandPrefix = "zpl"       // comandos reservados al proxy
)

// Encabezado de paquete fuera de banda de GoldSrc/Xash
var g_bufOutOfBand = []byte{0xff, 0xff, 0xff, 0xff}

var (
	g_szProxySecret string
	g_iMaxSessions  int64
	g_iSessionCount atomic.Int64
	g_api           *webrtc.API

	// Una sesión de juego por cuenta: entrar de nuevo cierra la anterior
	g_accountMutex    sync.Mutex
	g_accountSessions = map[string]accountSession{}
	g_iNextSessionId  atomic.Uint64

	// Invitados (sin login): tope de sesiones a la vez por IP, para que nadie llene el servidor solo
	g_iMaxGuestsPerIp int
	g_guestMutex      sync.Mutex
	g_guestsByIp      = map[string]int{}
)

type accountSession struct {
	iId          uint64
	closeSession func(string)
}

type signalMessage struct {
	Sdp    string `json:"sdp"`
	Type   string `json:"type"`
	Server string `json:"server,omitempty"` // id del servidor (solo en la oferta)
}

func getEnv(szKey, szDefault string) string {
	if szValue := os.Getenv(szKey); szValue != "" {
		return szValue
	}
	return szDefault
}

func main() {
	g_szProxySecret = os.Getenv("ZPL_PROXY_SECRET")
	szHttpAddr := getEnv("ZPL_HTTP_ADDR", ":8080")
	szPublicIp := getEnv("ZPL_PUBLIC_IP", "127.0.0.1")

	iIcePort, err := strconv.Atoi(getEnv("ZPL_ICE_PORT", "8443"))
	if err != nil {
		log.Fatalf("ZPL_ICE_PORT inválido: %v", err)
	}
	iMaxSessions, err := strconv.Atoi(getEnv("ZPL_MAX_SESSIONS", "64"))
	if err != nil {
		log.Fatalf("ZPL_MAX_SESSIONS inválido: %v", err)
	}
	g_iMaxSessions = int64(iMaxSessions)
	g_iMaxGuestsPerIp, err = strconv.Atoi(getEnv("ZPL_MAX_GUESTS_PER_IP", "4"))
	if err != nil || g_iMaxGuestsPerIp < 1 {
		log.Fatalf("ZPL_MAX_GUESTS_PER_IP inválido")
	}

	if err := loadServers(); err != nil {
		log.Fatalf("servidores: %v", err)
	}

	g_api, err = createApi(iIcePort, szPublicIp)
	if err != nil {
		log.Fatalf("no se pudo crear la API WebRTC: %v", err)
	}

	mux := http.NewServeMux()
	initAuth()
	if isAuthEnabled() && g_szProxySecret == "" {
		log.Fatalf("auth: con ZPL_AUTH_SECRET hace falta ZPL_PROXY_SECRET (la cuenta viaja a xashds firmada con él)")
	}
	if strings.HasPrefix(g_szProxySecret, "dev-local-only") && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("auth: ZPL_PROXY_SECRET es la de desarrollo y el sitio no es local: definir una propia en server/.env")
	}
	mux.HandleFunc("POST /rtc", handleSignal)
	registerAuthRoutes(mux)
	registerServerRoutes(mux)
	registerApiRoutes(mux)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("ok"))
	})

	log.Printf("zpl-proxy: http %s | ice udp %d (anuncia %s) | %d servidores", szHttpAddr, iIcePort, szPublicIp, len(g_listServers))
	logServers()
	startStatusPolling()
	server := &http.Server{Addr: szHttpAddr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}

// Todo el tráfico WebRTC usa un solo puerto UDP (fácil de publicar en Docker y en el firewall).
func createApi(iIcePort int, szPublicIp string) (*webrtc.API, error) {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{Port: iIcePort})
	if err != nil {
		return nil, err
	}

	var settings webrtc.SettingEngine
	settings.SetICEUDPMux(ice.NewUDPMuxDefault(ice.UDPMuxParams{UDPConn: conn}))
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	settings.SetLite(true)
	err = settings.SetICEAddressRewriteRules(webrtc.ICEAddressRewriteRule{
		External:        []string{szPublicIp},
		AsCandidateType: webrtc.ICECandidateTypeHost,
		Mode:            webrtc.ICEAddressRewriteReplace,
	})
	if err != nil {
		return nil, err
	}
	return webrtc.NewAPI(webrtc.WithSettingEngine(settings)), nil
}

func handleSignal(w http.ResponseWriter, r *http.Request) {
	var offer signalMessage
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&offer); err != nil || offer.Type != "offer" {
		http.Error(w, "oferta inválida", http.StatusBadRequest)
		return
	}
	server := findServer(offer.Server)
	if server == nil {
		http.Error(w, "ese servidor no existe", http.StatusNotFound)
		return
	}
	// El login es opcional: con sesión el jugador entra con su cuenta (authid DISCORD_<id>),
	// sin sesión entra como invitado (xashds le da GUEST_<n> y solo se lo puede banear por IP)
	szAccount := ""
	if sess, bOk := getRequestSession(r); bOk {
		szAccount = sess.Account
	}

	szHttpIp, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		szHttpIp = r.RemoteAddr
	}
	if szAccount == "" && !acquireGuest(szHttpIp) {
		http.Error(w, "demasiadas partidas de invitado desde tu conexión: iniciá sesión con Discord", http.StatusTooManyRequests)
		return
	}
	if g_iSessionCount.Add(1) > g_iMaxSessions {
		g_iSessionCount.Add(-1)
		if szAccount == "" {
			releaseGuest(szHttpIp)
		}
		http.Error(w, "servidor lleno", http.StatusServiceUnavailable)
		return
	}

	// createSession libera el cupo y el lugar de invitado si falla (ver closeSession)
	szAnswer, err := createSession(server, offer.Sdp, r.RemoteAddr, szHttpIp, szAccount)
	if err != nil {
		log.Printf("[%s] error de sesión: %v", r.RemoteAddr, err)
		http.Error(w, "no se pudo crear la sesión", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(signalMessage{Sdp: szAnswer, Type: "answer"})
}

// Se encarga del cupo (g_iSessionCount) y del lugar de invitado ya tomados: los libera una sola vez al cerrarse,
// también si falla la negociación. pc.Close() dispara OnConnectionStateChange(Closed): todo pasa por closeSession.
func createSession(server *gameServer, szOfferSdp, szRemote, szHttpIp, szAccount string) (string, error) {
	releaseSlot := func() {
		g_iSessionCount.Add(-1)
		if szAccount == "" {
			releaseGuest(szHttpIp)
		}
	}
	pc, err := g_api.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		releaseSlot()
		return "", err
	}

	var closeOnce sync.Once
	var udpConn *net.UDPConn
	var udpMutex sync.Mutex
	var bufRealIp []byte // paquete "zplrealip" ya armado (nil si no hay secreto)
	// Sesión de la cuenta en g_accountSessions: se registra recién al negociar bien (una oferta inválida no debe
	// cerrar la partida que la cuenta ya tiene abierta). 0 = sin registrar.
	var iAccountSessionId atomic.Uint64
	var bClosed atomic.Bool
	closeSession := func(szReason string) {
		closeOnce.Do(func() {
			bClosed.Store(true)
			udpMutex.Lock()
			if udpConn != nil {
				if g_szProxySecret != "" {
					udpConn.Write(buildOutOfBand(dropCommand + " " + g_szProxySecret))
				}
				udpConn.Close()
			}
			udpMutex.Unlock()
			pc.Close()
			releaseSlot()
			if iId := iAccountSessionId.Load(); iId != 0 {
				unregisterAccountSession(szAccount, iId)
			}
			log.Printf("[%s] sesión cerrada: %s (activas: %d)", szRemote, szReason, g_iSessionCount.Load())
		})
	}
	fail := func(err error) (string, error) {
		closeSession("negociación fallida")
		return "", err
	}

	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		switch state {
		case webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed, webrtc.PeerConnectionStateDisconnected:
			closeSession(state.String())
		}
	})

	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		if dc.Label() != "game" {
			dc.Close()
			return
		}
		dc.OnOpen(func() {
			conn, err := dialGameServer(server.szAddress)
			if err != nil {
				log.Printf("[%s] no se pudo abrir UDP a %s: %v", szRemote, server.Id, err)
				closeSession("udp")
				return
			}
			szRealIp := getPeerIp(pc, szHttpIp)
			udpMutex.Lock()
			udpConn = conn
			if g_szProxySecret != "" {
				szCommand := realIpCommand + " " + g_szProxySecret + " " + szRealIp
				if szAccount != "" {
					szCommand += " " + szAccount // authid en xashds
				}
				bufRealIp = buildOutOfBand(szCommand)
				conn.Write(bufRealIp)
			}
			udpMutex.Unlock()
			log.Printf("[%s] canal abierto -> %s via %s, ip real %s, cuenta %q (activas: %d)", szRemote, server.Id, conn.LocalAddr(), szRealIp, szAccount, g_iSessionCount.Load())
			go pumpUdpToChannel(conn, dc, func() { closeSession("udp inactivo") })
		})
		dc.OnMessage(func(msg webrtc.DataChannelMessage) {
			udpMutex.Lock()
			conn := udpConn
			bufRealIpPacket := bufRealIp
			udpMutex.Unlock()
			if conn == nil || len(msg.Data) > maxPacketSize {
				return
			}
			if bytes.HasPrefix(msg.Data, g_bufOutOfBand) {
				// Un cliente no puede usar los comandos del proxy (IP real, drop)
				if bytes.HasPrefix(bytes.TrimLeft(msg.Data[len(g_bufOutOfBand):], " "), []byte(proxyCommandPrefix)) {
					return
				}
				// Antes de cada getchallenge/connect se repite la IP real (sobrevive a reinicios del servidor)
				if bufRealIpPacket != nil {
					conn.Write(bufRealIpPacket)
				}
			}
			conn.Write(msg.Data)
		})
		dc.OnClose(func() { closeSession("canal cerrado") })
	})

	if err := pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: szOfferSdp}); err != nil {
		return fail(err)
	}
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return fail(err)
	}
	gatherComplete := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(answer); err != nil {
		return fail(err)
	}
	<-gatherComplete

	if szAccount != "" {
		// Una cuenta juega en una sola pestaña: la sesión nueva cierra la anterior
		iAccountSessionId.Store(registerAccountSession(szAccount, closeSession))
		if bClosed.Load() {
			// Se cerró mientras se registraba: no dejarla en el mapa
			unregisterAccountSession(szAccount, iAccountSessionId.Load())
		}
	}

	// Si el navegador nunca conecta, liberar el cupo
	time.AfterFunc(30*time.Second, func() {
		if pc.ConnectionState() != webrtc.PeerConnectionStateConnected {
			closeSession("timeout de conexión")
		}
	})
	return pc.LocalDescription().SDP, nil
}

func dialGameServer(szAddress string) (*net.UDPConn, error) {
	addr, err := net.ResolveUDPAddr("udp4", szAddress)
	if err != nil {
		return nil, err
	}
	return net.DialUDP("udp4", nil, addr)
}

func pumpUdpToChannel(conn *net.UDPConn, dc *webrtc.DataChannel, onIdle func()) {
	bufPacket := make([]byte, maxPacketSize)
	for {
		conn.SetReadDeadline(time.Now().Add(udpIdleTimeout))
		iRead, err := conn.Read(bufPacket)
		if err != nil {
			var netErr net.Error
			if errors.As(err, &netErr) && netErr.Timeout() {
				onIdle()
			}
			return
		}
		if err := dc.Send(bufPacket[:iRead]); err != nil {
			return
		}
	}
}

// IP real del navegador: dirección remota del par ICE seleccionado (la que ve el socket UDP 8443).
// Si no se puede obtener, la del pedido HTTP de señalización.
func getPeerIp(pc *webrtc.PeerConnection, szFallback string) string {
	if sctp := pc.SCTP(); sctp != nil {
		if pair, err := sctp.Transport().ICETransport().GetSelectedCandidatePair(); err == nil && pair != nil && pair.Remote != nil {
			if ip := net.ParseIP(pair.Remote.Address); ip != nil {
				return ip.String()
			}
		}
	}
	return szFallback
}

func buildOutOfBand(szCommand string) []byte {
	return append(append([]byte{}, g_bufOutOfBand...), szCommand+"\n"...)
}

// Invitados: false si la IP ya tiene g_iMaxGuestsPerIp partidas abiertas
func acquireGuest(szIp string) bool {
	g_guestMutex.Lock()
	defer g_guestMutex.Unlock()
	if g_guestsByIp[szIp] >= g_iMaxGuestsPerIp {
		return false
	}
	g_guestsByIp[szIp]++
	return true
}

func releaseGuest(szIp string) {
	g_guestMutex.Lock()
	defer g_guestMutex.Unlock()
	if g_guestsByIp[szIp] <= 1 {
		delete(g_guestsByIp, szIp)
		return
	}
	g_guestsByIp[szIp]--
}

// Una cuenta juega en una sola pestaña: la sesión nueva cierra la anterior (que el servidor desconecta con zpldrop)
func registerAccountSession(szAccount string, closeSession func(string)) uint64 {
	iSessionId := g_iNextSessionId.Add(1)

	g_accountMutex.Lock()
	previous, bHadPrevious := g_accountSessions[szAccount]
	g_accountSessions[szAccount] = accountSession{iId: iSessionId, closeSession: closeSession}
	g_accountMutex.Unlock()

	if bHadPrevious {
		previous.closeSession("la misma cuenta entró desde otra pestaña")
	}
	return iSessionId
}

// Al cerrarse, sacarla del mapa solo si sigue siendo la vigente
func unregisterAccountSession(szAccount string, iSessionId uint64) {
	g_accountMutex.Lock()
	defer g_accountMutex.Unlock()
	if current, bOk := g_accountSessions[szAccount]; bOk && current.iId == iSessionId {
		delete(g_accountSessions, szAccount)
	}
}
