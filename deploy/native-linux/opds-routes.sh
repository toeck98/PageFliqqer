#!/bin/sh
# Erzeugt die Caddy-Bausteine für OPDS-Quellen der nativen Linux-Installation (T-902, D-21).
# Installiert als /usr/local/sbin/reader-opds-routes; reader-render-config ruft es auf.
#
#   opds-routes.sh <Ausgabedatei>      z. B. /etc/reader/caddy/opds.caddy
#
# Eingabe über die Umgebung (reader-render-config setzt sie aus /etc/reader/reader.env):
#   OPDS_KAVITA      on | off (Standard off): Kavitas eigenen OPDS-Server unter /opds/kavita/ freigeben
#   OPDS_UPSTREAMS   weitere Server als name=Adresse, durch Komma getrennt; optional Anzeigename:
#                    name|Anzeigename=http://host:port  (z. B. calibre|Calibre-Web=http://127.0.0.1:8083)
#
# Ausgabe (im Verzeichnis der Ausgabedatei):
#   <Ausgabedatei>     handle-Blöcke für /opds/*; deploy/native-linux/Caddyfile bindet sie per "import" ein
#   opds-index.json    Quellenliste, die /opds/index.json ausliefert (Namen und Anzeigenamen, keine Adressen)
#
# Dieses Skript steht dreimal im Repository (deploy/docker, deploy/native-linux, PowerShell-Fassung unter
# deploy/native-windows). Der Test apps/web/src/lib/deploy/opds-routes.test.ts hält Docker- und Linux-Fassung
# gleich; wer eine Regel ändert, ändert sie in allen drei Fassungen.
#
# Sicherheit: Namen und Adressen werden streng geprüft, weil sie in Caddy-Konfiguration landen. Es gibt keinen
# Weg, ein frei gewähltes Ziel anzusprechen: nur Kavita (KAVITA_UPSTREAM) und die hier eingetragenen Namen.
set -eu

fail() {
	echo "opds-routes: $*" >&2
	exit 1
}

OUT="${1:-}"
[ -n "$OUT" ] || fail "Aufruf: opds-routes.sh <Ausgabedatei>"
OUT_DIR="$(dirname "$OUT")"
[ -d "$OUT_DIR" ] || fail "Verzeichnis $OUT_DIR fehlt"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
OUT="$OUT_DIR/$(basename "$OUT")"
INDEX_FILE="$OUT_DIR/opds-index.json"

OPDS_KAVITA="${OPDS_KAVITA:-off}"
OPDS_UPSTREAMS="${OPDS_UPSTREAMS:-}"

case "$OPDS_KAVITA" in
	on | off) ;;
	*) fail "OPDS_KAVITA muss 'on' oder 'off' sein (gefunden: '$OPDS_KAVITA')" ;;
esac

# Adresse: Schema, Host (auch IPv6 in eckigen Klammern) und Port, ohne Pfad (reverse_proxy erlaubt keinen).
ADDRESS_RE='^https?://[]A-Za-z0-9._:[-]+$'
ENTRY_RE='^([a-z][a-z0-9-]*)(\|[A-Za-z0-9 ._-]{1,40})?=(.+)$'

SOURCES=""
UPSTREAM_BLOCKS=""
SEEN=" kavita index "

add_source() { # Name, Anzeigename, Art
	[ -z "$SOURCES" ] || SOURCES="$SOURCES,"
	SOURCES="$SOURCES{\"name\":\"$1\",\"displayName\":\"$2\",\"kind\":\"$3\"}"
}

if [ "$OPDS_KAVITA" = "on" ]; then
	add_source kavita Kavita kavita
fi

LIST="$(printf '%s\n' "$OPDS_UPSTREAMS" | tr ',' '\n')"
while IFS= read -r raw; do
	entry="$(printf '%s' "$raw" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
	[ -n "$entry" ] || continue
	printf '%s' "$entry" | grep -Eq "$ENTRY_RE" ||
		fail "OPDS_UPSTREAMS: Eintrag '$entry' hat nicht die Form name=http://host:port (oder name|Anzeigename=...)"
	left="${entry%%=*}"
	address="${entry#*=}"
	name="${left%%|*}"
	display="$name"
	case "$left" in *'|'*) display="${left#*|}" ;; esac
	case " $SEEN " in
		*" $name "*) fail "OPDS_UPSTREAMS: Name '$name' ist reserviert oder doppelt (reserviert: kavita, index)" ;;
	esac
	printf '%s' "$address" | grep -Eq "$ADDRESS_RE" ||
		fail "OPDS_UPSTREAMS: Adresse zu '$name' ist ungültig (erwartet http(s)://Host[:Port] ohne Pfad)"
	SEEN="$SEEN$name "
	add_source "$name" "$display" opds
	UPSTREAM_BLOCKS="$UPSTREAM_BLOCKS
	# Weiterer OPDS-Server '$name': Präfix entfernen, Authorization-Header des Browsers wird durchgereicht.
	@opds_$(printf '%s' "$name" | tr '-' '_') path_regexp ^/opds/$name(/.*)?\$
	handle @opds_$(printf '%s' "$name" | tr '-' '_') {
		log_skip
		route {
			uri strip_prefix /opds/$name
			reverse_proxy $address {
				transport http {
					read_timeout 180s
				}
			}
		}
	}
"
done <<EOF
$LIST
EOF

umask 022
printf '{"sources":[%s]}\n' "$SOURCES" >"$INDEX_FILE.new"
mv -f "$INDEX_FILE.new" "$INDEX_FILE"

{
	cat <<EOF
# Erzeugt von opds-routes.sh (T-902); nicht von Hand bearbeiten. Eingabe: OPDS_KAVITA=$OPDS_KAVITA und OPDS_UPSTREAMS.

# Quellenliste für die App: Namen und Anzeigenamen, keine Adressen.
@opds_index path_regexp ^/opds/index\.json\$
handle @opds_index {
	root * $OUT_DIR
	rewrite * /opds-index.json
	header Cache-Control "no-cache"
	file_server
}
EOF

	if [ "$OPDS_KAVITA" = "on" ]; then
		cat <<'EOF'

# Kavitas eigener OPDS-Server (D-21). Der Browser sendet den Auth Key nur im Header x-api-key; Caddy setzt ihn beim
# Weiterleiten in den Pfad /api/opds/<Schlüssel>/ ein. Der Schlüssel steht deshalb in keiner vom Browser aufgerufenen
# Adresse. Anfragen ohne gültigen Header erhalten 401. Das Zugriffsprotokoll ist ohnehin aus; log_skip hält den
# umgeschriebenen Pfad auch aus einem später zugeschalteten Protokoll heraus.
@opds_kavita path_regexp ^/opds/kavita(/.*)?$
handle @opds_kavita {
	log_skip

	# Nur URL-sichere Zeichen: Ein Header mit "/" oder ".." könnte sonst den Pfad zu Kavita verbiegen.
	@opds_kavita_key header_regexp opds_key x-api-key ^[A-Za-z0-9_-]{1,128}$

	handle @opds_kavita_key {
		# Seitenbilder (Page Streaming). Kavitas Bildroute speichert den Lesestand standardmäßig. Nach dem Quelltext
		# (OPDSController.GetPageStreamedImage: "if (!userAgent.StartsWith("Panels") || !saveProgress) speichern")
		# unterdrückt saveProgress=false das Speichern nicht; nur ein User-Agent, der mit "Panels" beginnt, bei
		# weggelassenem saveProgress tut es. Der Lesestand soll ausschließlich über die Outbox der App laufen (D-21,
		# FR-906), auch beim Herunterladen und Vorladen. Deshalb entfernt Caddy einen vom Client gesendeten
		# Parameter und setzt den User-Agent. Gegen einen echten Server nicht gemessen (docs/spikes/T-901-opds.md).
		@opds_kavita_image path_regexp ^/opds/kavita/image$
		handle @opds_kavita_image {
			route {
				uri query -saveProgress
				uri strip_prefix /opds/kavita
				rewrite * /api/opds/{http.request.header.x-api-key}{path}
				reverse_proxy {$KAVITA_UPSTREAM} {
					header_up User-Agent "Panels (PageFliqqer)"
					transport http {
						read_timeout 180s
					}
				}
			}
		}

		# Kataloge, Suche und alles Übrige.
		handle {
			route {
				uri strip_prefix /opds/kavita
				rewrite * /api/opds/{http.request.header.x-api-key}{path}
				reverse_proxy {$KAVITA_UPSTREAM} {
					transport http {
						read_timeout 180s
					}
				}
			}
		}
	}

	handle {
		respond "Unauthorized" 401
	}
}
EOF
	fi

	if [ -n "$UPSTREAM_BLOCKS" ]; then
		printf '%s' "$UPSTREAM_BLOCKS"
	fi

	cat <<'EOF'

# Alles andere unter /opds/ gehört nicht zu einer freigegebenen Quelle. Auch hier ein Regex-Matcher: So bleibt die
# Reihenfolge der handle-Blöcke wie geschrieben (Caddy ordnet nur Blöcke mit path-Matcher nach Pfadlänge um).
@opds_other path_regexp ^/opds(/.*)?$
handle @opds_other {
	respond "Not found" 404
}
EOF
} >"$OUT.new"
mv -f "$OUT.new" "$OUT"
