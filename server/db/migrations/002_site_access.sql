-- Acceso al sitio mientras sea privado (CSZM_SITE_ACCESS=allowlist, ver proxy/access.go): solo estas cuentas
-- pueden bajar los recursos y jugar. La cuenta tiene que existir (haber iniciado sesión una vez).
--   INSERT INTO site_access (account_id, note) VALUES ('DISCORD_123...', 'tester');
CREATE TABLE site_access (
	account_id VARCHAR(40)  NOT NULL,
	note       VARCHAR(255) NOT NULL DEFAULT '',
	created_at DATETIME     NOT NULL DEFAULT UTC_TIMESTAMP(),
	PRIMARY KEY (account_id),
	CONSTRAINT site_access_account FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
