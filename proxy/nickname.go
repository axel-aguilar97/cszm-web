package main

// Nicknames: el nombre con el que se ve una cuenta en los servidores (accounts.nickname, server/db/migrations/003).
//
//   - Único entre cuentas, sin distinguir mayúsculas ni tildes (lo resuelve la collation de la base).
//   - En el primer login se toma el nombre de Discord; si está tomado se le agrega un número.
//   - La cuenta lo cambia desde Opciones > Cuenta: una vez cada 30 días (el primer cambio, cuando quiera).
//   - Un invitado juega con cualquier nombre que no sea el nickname de una cuenta: lo revisa la página antes de
//     descargar (GET /api/nickname/available), el proxy en POST /rtc y el plugin cszm_nick dentro del juego.
//
// Rutas (ver registerNicknameRoutes):
//
//	GET  /api/nickname/available?name=...  {"available": bool, "error": "..."}: un invitado puede usar ese nombre
//	POST /api/nickname  {"nickname": "..."}  cambia el de la cuenta de la sesión -> {"nickname", "nextChange"}

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
)

const (
	nicknameMinRunes    = 2
	nicknameMaxRunes    = 24
	nicknameMaxBytes    = 31 // tope del nombre en GoldSrc
	nicknameChangeEvery = 30 * 24 * time.Hour
	mysqlDuplicateEntry = 1062
)

// Nombres que no puede tener una cuenta (comparados sin mayúsculas). "invitado" vale también como prefijo: es el
// nombre que el plugin les pone a los invitados que usan un nickname registrado.
var g_listReservedNicknames = []string{"jugador", "player", "unnamed", "servidor", "server", "consola", "console", "admin"}

var errNicknameTaken = errors.New("ese nombre ya lo usa otro jugador")

type nicknameState struct {
	szNickname   string
	nextChangeAt time.Time // cero = puede cambiarlo ahora
}

func registerNicknameRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/nickname/available", handleNicknameAvailable)
	mux.HandleFunc("POST /api/nickname", handleNicknameChange)
}

// Limpia un nickname de cuenta: espacios de más afuera y adentro. Devuelve el texto limpio y, si no sirve, por qué.
func cleanNickname(szNickname string) (string, string) {
	szClean := strings.Join(strings.Fields(szNickname), " ")
	iRunes := utf8.RuneCountInString(szClean)
	switch {
	case iRunes < nicknameMinRunes:
		return szClean, fmt.Sprintf("El nombre tiene que tener al menos %d caracteres.", nicknameMinRunes)
	case iRunes > nicknameMaxRunes || len(szClean) > nicknameMaxBytes:
		return szClean, fmt.Sprintf("El nombre puede tener hasta %d caracteres.", nicknameMaxRunes)
	case strings.HasPrefix(szClean, "#"):
		return szClean, "El nombre no puede empezar con #."
	}
	for _, r := range szClean {
		if r == '"' || r == '\\' || r == ';' || r == '%' || unicode.IsControl(r) || unicode.In(r, unicode.Cf) || r == utf8.RuneError {
			return szClean, "El nombre no puede tener comillas, barras invertidas, punto y coma ni %."
		}
	}
	szLower := strings.ToLower(szClean)
	if strings.HasPrefix(szLower, "invitado") {
		return szClean, "Ese nombre está reservado."
	}
	for _, szReserved := range g_listReservedNicknames {
		if szLower == szReserved {
			return szClean, "Ese nombre está reservado."
		}
	}
	return szClean, ""
}

// Nickname inicial a partir del nombre de Discord: se sacan los caracteres que no van y se recorta
func baseNickname(szName, szAccount string) string {
	var builder strings.Builder
	for _, r := range szName {
		if r == '"' || r == '\\' || r == ';' || r == '%' || unicode.IsControl(r) || unicode.In(r, unicode.Cf) || r == utf8.RuneError {
			continue
		}
		builder.WriteRune(r)
	}
	szClean := strings.TrimLeft(strings.Join(strings.Fields(builder.String()), " "), "#")
	szClean = clipNickname(szClean, nicknameMaxRunes, nicknameMaxBytes)
	if _, szError := cleanNickname(szClean); szError != "" {
		// Sin nada usable: "Jugador" y los últimos dígitos de la cuenta
		szSuffix := szAccount
		if len(szSuffix) > 4 {
			szSuffix = szSuffix[len(szSuffix)-4:]
		}
		szClean = "Jugador" + szSuffix
	}
	return szClean
}

func clipNickname(szText string, iMaxRunes, iMaxBytes int) string {
	listRunes := []rune(szText)
	if len(listRunes) > iMaxRunes {
		listRunes = listRunes[:iMaxRunes]
	}
	for len(string(listRunes)) > iMaxBytes {
		listRunes = listRunes[:len(listRunes)-1]
	}
	return strings.TrimSpace(string(listRunes))
}

func isDuplicateEntry(err error) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == mysqlDuplicateEntry
}

// Si la cuenta todavía no tiene nickname le pone el de Discord (con un número si está tomado)
func dbEnsureNickname(szAccount, szName string) {
	if !isDbEnabled() {
		return
	}
	szBase := baseNickname(szName, szAccount)
	for iTry := 1; iTry <= 20; iTry++ {
		szCandidate := szBase
		if iTry > 1 {
			szSuffix := fmt.Sprint(iTry)
			if iTry > 9 {
				szSuffix = fmt.Sprint(time.Now().UnixNano() % 10000)
			}
			szCandidate = clipNickname(szBase, nicknameMaxRunes-len(szSuffix), nicknameMaxBytes-len(szSuffix)) + szSuffix
		}
		ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
		_, err := g_db.ExecContext(ctx, "UPDATE accounts SET nickname = ? WHERE id = ? AND nickname IS NULL", szCandidate, szAccount)
		cancel()
		if err == nil {
			return
		}
		if !isDuplicateEntry(err) {
			log.Printf("base: no se pudo poner el nickname de %s: %v", szAccount, err)
			return
		}
	}
	log.Printf("base: no se encontró un nickname libre para %s", szAccount)
}

func dbGetNickname(szAccount string) (nicknameState, error) {
	var state nicknameState
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	var szNickname sql.NullString
	var changedAt sql.NullTime
	err := g_db.QueryRowContext(ctx, "SELECT nickname, nickname_changed_at FROM accounts WHERE id = ?", szAccount).Scan(&szNickname, &changedAt)
	if err != nil {
		return state, err
	}
	state.szNickname = szNickname.String
	if changedAt.Valid {
		if nextAt := changedAt.Time.Add(nicknameChangeEvery); nextAt.After(time.Now()) {
			state.nextChangeAt = nextAt
		}
	}
	return state, nil
}

// Nickname de la cuenta para la página (lo crea si falta, ej. cuentas de antes de la migración)
func getAccountNickname(szAccount, szName string) (nicknameState, bool) {
	if !isDbEnabled() {
		return nicknameState{}, false
	}
	state, err := dbGetNickname(szAccount)
	if err == nil && state.szNickname == "" {
		dbEnsureNickname(szAccount, szName)
		state, err = dbGetNickname(szAccount)
	}
	if err != nil {
		log.Printf("base: no se pudo leer el nickname de %s: %v", szAccount, err)
		return nicknameState{}, false
	}
	return state, true
}

// true si una cuenta usa ese nombre (sin mayúsculas ni tildes). Con la base apagada nadie tiene nickname.
func dbIsNicknameTaken(szName string) (bool, error) {
	if !isDbEnabled() {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	var iOne int
	err := g_db.QueryRowContext(ctx, "SELECT 1 FROM accounts WHERE nickname = ? LIMIT 1", strings.TrimSpace(szName)).Scan(&iOne)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

func formatNextChange(state nicknameState) string {
	if state.nextChangeAt.IsZero() {
		return ""
	}
	return state.nextChangeAt.UTC().Format(time.RFC3339)
}

func handleNicknameAvailable(w http.ResponseWriter, r *http.Request) {
	szName := strings.TrimSpace(r.URL.Query().Get("name"))
	if szName == "" || len(szName) > 64 {
		writeApiJson(w, http.StatusBadRequest, map[string]any{"available": false, "error": "Nombre inválido."})
		return
	}
	bTaken, err := dbIsNicknameTaken(szName)
	if err != nil {
		// Sin base no se puede saber: se deja seguir (el plugin lo revisa en el juego)
		log.Printf("base: no se pudo revisar el nombre %q: %v", szName, err)
	}
	if bTaken {
		writeApiJson(w, http.StatusOK, map[string]any{"available": false, "error": guestNameTakenMessage(szName)})
		return
	}
	writeApiJson(w, http.StatusOK, map[string]any{"available": true})
}

func guestNameTakenMessage(szName string) string {
	return fmt.Sprintf("El nombre %q pertenece a una cuenta registrada: elegí otro o iniciá sesión con Discord.", szName)
}

func handleNicknameChange(w http.ResponseWriter, r *http.Request) {
	sess, bLogged := getRequestSession(r)
	if !bLogged {
		writeApiJson(w, http.StatusUnauthorized, map[string]string{"error": "Iniciá sesión para cambiar tu nombre."})
		return
	}
	if !isDbEnabled() {
		writeApiJson(w, http.StatusServiceUnavailable, map[string]string{"error": "Los nombres de cuenta no están disponibles ahora."})
		return
	}
	var body struct {
		Nickname string `json:"nickname"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		writeApiJson(w, http.StatusBadRequest, map[string]string{"error": "Pedido inválido."})
		return
	}
	szNickname, szError := cleanNickname(body.Nickname)
	if szError != "" {
		writeApiJson(w, http.StatusBadRequest, map[string]string{"error": szError})
		return
	}
	state, bOk := getAccountNickname(sess.Account, sess.Name)
	if !bOk {
		writeApiJson(w, http.StatusServiceUnavailable, map[string]string{"error": "No se pudo leer tu cuenta: probá de nuevo."})
		return
	}
	if szNickname == state.szNickname {
		writeApiJson(w, http.StatusBadRequest, map[string]string{"error": "Ese ya es tu nombre."})
		return
	}
	if !state.nextChangeAt.IsZero() {
		writeApiJson(w, http.StatusTooManyRequests, map[string]string{
			"error":      "Podés cambiar tu nombre una vez cada 30 días. El próximo cambio: " + state.nextChangeAt.UTC().Format("02/01/2006 15:04") + " (UTC).",
			"nextChange": formatNextChange(state),
		})
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	// La condición de los 30 días va también en el UPDATE: dos pedidos a la vez no pueden cambiarlo dos veces
	result, err := g_db.ExecContext(ctx, `UPDATE accounts SET nickname = ?, nickname_changed_at = UTC_TIMESTAMP()
		WHERE id = ? AND (nickname_changed_at IS NULL OR nickname_changed_at <= UTC_TIMESTAMP() - INTERVAL 30 DAY)`,
		szNickname, sess.Account)
	switch {
	case isDuplicateEntry(err):
		writeApiJson(w, http.StatusConflict, map[string]string{"error": "Ese nombre ya lo usa otro jugador."})
		return
	case err != nil:
		log.Printf("base: no se pudo cambiar el nickname de %s: %v", sess.Account, err)
		writeApiJson(w, http.StatusServiceUnavailable, map[string]string{"error": "No se pudo guardar: probá de nuevo."})
		return
	}
	if iRows, _ := result.RowsAffected(); iRows == 0 {
		writeApiJson(w, http.StatusTooManyRequests, map[string]string{"error": "Podés cambiar tu nombre una vez cada 30 días."})
		return
	}
	log.Printf("auth: %s cambió su nickname a %q", sess.Account, szNickname)
	state, _ = getAccountNickname(sess.Account, sess.Name)
	writeApiJson(w, http.StatusOK, map[string]string{"nickname": state.szNickname, "nextChange": formatNextChange(state)})
}
