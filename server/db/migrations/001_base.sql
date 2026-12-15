-- Base común a todos los mods: cuentas, admins, baneos y registro de sanciones.
-- La aplica el proxy al arrancar (proxy/db.go) y la anota en schema_migrations: NO editar un archivo ya aplicado,
-- agregar uno nuevo (002_...). Todas las fechas en UTC (usar UTC_TIMESTAMP(), no NOW()).
--
-- Ids de jugador (authid en el servidor):
--   DISCORD_<id>  cuenta de Discord (o DEV_<nombre>, solo en desarrollo local)
--   GUEST_<n>     invitado: NUNCA está en accounts, no tiene progreso ni puede ser admin
-- server_id: el id de servers/servers.json; NULL = todos los servidores.

CREATE TABLE accounts (
	id            VARCHAR(40)  NOT NULL,            -- authid: DISCORD_<id> / DEV_<nombre>
	provider      VARCHAR(16)  NOT NULL,            -- discord / dev
	name          VARCHAR(64)  NOT NULL,            -- nombre en el proveedor (se actualiza en cada login)
	created_at    DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	last_login_at DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	last_seen_at  DATETIME     NULL,                -- última vez que entró a un servidor
	PRIMARY KEY (id),
	CONSTRAINT accounts_no_guest CHECK (id LIKE 'DISCORD\_%' OR id LIKE 'DEV\_%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Admins por servidor o globales. Los permisos los definen los plugins propios (texto libre, ej. flags).
CREATE TABLE admins (
	id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
	account_id   VARCHAR(40)  NOT NULL,
	server_id    VARCHAR(31)  NULL,                 -- NULL = todos los servidores
	permissions  VARCHAR(64)  NOT NULL DEFAULT '',
	note         VARCHAR(255) NOT NULL DEFAULT '',
	created_by   VARCHAR(40)  NULL,                 -- cuenta que lo dio (NULL = consola o web)
	created_at   DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	server_scope VARCHAR(31)  AS (IFNULL(server_id, '*')) PERSISTENT,
	PRIMARY KEY (id),
	UNIQUE KEY admins_account_server (account_id, server_scope),
	CONSTRAINT admins_account FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Baneos: a una cuenta (account_id) o, para invitados, a una IP (ip). El proxy los aplica antes de abrir el canal
-- (el jugador ve el motivo en la página); los plugins, a quien ya está jugando.
CREATE TABLE bans (
	id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
	account_id  VARCHAR(40)  NULL,                  -- cuenta baneada
	ip          VARCHAR(45)  NULL,                  -- IP baneada (aplica a invitados)
	server_id   VARCHAR(31)  NULL,                  -- NULL = todos los servidores
	player_name VARCHAR(64)  NOT NULL DEFAULT '',   -- nombre en el juego al banear (para mostrar)
	reason      VARCHAR(255) NOT NULL DEFAULT '',
	admin_id    VARCHAR(40)  NULL,                  -- cuenta del admin (NULL = consola o web)
	admin_name  VARCHAR(64)  NOT NULL DEFAULT '',
	created_at  DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	expires_at  DATETIME     NULL,                  -- NULL = permanente
	revoked_at  DATETIME     NULL,                  -- desbaneado (se guarda el historial, no se borra)
	revoked_by  VARCHAR(40)  NULL,
	PRIMARY KEY (id),
	KEY bans_account (account_id),
	KEY bans_ip (ip),
	CONSTRAINT bans_target CHECK (account_id IS NOT NULL OR ip IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Registro de sanciones y acciones de admins (expulsiones, baneos, desbaneos, etc.): lo escriben los plugins.
CREATE TABLE sanctions_log (
	id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
	kind        VARCHAR(16)  NOT NULL,              -- kick, ban, unban, ... (lo definen los plugins)
	server_id   VARCHAR(31)  NOT NULL,
	account_id  VARCHAR(40)  NULL,                  -- cuenta del jugador (NULL si era invitado)
	ip          VARCHAR(45)  NULL,
	player_name VARCHAR(64)  NOT NULL DEFAULT '',
	admin_id    VARCHAR(40)  NULL,
	admin_name  VARCHAR(64)  NOT NULL DEFAULT '',
	reason      VARCHAR(255) NOT NULL DEFAULT '',
	ban_id      BIGINT UNSIGNED NULL,
	created_at  DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	PRIMARY KEY (id),
	KEY sanctions_account (account_id),
	KEY sanctions_server_time (server_id, created_at),
	CONSTRAINT sanctions_ban FOREIGN KEY (ban_id) REFERENCES bans (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
