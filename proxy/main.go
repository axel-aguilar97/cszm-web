// zpl-proxy: puente WebRTC DataChannel <-> UDP para ZPL Web.
//
// Cada navegador abre un PeerConnection con un DataChannel no confiable ("game").
// El proxy abre un socket UDP propio por jugador hacia xashds y copia paquetes en ambos sentidos.
//
// Señalización (sin trickle): POST /rtc  {"sdp": "...", "type": "offer", "token": "..."}  ->  {"sdp": "...", "type": "answer"}
//
// Variables de entorno:
//   ZPL_GAME_SERVER   destino UDP (default "xashds:27015")
//   ZPL_HTTP_ADDR     escucha HTTP de señalización (default ":8080")
//   ZPL_ICE_PORT      puerto UDP único para todo el tráfico WebRTC (default 8443)
//   ZPL_PUBLIC_IP     IP que se anuncia a los navegadores (default "127.0.0.1", desarrollo local)
//   ZPL_TOKEN         si no está vacío, se exige en cada /rtc (stub hasta tener cuentas web)
//   ZPL_MAX_SESSIONS  límite de jugadores simultáneos (default 64)
package main

import (
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/webrtc/v4"
)

const (
	maxPacketSize  = 4096 // NET_MAX_FRAGMENT del motor es menor; margen de sobra
	udpIdleTimeout = 2 * time.Minute
)

var (
	g_szGameServer  string
	g_szToken       string
	g_iMaxSessions  int64
	g_iSessionCount atomic.Int64
	g_api           *webrtc.API
)

type signalMessage struct {
	Sdp   string `json:"sdp"`
	Type  string `json:"type"`
	Token string `json:"token,omitempty"`
}

func getEnv(szKey, szDefault string) string {
	if szValue := os.Getenv(szKey); szValue != "" {
		return szValue
	}
	return szDefault
}

func main() {
	g_szGameServer = getEnv("ZPL_GAME_SERVER", "xashds:27015")
	g_szToken = os.Getenv("ZPL_TOKEN")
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

	g_api, err = createApi(iIcePort, szPublicIp)
	if err != nil {
		log.Fatalf("no se pudo crear la API WebRTC: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("POST /rtc", handleSignal)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("ok"))
	})

	log.Printf("zpl-proxy: http %s | ice udp %d (anuncia %s) | destino %s", szHttpAddr, iIcePort, szPublicIp, g_szGameServer)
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
	if g_szToken != "" && offer.Token != g_szToken {
		http.Error(w, "token inválido", http.StatusUnauthorized)
		return
	}
	if g_iSessionCount.Add(1) > g_iMaxSessions {
		g_iSessionCount.Add(-1)
		http.Error(w, "servidor lleno", http.StatusServiceUnavailable)
		return
	}

	szAnswer, err := createSession(offer.Sdp, r.RemoteAddr)
	if err != nil {
		g_iSessionCount.Add(-1)
		log.Printf("[%s] error de sesión: %v", r.RemoteAddr, err)
		http.Error(w, "no se pudo crear la sesión", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(signalMessage{Sdp: szAnswer, Type: "answer"})
}

func createSession(szOfferSdp, szRemote string) (string, error) {
	pc, err := g_api.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return "", err
	}

	var closeOnce sync.Once
	var udpConn *net.UDPConn
	var udpMutex sync.Mutex
	closeSession := func(szReason string) {
		closeOnce.Do(func() {
			udpMutex.Lock()
			if udpConn != nil {
				udpConn.Close()
			}
			udpMutex.Unlock()
			pc.Close()
			g_iSessionCount.Add(-1)
			log.Printf("[%s] sesión cerrada: %s (activas: %d)", szRemote, szReason, g_iSessionCount.Load())
		})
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
			conn, err := dialGameServer()
			if err != nil {
				log.Printf("[%s] no se pudo abrir UDP a %s: %v", szRemote, g_szGameServer, err)
				closeSession("udp")
				return
			}
			udpMutex.Lock()
			udpConn = conn
			udpMutex.Unlock()
			log.Printf("[%s] canal abierto -> %s via %s (activas: %d)", szRemote, g_szGameServer, conn.LocalAddr(), g_iSessionCount.Load())
			go pumpUdpToChannel(conn, dc, func() { closeSession("udp inactivo") })
		})
		dc.OnMessage(func(msg webrtc.DataChannelMessage) {
			udpMutex.Lock()
			conn := udpConn
			udpMutex.Unlock()
			if conn != nil && len(msg.Data) <= maxPacketSize {
				conn.Write(msg.Data)
			}
		})
		dc.OnClose(func() { closeSession("canal cerrado") })
	})

	if err := pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: szOfferSdp}); err != nil {
		pc.Close()
		return "", err
	}
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		pc.Close()
		return "", err
	}
	gatherComplete := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(answer); err != nil {
		pc.Close()
		return "", err
	}
	<-gatherComplete

	// Si el navegador nunca conecta, liberar el cupo
	time.AfterFunc(30*time.Second, func() {
		if pc.ConnectionState() != webrtc.PeerConnectionStateConnected {
			closeSession("timeout de conexión")
		}
	})
	return pc.LocalDescription().SDP, nil
}

func dialGameServer() (*net.UDPConn, error) {
	addr, err := net.ResolveUDPAddr("udp4", g_szGameServer)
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
