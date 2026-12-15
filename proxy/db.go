package main

// Base de datos (MariaDB): cuentas, admins, baneos y registro de sanciones (server/db/migrations), más las tablas
// de cada mod (mods/<id>/sql). El proxy es el dueño del esquema: aplica las migraciones al arrancar. Los
// servidores de juego usan otro usuario, sin permisos para cambiar tablas (ver server/db/init/01-users.sh).
//
// Lo que hace el proxy con la base:
//   - guarda o actualiza la cuenta en cada login (Discord o de prueba)
//   - antes de abrir el canal, frena a quien tenga un baneo vigente: por cuenta, o por IP si es invitado
//   - anota cuándo entró por última vez una cuenta
//
// Variables de entorno (sin CSZM_DB_HOST la base queda apagada: se juega igual, sin cuentas guardadas ni baneos):
//
//	CSZM_DB_HOST, CSZM_DB_PORT (3306), CSZM_DB_NAME, CSZM_DB_USER, CSZM_DB_PASSWORD
//	CSZM_MIGRATIONS_DIR  migraciones de la base común (default "/etc/cszm/migrations")

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
)

const (
	dbQueryTimeout = 3 * time.Second
	dbStartTimeout = 90 * time.Second
)

var g_db *sql.DB

type activeBan struct {
	iId       int64
	szReason  string
	bGlobal   bool
	expiresAt sql.NullTime
}

func isDbEnabled() bool { return g_db != nil }

// Abre la base y aplica las migraciones. Un error acá frena el proxy (la reinicia Docker).
func initDb() {
	szHost := os.Getenv("CSZM_DB_HOST")
	if szHost == "" {
		log.Printf("base: APAGADA (sin CSZM_DB_HOST): sin cuentas guardadas ni baneos")
		return
	}
	szPassword := os.Getenv("CSZM_DB_PASSWORD")
	if strings.HasPrefix(szPassword, "dev-local-only") && !isLocalUrl(g_szPublicUrl) {
		log.Fatalf("base: CSZM_DB_PROXY_PASSWORD es la de desarrollo y el sitio no es local: definir una propia en server/.env")
	}

	config := mysql.NewConfig()
	config.Net = "tcp"
	config.Addr = net.JoinHostPort(szHost, getEnv("CSZM_DB_PORT", "3306"))
	config.DBName = getEnv("CSZM_DB_NAME", "cszm")
	config.User = getEnv("CSZM_DB_USER", "cszm_proxy")
	config.Passwd = szPassword
	config.ParseTime = true
	config.Loc = time.UTC
	config.Timeout = 5 * time.Second
	config.Params = map[string]string{"time_zone": "'+00:00'"}

	db, err := sql.Open("mysql", config.FormatDSN())
	if err != nil {
		log.Fatalf("base: %v", err)
	}
	db.SetMaxOpenConns(16)
	db.SetConnMaxLifetime(30 * time.Minute)
	if err := waitForDb(db); err != nil {
		log.Fatalf("base: no responde en %s: %v", config.Addr, err)
	}

	// Las migraciones van en una conexión aparte con varias sentencias por archivo; el resto no las permite
	configMigrate := config.Clone()
	configMigrate.MultiStatements = true
	dbMigrate, err := sql.Open("mysql", configMigrate.FormatDSN())
	if err != nil {
		log.Fatalf("base: %v", err)
	}
	defer dbMigrate.Close()
	if err := applyMigrations(dbMigrate); err != nil {
		log.Fatalf("base: migraciones: %v", err)
	}

	g_db = db
	log.Printf("base: conectada a %s/%s", config.Addr, config.DBName)
}

func waitForDb(db *sql.DB) error {
	deadline := time.Now().Add(dbStartTimeout)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
		err := db.PingContext(ctx)
		cancel()
		if err == nil || time.Now().After(deadline) {
			return err
		}
		time.Sleep(2 * time.Second)
	}
}

type migration struct {
	szName string // como queda anotada en schema_migrations: base/001_x.sql o <mod>/001_x.sql
	szPath string
}

// Primero la base común, después cada mod (orden alfabético de mod y de archivo). Una migración aplicada no se
// vuelve a correr: para cambiar algo se agrega un archivo nuevo.
func listMigrations() ([]migration, error) {
	var listMigrations []migration
	listBase, err := filepath.Glob(filepath.Join(getEnv("CSZM_MIGRATIONS_DIR", "/etc/cszm/migrations"), "*.sql"))
	if err != nil {
		return nil, err
	}
	if len(listBase) == 0 {
		return nil, errors.New("no hay migraciones de la base común (¿falta montar server/db/migrations?)")
	}
	sort.Strings(listBase)
	for _, szPath := range listBase {
		listMigrations = append(listMigrations, migration{"base/" + filepath.Base(szPath), szPath})
	}
	listMods, err := filepath.Glob(filepath.Join(getEnv("CSZM_MODS_DIR", "/etc/cszm/mods"), "*", "sql", "*.sql"))
	if err != nil {
		return nil, err
	}
	sort.Strings(listMods)
	for _, szPath := range listMods {
		szMod := filepath.Base(filepath.Dir(filepath.Dir(szPath)))
		if !g_reServerId.MatchString(szMod) {
			continue
		}
		listMigrations = append(listMigrations, migration{szMod + "/" + filepath.Base(szPath), szPath})
	}
	return listMigrations, nil
}

func applyMigrations(db *sql.DB) error {
	ctx := context.Background()
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		name       VARCHAR(191) NOT NULL PRIMARY KEY,
		applied_at DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP()
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`); err != nil {
		return err
	}
	setApplied := map[string]bool{}
	rows, err := db.QueryContext(ctx, "SELECT name FROM schema_migrations")
	if err != nil {
		return err
	}
	for rows.Next() {
		var szName string
		if err := rows.Scan(&szName); err != nil {
			rows.Close()
			return err
		}
		setApplied[szName] = true
	}
	rows.Close()

	listMigrations, err := listMigrations()
	if err != nil {
		return err
	}
	iApplied := 0
	for _, item := range listMigrations {
		if setApplied[item.szName] {
			continue
		}
		bufSql, err := os.ReadFile(item.szPath)
		if err != nil {
			return err
		}
		// MariaDB no deshace un CREATE/ALTER: si un archivo falla a la mitad, hay que arreglarlo a mano
		if _, err := db.ExecContext(ctx, string(bufSql)); err != nil {
			return fmt.Errorf("%s: %w", item.szName, err)
		}
		if _, err := db.ExecContext(ctx, "INSERT INTO schema_migrations (name) VALUES (?)", item.szName); err != nil {
			return err
		}
		log.Printf("base: migración aplicada %s", item.szName)
		iApplied++
	}
	log.Printf("base: %d migraciones (%d nuevas)", len(listMigrations), iApplied)
	return nil
}

// En cada login: crea la cuenta o actualiza su nombre y la fecha del último login
func dbSaveAccount(szAccount, szName string) {
	if !isDbEnabled() {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	_, err := g_db.ExecContext(ctx, `INSERT INTO accounts (id, provider, name) VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE name = VALUES(name), last_login_at = UTC_TIMESTAMP()`,
		szAccount, providerOf(szAccount), truncateRunes(szName, 64))
	if err != nil {
		log.Printf("base: no se pudo guardar la cuenta %s: %v", szAccount, err)
		return
	}
	dbEnsureNickname(szAccount, szName)
}

// Al entrar a un servidor con la cuenta
func dbTouchAccount(szAccount string) {
	if !isDbEnabled() || szAccount == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	if _, err := g_db.ExecContext(ctx, "UPDATE accounts SET last_seen_at = UTC_TIMESTAMP() WHERE id = ?", szAccount); err != nil {
		log.Printf("base: no se pudo anotar la entrada de %s: %v", szAccount, err)
	}
}

// Baneo vigente para este servidor: por cuenta, o por IP si es invitado (szAccount vacío). Gana el que dura más.
func dbFindBan(szAccount, szIp, szServerId string) (*activeBan, error) {
	if !isDbEnabled() {
		return nil, nil
	}
	szColumn, szValue := "account_id", szAccount
	if szAccount == "" {
		szColumn, szValue = "ip", szIp
	}
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	row := g_db.QueryRowContext(ctx, `SELECT id, reason, server_id IS NULL, expires_at FROM bans
		WHERE `+szColumn+` = ? AND revoked_at IS NULL
			AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())
			AND (server_id IS NULL OR server_id = ?)
		ORDER BY expires_at IS NULL DESC, expires_at DESC LIMIT 1`, szValue, szServerId)
	var ban activeBan
	switch err := row.Scan(&ban.iId, &ban.szReason, &ban.bGlobal, &ban.expiresAt); {
	case errors.Is(err, sql.ErrNoRows):
		return nil, nil
	case err != nil:
		return nil, err
	}
	return &ban, nil
}

// Texto que ve el jugador en la página
func (ban *activeBan) message() string {
	szText := "Estás baneado de este servidor."
	if ban.bGlobal {
		szText = "Estás baneado de todos los servidores."
	}
	if ban.szReason != "" {
		szText += " Motivo: " + ban.szReason + "."
	}
	if ban.expiresAt.Valid {
		szText += " Vence el " + ban.expiresAt.Time.UTC().Format("02/01/2006 15:04") + " (UTC)."
	} else {
		szText += " Es permanente."
	}
	return szText
}

func truncateRunes(szText string, iMax int) string {
	listRunes := []rune(szText)
	if len(listRunes) > iMax {
		return string(listRunes[:iMax])
	}
	return szText
}
