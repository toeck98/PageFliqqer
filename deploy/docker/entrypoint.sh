#!/bin/sh
# Startskript des Reader-Images (T-103): leitet aus den Umgebungsvariablen (plan.yaml: architecture.config)
# die Betriebsart ab und erzeugt die kleinen Caddy-Bausteine, die von der Konfiguration abhängen.
# Es gibt keine Geheimnisse aus: Auth Keys der Nutzer laufen nur als Header durch Caddy und werden nie gespeichert.
set -eu

fail() {
	echo "reader: $*" >&2
	exit 1
}

TLS_MODE="${TLS_MODE:-acme-http}"
: "${KAVITA_UPSTREAM:?KAVITA_UPSTREAM fehlt (z. B. http://kavita:5000)}"

case "$TLS_MODE" in
	off)
		# Ein vorgeschalteter Reverse Proxy übernimmt TLS; Caddy hört nur auf Klartext-HTTP.
		READER_SITE_ADDRESS=":80"
		;;
	acme-http | acme-dns | internal)
		: "${READER_DOMAIN:?READER_DOMAIN fehlt (öffentlicher Hostname der App)}"
		READER_SITE_ADDRESS="$READER_DOMAIN"
		;;
	*)
		fail "unbekannter TLS_MODE '$TLS_MODE' (erlaubt: acme-http, acme-dns, internal, off)"
		;;
esac

if [ "$TLS_MODE" = "acme-dns" ]; then
	: "${ACME_DNS_PROVIDER:?ACME_DNS_PROVIDER fehlt (Name des Caddy-DNS-Moduls, z. B. cloudflare)}"
	: "${ACME_DNS_API_TOKEN:?ACME_DNS_API_TOKEN fehlt}"
fi

mkdir -p /tmp/caddy

# Kontaktadresse für Let's Encrypt (nur sinnvoll mit eigenem Zertifikat).
if [ -n "${ACME_EMAIL:-}" ] && [ "$TLS_MODE" != "off" ]; then
	printf 'email %s\n' "$ACME_EMAIL" >/tmp/caddy/global.caddy
else
	: >/tmp/caddy/global.caddy
fi

# Übersetzungsdienst: nur mit TRANSLATOR_UPSTREAM; sonst meldet /translate/ 404 ("Funktion aus").
if [ -n "${TRANSLATOR_UPSTREAM:-}" ]; then
	# Der Dienst holt erst die Seite von Kavita (bis 60 s) und wartet dann auf das Modell (bis 100 s je
	# Versuch, ein Versuch mehr bei ungültiger Antwort); lokale Modelle brauchen oft über eine Minute.
	cat >/tmp/caddy/translate.caddy <<EOF
handle /translate/* {
	reverse_proxy ${TRANSLATOR_UPSTREAM} {
		transport http {
			read_timeout 240s
		}
	}
}
EOF
else
	cat >/tmp/caddy/translate.caddy <<'EOF'
handle /translate/* {
	respond "Not found" 404
}
EOF
fi

# OPDS-Quellen (T-902): opds.caddy und opds-index.json aus OPDS_KAVITA und OPDS_UPSTREAMS; das Skript prüft die
# Werte und bricht bei Fehlern ab. Ohne beide Variablen liefert /opds/index.json eine leere Liste.
OPDS_KAVITA="${OPDS_KAVITA:-off}" OPDS_UPSTREAMS="${OPDS_UPSTREAMS:-}" \
	/usr/local/bin/reader-opds-routes.sh /tmp/caddy/opds.caddy || fail "ungültige OPDS-Einstellungen (OPDS_KAVITA, OPDS_UPSTREAMS)"

export READER_SITE_ADDRESS TLS_MODE KAVITA_UPSTREAM

caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null ||
	fail "die Caddy-Konfiguration ist ungültig (caddy validate)"

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
