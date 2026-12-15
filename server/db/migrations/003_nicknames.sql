-- Nickname de las cuentas: el nombre con el que se ven en los servidores. Único sin distinguir mayúsculas ni tildes
-- (collation utf8mb4_unicode_ci de la tabla). Lo pone el proxy en el primer login (nombre de Discord, con un número
-- si ya está tomado) y el jugador lo cambia desde Opciones > Cuenta cada 30 días (proxy/nickname.go). Los invitados
-- no pueden usar un nickname registrado: lo frenan el proxy al entrar y el plugin cszm_nick en el juego.
ALTER TABLE accounts
	ADD COLUMN nickname            VARCHAR(32) NULL AFTER name,
	ADD COLUMN nickname_changed_at DATETIME    NULL AFTER nickname, -- último cambio del jugador (NULL = nunca lo cambió)
	ADD UNIQUE KEY accounts_nickname (nickname);
