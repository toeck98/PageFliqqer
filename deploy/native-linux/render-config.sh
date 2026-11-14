#!/usr/bin/env bash
# Erzeugt aus /etc/reader/reader.env die Caddy-Bausteine der nativen Installation (T-801) und prüft die
# Konfiguration. Das entspricht dem, was im Container entrypoint.sh tut (deploy/docker/entrypoint.sh).
#
# Ausgabe unter /etc/reader/caddy/:
#   derived.env      READER_SITE_ADDRESS, KAVITA_UPSTREAM, READER_WEB_ROOT (Umgebung des Caddy-Dienstes)
#   global.caddy     "email <ACME_EMAIL>" oder leer
#   tls.caddy        Zertifikatsregel je nach TLS_MODE
#   translate.caddy  Weiterleitung an den Übersetzungsdienst oder 404
#   opds.caddy       OPDS-Routen (Kavita, weitere Server) und 404 für alles andere unter /opds/
#   opds-index.json  Quellenliste für /opds/index.json
#
# Nach einer Änderung an reader.env: sudo reader-render-config && sudo systemctl restart caddy
# (Umgebungsvariablen lädt Caddy nur beim Start; "reload" genügt hier nicht.)
set -euo pipefail

READER_ETC="${READER_ETC:-/etc/reader}"
READER_ROOT="${READER_ROOT:-/var/www/reader}"
ENV_FILE="$READER_ETC/reader.env"
OUT="$READER_ETC/caddy"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"

fail() {
	printf 'reader-render-config: %s\n' "$*" >&2
	exit 1
}

[ -r "$ENV_FILE" ] || fail "$ENV_FILE fehlt oder ist nicht lesbar"

# NAME=Wert-Zeilen einlesen, ohne die Datei als Shell auszuführen.
READER_DOMAIN="" KAVITA_UPSTREAM="" TLS_MODE="acme-http" ACME_EMAIL="" TRANSLATOR_UPSTREAM=""
ACME_DNS_PROVIDER="" ACME_DNS_API_TOKEN="" OPDS_KAVITA="off" OPDS_UPSTREAMS=""
while IFS= read -r line || [ -n "$line" ]; do
	line="${line%$'\r'}"
	case "$line" in '' | '#'*) continue ;; esac
	name="${line%%=*}"
	value="${line#*=}"
	name="${name//[[:space:]]/}"
	value="${value%\"}"
	value="${value#\"}"
	case "$name" in
		READER_DOMAIN | KAVITA_UPSTREAM | TLS_MODE | ACME_EMAIL | TRANSLATOR_UPSTREAM | ACME_DNS_PROVIDER | ACME_DNS_API_TOKEN | OPDS_KAVITA | OPDS_UPSTREAMS)
			printf -v "$name" '%s' "$value"
			;;
	esac
done <"$ENV_FILE"

# Werte werden in Caddy-Konfiguration eingesetzt: keine Zeilenumbrüche, Leerzeichen oder Klammern zulassen.
safe() { # Name, Wert, Muster
	[[ "$2" =~ $3 ]] || fail "$1 enthält unzulässige Zeichen"
}
# Schema, Host (auch IPv6 in eckigen Klammern) mit Port, optional Pfad. "]" steht in der Klammer vorn, "-" hinten.
URL_RE='^https?://[]A-Za-z0-9._:[-]+(/[A-Za-z0-9._~/%-]*)?$'

[ -n "$KAVITA_UPSTREAM" ] || fail "KAVITA_UPSTREAM fehlt (z. B. http://127.0.0.1:5000)"
safe KAVITA_UPSTREAM "$KAVITA_UPSTREAM" "$URL_RE"
[ -z "$TRANSLATOR_UPSTREAM" ] || safe TRANSLATOR_UPSTREAM "$TRANSLATOR_UPSTREAM" "$URL_RE"
[ -z "$ACME_EMAIL" ] || safe ACME_EMAIL "$ACME_EMAIL" '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$'

case "$TLS_MODE" in
	off)
		# Ein vorgeschalteter Reverse Proxy übernimmt TLS; Caddy hört nur auf Klartext-HTTP.
		SITE_ADDRESS=":80"
		;;
	acme-http | acme-dns | internal)
		[ -n "$READER_DOMAIN" ] || fail "READER_DOMAIN fehlt (öffentlicher Hostname der App)"
		safe READER_DOMAIN "$READER_DOMAIN" '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$'
		SITE_ADDRESS="$READER_DOMAIN"
		;;
	*) fail "unbekannter TLS_MODE '$TLS_MODE' (erlaubt: acme-http, acme-dns, internal, off)" ;;
esac

if [ "$TLS_MODE" = "acme-dns" ]; then
	[ -n "$ACME_DNS_PROVIDER" ] || fail "ACME_DNS_PROVIDER fehlt (Name des Caddy-DNS-Moduls, z. B. cloudflare)"
	[ -n "$ACME_DNS_API_TOKEN" ] || fail "ACME_DNS_API_TOKEN fehlt"
	safe ACME_DNS_PROVIDER "$ACME_DNS_PROVIDER" '^[a-z0-9_]+$'
fi

install -d -m 0755 "$OUT"

# Gemeinsam mit systemd gelesen (EnvironmentFile): einfache NAME=Wert-Zeilen, keine Anführungszeichen.
umask 022
{
	printf 'READER_SITE_ADDRESS=%s\n' "$SITE_ADDRESS"
	printf 'KAVITA_UPSTREAM=%s\n' "$KAVITA_UPSTREAM"
	printf 'READER_WEB_ROOT=%s\n' "$READER_ROOT/current"
	printf 'TLS_MODE=%s\n' "$TLS_MODE"
	# Nur für acme-dns: Der Token steht in der Umgebung des Dienstes, nicht in einer Caddy-Datei.
	if [ "$TLS_MODE" = "acme-dns" ]; then
		printf 'ACME_DNS_API_TOKEN=%s\n' "$ACME_DNS_API_TOKEN"
	fi
} >"$OUT/derived.env.new"
# derived.env kann den DNS-Token enthalten; nur root liest die Datei (systemd liest sie als root).
chmod 0600 "$OUT/derived.env.new"
mv -f "$OUT/derived.env.new" "$OUT/derived.env"

if [ -n "$ACME_EMAIL" ] && [ "$TLS_MODE" != "off" ]; then
	printf 'email %s\n' "$ACME_EMAIL" >"$OUT/global.caddy"
else
	: >"$OUT/global.caddy"
fi

case "$TLS_MODE" in
	acme-http)
		printf '%s\n' '# TLS_MODE=acme-http: Caddy holt das Zertifikat selbst (Let'"'"'s Encrypt, HTTP-Challenge).' >"$OUT/tls.caddy"
		;;
	acme-dns)
		# Braucht ein Caddy mit DNS-Modul (sudo caddy add-package <Modul>), siehe docs/deploy/linux-native.md.
		printf 'tls {\n\tdns %s {$ACME_DNS_API_TOKEN}\n}\n' "$ACME_DNS_PROVIDER" >"$OUT/tls.caddy"
		;;
	internal)
		printf '%s\n' '# TLS_MODE=internal: Zertifikat der internen Test-CA von Caddy. Das iPad vertraut ihr nicht von selbst.' 'tls internal' >"$OUT/tls.caddy"
		;;
	off)
		printf '%s\n' '# TLS_MODE=off: TLS übernimmt ein vorgeschalteter Reverse Proxy.' >"$OUT/tls.caddy"
		;;
esac

# Übersetzungsdienst: nur mit TRANSLATOR_UPSTREAM; sonst meldet /translate/ 404 ("Funktion aus").
if [ -n "$TRANSLATOR_UPSTREAM" ]; then
	cat >"$OUT/translate.caddy" <<EOF
handle /translate/* {
	reverse_proxy ${TRANSLATOR_UPSTREAM} {
		transport http {
			read_timeout 240s
		}
	}
}
EOF
else
	cat >"$OUT/translate.caddy" <<'EOF'
handle /translate/* {
	respond "Not found" 404
}
EOF
fi

# OPDS-Quellen (T-902): opds.caddy und opds-index.json; das Skript prüft die Werte und bricht bei Fehlern ab.
# Ohne OPDS_KAVITA und OPDS_UPSTREAMS liefert /opds/index.json eine leere Liste.
OPDS_SCRIPT="${READER_OPDS_ROUTES:-/usr/local/sbin/reader-opds-routes}"
[ -x "$OPDS_SCRIPT" ] || OPDS_SCRIPT="$(dirname "$0")/opds-routes.sh"
[ -r "$OPDS_SCRIPT" ] || fail "reader-opds-routes fehlt (erwartet unter /usr/local/sbin oder neben diesem Skript)"
OPDS_KAVITA="$OPDS_KAVITA" OPDS_UPSTREAMS="$OPDS_UPSTREAMS" sh "$OPDS_SCRIPT" "$OUT/opds.caddy" ||
	fail "ungültige OPDS-Einstellungen (OPDS_KAVITA, OPDS_UPSTREAMS in $ENV_FILE)"

# Konfiguration prüfen. Die Umgebung wird wie vom Dienst gesetzt, ohne dass Geheimnisse in der Prozessliste stehen.
if command -v caddy >/dev/null 2>&1 && [ -r "$CADDYFILE" ]; then
	(
		set -a
		while IFS='=' read -r k v; do
			[ -n "$k" ] && export "$k=$v"
		done <"$OUT/derived.env"
		set +a
		caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null
	) || fail "die Caddy-Konfiguration ist ungültig (sudo caddy validate --config $CADDYFILE --adapter caddyfile zeigt Einzelheiten)"
	printf 'reader-render-config: Konfiguration in Ordnung\n'
else
	printf 'reader-render-config: caddy oder %s fehlt; Konfiguration nicht geprüft\n' "$CADDYFILE" >&2
fi
