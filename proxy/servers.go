package main

// Servidores de juego: lista (servers/servers.json, la misma que genera server/servers.compose.yml), destino UDP de
// cada uno y su estado en vivo para el inicio de la página.
//
// Estado: cada pocos segundos se le pregunta a cada servidor con la consulta estándar de GoldSrc
// ("TSource Engine Query", ver engine/server/sv_query.c): nombre, mapa, jugadores, bots y cupo.
//
//	GET /api/servers   [{id, name, mod, modName, map, players, bots, maxPlayers, online}]  (solo los visibles)
//
// Variables de entorno:
//
//	CSZM_SERVERS_FILE  lista de servidores (default "/etc/cszm/servers.json")
//	CSZM_MODS_DIR      carpeta mods/ del repo, para el nombre visible de cada mod (default "/etc/cszm/mods")
//	CSZM_GAME_PORT     puerto UDP de los servidores en la red interna (default 27015)

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

const (
	statusInterval = 5 * time.Second
	statusTimeout  = 1500 * time.Millisecond
	// Sin respuesta durante este tiempo: el servidor figura fuera de línea
	statusStaleAfter = 3 * statusInterval
)

var g_reServerId = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,30}$`)

type gameServer struct {
	Id         string `json:"id"`
	Name       string `json:"name"`
	Mod        string `json:"mod"`
	MaxPlayers int    `json:"maxPlayers"`
	Map        string `json:"map"`
	Visible    *bool  `json:"visible"`

	szAddress string // host:puerto en la red interna (el id es el nombre del servicio de Docker)
	szModName string
}

type serverStatus struct {
	Id         string `json:"id"`
	Name       string `json:"name"`
	Mod        string `json:"mod"`
	ModName    string `json:"modName"`
	Map        string `json:"map"`
	Players    int    `json:"players"` // sin contar bots
	Bots       int    `json:"bots"`
	MaxPlayers int    `json:"maxPlayers"`
	Online     bool   `json:"online"`
}

var (
	g_listServers  []*gameServer
	g_mapServers   = map[string]*gameServer{}
	g_statusMutex  sync.RWMutex
	g_mapStatus    = map[string]serverStatus{}
	g_mapLastReply = map[string]time.Time{}
)

// Lee la lista al arrancar: un error acá frena el proxy (mejor que arrancar sin servidores)
func loadServers() error {
	szFile := getEnv("CSZM_SERVERS_FILE", "/etc/cszm/servers.json")
	szModsDir := getEnv("CSZM_MODS_DIR", "/etc/cszm/mods")
	szPort := getEnv("CSZM_GAME_PORT", "27015")

	bufData, err := os.ReadFile(szFile)
	if err != nil {
		return fmt.Errorf("no se pudo leer %s: %w", szFile, err)
	}
	var data struct {
		Servers []*gameServer `json:"servers"`
	}
	if err := json.Unmarshal(bufData, &data); err != nil {
		return fmt.Errorf("%s inválido: %w", szFile, err)
	}
	if len(data.Servers) == 0 {
		return errors.New("la lista de servidores está vacía")
	}
	for _, server := range data.Servers {
		if !g_reServerId.MatchString(server.Id) {
			return fmt.Errorf("id de servidor inválido: %q", server.Id)
		}
		if _, bExists := g_mapServers[server.Id]; bExists {
			return fmt.Errorf("id de servidor repetido: %s", server.Id)
		}
		server.szAddress = net.JoinHostPort(server.Id, szPort)
		server.szModName = server.Mod
		if g_reServerId.MatchString(server.Mod) {
			var mod struct {
				Name string `json:"name"`
			}
			if bufMod, err := os.ReadFile(filepath.Join(szModsDir, server.Mod, "mod.json")); err == nil && json.Unmarshal(bufMod, &mod) == nil && mod.Name != "" {
				server.szModName = mod.Name
			}
		}
		g_listServers = append(g_listServers, server)
		g_mapServers[server.Id] = server
		g_mapStatus[server.Id] = server.offlineStatus()
	}
	return nil
}

func (server *gameServer) isVisible() bool {
	return server.Visible == nil || *server.Visible
}

func (server *gameServer) offlineStatus() serverStatus {
	return serverStatus{
		Id: server.Id, Name: server.Name, Mod: server.Mod, ModName: server.szModName,
		Map: server.Map, MaxPlayers: server.MaxPlayers,
	}
}

func findServer(szId string) *gameServer {
	return g_mapServers[szId]
}

func registerServerRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/servers", func(w http.ResponseWriter, _ *http.Request) {
		listStatus := make([]serverStatus, 0, len(g_listServers))
		g_statusMutex.RLock()
		for _, server := range g_listServers {
			if server.isVisible() {
				listStatus = append(listStatus, g_mapStatus[server.Id])
			}
		}
		g_statusMutex.RUnlock()
		w.Header().Set("Cache-Control", "no-store")
		writeApiJson(w, http.StatusOK, listStatus)
	})
}

// Consulta a todos los servidores cada statusInterval, para siempre
func startStatusPolling() {
	go func() {
		for {
			var group sync.WaitGroup
			for _, server := range g_listServers {
				group.Add(1)
				go func(server *gameServer) {
					defer group.Done()
					status, err := queryServer(server)
					g_statusMutex.Lock()
					defer g_statusMutex.Unlock()
					if err == nil {
						g_mapStatus[server.Id] = status
						g_mapLastReply[server.Id] = time.Now()
					} else if time.Since(g_mapLastReply[server.Id]) > statusStaleAfter {
						g_mapStatus[server.Id] = server.offlineStatus()
					}
				}(server)
			}
			group.Wait()
			time.Sleep(statusInterval)
		}
	}()
}

// "TSource Engine Query": respuesta 'I' con nombre, mapa, carpeta, descripción, appid, jugadores (con bots), cupo y bots
func queryServer(server *gameServer) (serverStatus, error) {
	addr, err := net.ResolveUDPAddr("udp4", server.szAddress)
	if err != nil {
		return serverStatus{}, err
	}
	conn, err := net.DialUDP("udp4", nil, addr)
	if err != nil {
		return serverStatus{}, err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(statusTimeout))
	if _, err := conn.Write(append(append([]byte{}, g_bufOutOfBand...), "TSource Engine Query\x00"...)); err != nil {
		return serverStatus{}, err
	}
	bufReply := make([]byte, 1400)
	iRead, err := conn.Read(bufReply)
	if err != nil {
		return serverStatus{}, err
	}
	reader := bytes.NewReader(bufReply[:iRead])
	bufHeader := make([]byte, 6) // ff ff ff ff, 'I', protocolo
	if _, err := reader.Read(bufHeader); err != nil || !bytes.HasPrefix(bufHeader, g_bufOutOfBand) || bufHeader[4] != 'I' {
		return serverStatus{}, errors.New("respuesta inesperada")
	}
	szName, err1 := readCString(reader)
	szMap, err2 := readCString(reader)
	_, err3 := readCString(reader) // carpeta del juego
	_, err4 := readCString(reader) // descripción
	bufCounts := make([]byte, 5)   // appid (2), jugadores, cupo, bots
	_, err5 := reader.Read(bufCounts)
	if err := errors.Join(err1, err2, err3, err4, err5); err != nil {
		return serverStatus{}, err
	}
	iPlayers, iMax, iBots := int(bufCounts[2]), int(bufCounts[3]), int(bufCounts[4])
	status := server.offlineStatus()
	status.Online = true
	if szName != "" {
		status.Name = szName
	}
	status.Map = szMap
	status.Players = max(iPlayers-iBots, 0)
	status.Bots = iBots
	status.MaxPlayers = iMax
	return status, nil
}

func readCString(reader *bytes.Reader) (string, error) {
	var buf []byte
	for {
		b, err := reader.ReadByte()
		if err != nil {
			return "", err
		}
		if b == 0 {
			return string(buf), nil
		}
		buf = append(buf, b)
	}
}

func logServers() {
	for _, server := range g_listServers {
		log.Printf("servidor %s -> %s (mod %s, visible %t)", server.Id, server.szAddress, server.Mod, server.isVisible())
	}
}
