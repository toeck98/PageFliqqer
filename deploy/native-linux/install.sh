#!/usr/bin/env bash
# Installiert PageFliqqer ohne Container auf Debian oder Ubuntu (T-801). Als root aus einem Checkout des
# Repositories (oder des Quellarchivs eines Releases) ausführen:
#
#   sudo ./deploy/native-linux/install.sh --domain reader.example.org --kavita-upstream http://127.0.0.1:5000
#
# Optionen:
#   --domain NAME            öffentlicher Hostname der App (READER_DOMAIN)
#   --kavita-upstream URL    Adresse von Kavita aus Sicht dieses Rechners (KAVITA_UPSTREAM)
#   --tls-mode MODUS         acme-http (Standard) | acme-dns | internal | off
#   --email ADRESSE          Kontaktadresse für Let's Encrypt (ACME_EMAIL), optional
#   --repo OWNER/REPO        Quelle der Releases (Standard: toeck98/PageFliqqer)
#   --version X.Y.Z          bestimmte Version statt der neuesten
#   --archive DATEI          ein bereits geladenes Archiv pagefliqqer-web-<Version>.tar.gz verwenden
#   --skip-attestation       Herkunftsnachweis nicht prüfen (nur bewusst setzen, siehe Anleitung)
#   --no-caddy-install       Caddy nicht über apt einrichten (bereits vorhanden)
#   --no-gh-install          GitHub CLI nicht über apt einrichten
#
# Das Skript ist wiederholbar: Vorhandene Einstellungen in /etc/reader/reader.env bleiben unverändert.
# Es richtet die automatische Aktualisierung ein, schaltet sie aber nicht ein (reader-update.timer).
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
READER_ROOT="${READER_ROOT:-/var/www/reader}"
READER_ETC="${READER_ETC:-/etc/reader}"

log() { printf 'install: %s\n' "$*"; }
die() {
	printf 'install: Fehler: %s\n' "$*" >&2
	exit 1
}

domain="" upstream="" tls_mode="" email="" repo="" want_version="" archive=""
skip_attestation=0 install_caddy=1 install_gh=1

while [ $# -gt 0 ]; do
	case "$1" in
		--domain) domain="${2:?--domain braucht einen Hostnamen}"; shift 2 ;;
		--kavita-upstream) upstream="${2:?--kavita-upstream braucht eine URL}"; shift 2 ;;
		--tls-mode) tls_mode="${2:?--tls-mode braucht einen Modus}"; shift 2 ;;
		--email) email="${2:?--email braucht eine Adresse}"; shift 2 ;;
		--repo) repo="${2:?--repo braucht OWNER/REPO}"; shift 2 ;;
		--version) want_version="${2:?--version braucht eine Versionsnummer}"; shift 2 ;;
		--archive) archive="${2:?--archive braucht eine Datei}"; shift 2 ;;
		--skip-attestation) skip_attestation=1; shift ;;
		--no-caddy-install) install_caddy=0; shift ;;
		--no-gh-install) install_gh=0; shift ;;
		-h | --help) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) die "unbekannte Option: $1 (siehe --help)" ;;
	esac
done

[ "$(id -u)" -eq 0 ] || die "bitte als root ausführen (sudo)"
for f in Caddyfile update.sh render-config.sh opds-routes.sh caddy-reader.conf reader-update.service reader-update.timer; do
	[ -f "$SRC/$f" ] || die "$SRC/$f fehlt; das Skript muss in einem vollständigen Checkout von deploy/native-linux liegen"
done

# ---- 1. Pakete -------------------------------------------------------------------------------------
if [ "${READER_SKIP_PACKAGES:-0}" != "1" ]; then
	# shellcheck source=/dev/null
	. /etc/os-release
	case " ${ID:-} ${ID_LIKE:-} " in
		*" debian "* | *" ubuntu "*) ;;
		*) die "dieses Skript unterstützt Debian und Ubuntu (gefunden: ${ID:-unbekannt}); andere Systeme: docs/deploy/linux-native.md, Abschnitt Handarbeit" ;;
	esac
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -qq
	apt-get install -y -qq curl jq gnupg ca-certificates util-linux >/dev/null

	if [ "$install_caddy" -eq 1 ] && ! command -v caddy >/dev/null 2>&1; then
		log "richte das Caddy-Paketarchiv ein (laut caddyserver.com/docs/install)"
		apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https >/dev/null
		curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' |
			gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
		curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
			-o /etc/apt/sources.list.d/caddy-stable.list
		chmod 0644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
		apt-get update -qq
		apt-get install -y -qq caddy >/dev/null
	fi

	# gh prüft den Herkunftsnachweis; "gh attestation" gibt es ab Version 2.49 (ältere Pakete der Distribution
	# reichen nicht).
	if [ "$install_gh" -eq 1 ] && ! gh attestation --help >/dev/null 2>&1; then
		log "richte das Paketarchiv der GitHub CLI ein (laut cli.github.com)"
		install -d -m 0755 /etc/apt/keyrings
		curl -fsSL 'https://cli.github.com/packages/githubcli-archive-keyring.gpg' \
			-o /etc/apt/keyrings/githubcli-archive-keyring.gpg
		chmod 0644 /etc/apt/keyrings/githubcli-archive-keyring.gpg
		printf 'deb [arch=%s signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main\n' \
			"$(dpkg --print-architecture)" >/etc/apt/sources.list.d/github-cli.list
		apt-get update -qq
		apt-get install -y -qq gh >/dev/null
	fi
fi
command -v caddy >/dev/null 2>&1 || die "caddy ist nicht installiert (--no-caddy-install nur setzen, wenn es bereits vorhanden ist)"

# ---- 2. Verzeichnisse, Skripte, Dienste -------------------------------------------------------------
install -d -m 0755 "$READER_ROOT" "$READER_ROOT/releases" "$READER_ETC" "$READER_ETC/caddy"
install -m 0755 "$SRC/update.sh" /usr/local/sbin/reader-update
install -m 0755 "$SRC/render-config.sh" /usr/local/sbin/reader-render-config
install -m 0755 "$SRC/opds-routes.sh" /usr/local/sbin/reader-opds-routes
install -m 0644 "$SRC/reader-update.service" /etc/systemd/system/reader-update.service
install -m 0644 "$SRC/reader-update.timer" /etc/systemd/system/reader-update.timer
install -d -m 0755 /etc/systemd/system/caddy.service.d
install -m 0644 "$SRC/caddy-reader.conf" /etc/systemd/system/caddy.service.d/reader.conf

# Vorhandenes Caddyfile (z. B. die Willkommensseite des Pakets) einmalig sichern.
install -d -m 0755 /etc/caddy
if [ -f /etc/caddy/Caddyfile ] && ! cmp -s "$SRC/Caddyfile" /etc/caddy/Caddyfile && [ ! -e /etc/caddy/Caddyfile.pre-reader ]; then
	cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.pre-reader
	log "bisheriges Caddyfile gesichert als /etc/caddy/Caddyfile.pre-reader"
fi
install -m 0644 "$SRC/Caddyfile" /etc/caddy/Caddyfile

# ---- 3. Einstellungen -------------------------------------------------------------------------------
env_file="$READER_ETC/reader.env"
if [ ! -f "$env_file" ]; then
	(
		umask 077
		cat >"$env_file" <<EOF
# Einstellungen der nativen Installation (T-801). Nach Änderungen:
#   sudo reader-render-config && sudo systemctl restart caddy
# Auth Keys der Nutzer stehen hier nie; sie liegen nur auf dem Gerät.

# Öffentlicher Hostname der App (eigene Subdomain, nicht unter einem Unterpfad der Kavita-Domain). Bei TLS_MODE=off egal.
READER_DOMAIN=${domain}

# Adresse von Kavita aus Sicht dieses Rechners, z. B. http://127.0.0.1:5000
KAVITA_UPSTREAM=${upstream}

# acme-http (Standard) | acme-dns | internal | off
TLS_MODE=${tls_mode:-acme-http}

# Kontaktadresse für Let's Encrypt, optional
ACME_EMAIL=${email}

# Nur für TLS_MODE=acme-dns (Caddy mit DNS-Modul nötig, siehe docs/deploy/linux-native.md)
ACME_DNS_PROVIDER=
ACME_DNS_API_TOKEN=

# Übersetzungsdienst (optional): leer = aus. Mit reader-translator.service: http://127.0.0.1:8787
TRANSLATOR_UPSTREAM=

# OPDS-Quellen (optional, docs/deploy/opds.md): on = Kavitas OPDS-Server unter /opds/kavita/ freigeben
OPDS_KAVITA=off
# Weitere OPDS-Server: name=Adresse, durch Komma getrennt, z. B. calibre|Calibre-Web=http://127.0.0.1:8083
OPDS_UPSTREAMS=
EOF
	)
	log "Einstellungen angelegt: $env_file"
else
	log "vorhandene Einstellungen bleiben unverändert: $env_file"
	if [ -n "$domain$upstream$tls_mode$email" ]; then
		log "Hinweis: --domain, --kavita-upstream, --tls-mode und --email wirken nur beim ersten Anlegen; bitte $env_file bearbeiten."
	fi
fi
chmod 0600 "$env_file"

# Quelle der Releases für update.sh (nur wenn angegeben; ein Token gehört nicht hierher, siehe update.env).
if [ -n "$repo" ]; then
	update_env="$READER_ETC/update.env"
	touch "$update_env"
	chmod 0600 "$update_env"
	grep -v '^READER_REPO=' "$update_env" >"$update_env.new" || true
	printf 'READER_REPO=%s\n' "$repo" >>"$update_env.new"
	chmod 0600 "$update_env.new"
	mv -f "$update_env.new" "$update_env"
fi

systemctl daemon-reload

# ---- 4. Release holen -------------------------------------------------------------------------------
update_args=()
[ -z "$repo" ] || update_args+=(--repo "$repo")
[ -z "$want_version" ] || update_args+=(--version "$want_version")
[ -z "$archive" ] || update_args+=(--archive "$archive")
[ "$skip_attestation" -eq 0 ] || update_args+=(--skip-attestation)
/usr/local/sbin/reader-update "${update_args[@]}"

# ---- 5. Konfiguration erzeugen, Caddy starten --------------------------------------------------------
if ! /usr/local/sbin/reader-render-config; then
	cat >&2 <<EOF

install: Die App ist installiert, die Einstellungen sind aber unvollständig oder ungültig.
install: $env_file ausfüllen und danach ausführen:
install:   sudo reader-render-config && sudo systemctl enable --now caddy && sudo systemctl restart caddy
EOF
	exit 1
fi

systemctl enable caddy >/dev/null 2>&1
systemctl restart caddy
sleep 2
systemctl is-active --quiet caddy || die "Caddy läuft nicht (journalctl -u caddy -n 50)"

log "fertig. Prüfen: curl -sI https://<READER_DOMAIN>/ (Zertifikat und Status 200)"
log "Automatische Updates sind aus. Einschalten: sudo systemctl enable --now reader-update.timer"
