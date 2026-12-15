package main

// Quién puede usar el sitio. Mientras haya recursos de Valve, el sitio de producción tiene que ser privado: la
// página de inicio se ve, pero los recursos (/packs, los sirve Caddy preguntando acá con forward_auth) y las
// partidas (/rtc) quedan solo para quien tenga acceso.
//
//	CSZM_SITE_ACCESS  public    cualquiera, también invitados (default; desarrollo local)
//	                  accounts  cualquiera que haya iniciado sesión
//	                  allowlist solo las cuentas de la tabla site_access (002_site_access.sql)
//
//	GET /auth/access  204 si el pedido tiene acceso; 403 con el motivo si no (lo usa Caddy en producción)

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
)

const (
	accessPublic    = "public"
	accessAccounts  = "accounts"
	accessAllowlist = "allowlist"
)

var g_szSiteAccess = accessPublic

func initAccess() {
	g_szSiteAccess = getEnv("CSZM_SITE_ACCESS", accessPublic)
	switch g_szSiteAccess {
	case accessPublic:
		if !isLocalUrl(g_szPublicUrl) && os.Getenv("CSZM_ALLOW_PUBLIC") != "1" {
			log.Fatalf("acceso: CSZM_SITE_ACCESS=public en un sitio que no es local. Mientras haya recursos de Valve usar " +
				"allowlist (o CSZM_ALLOW_PUBLIC=1 cuando los recursos sean todos propios)")
		}
	case accessAccounts, accessAllowlist:
		if !isAuthEnabled() {
			log.Fatalf("acceso: CSZM_SITE_ACCESS=%s necesita el login (CSZM_AUTH_SECRET)", g_szSiteAccess)
		}
		if g_szSiteAccess == accessAllowlist && !isDbEnabled() {
			log.Fatalf("acceso: CSZM_SITE_ACCESS=allowlist necesita la base de datos (CSZM_DB_HOST)")
		}
	default:
		log.Fatalf("acceso: CSZM_SITE_ACCESS inválido %q (public, accounts o allowlist)", g_szSiteAccess)
	}
	log.Printf("acceso: %s", g_szSiteAccess)
}

// "" si tiene acceso; si no, el texto que ve el jugador
func checkAccess(r *http.Request) string {
	if g_szSiteAccess == accessPublic {
		return ""
	}
	sess, bLogged := getRequestSession(r)
	if !bLogged {
		return "Este sitio es privado por ahora: iniciá sesión para entrar."
	}
	if g_szSiteAccess == accessAccounts {
		return ""
	}
	bAllowed, err := dbHasSiteAccess(sess.Account)
	if err != nil {
		log.Printf("acceso: no se pudo consultar la lista: %v", err)
		return "No se pudo comprobar tu acceso: probá de nuevo en un rato."
	}
	if !bAllowed {
		return "Este sitio es privado por ahora y tu cuenta todavía no tiene acceso."
	}
	return ""
}

func registerAccessRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /auth/access", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if szDenied := checkAccess(r); szDenied != "" {
			http.Error(w, szDenied, http.StatusForbidden)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

func dbHasSiteAccess(szAccount string) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), dbQueryTimeout)
	defer cancel()
	var iOne int
	err := g_db.QueryRowContext(ctx, "SELECT 1 FROM site_access WHERE account_id = ?", szAccount).Scan(&iOne)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}
