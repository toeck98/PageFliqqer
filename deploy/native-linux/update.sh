#!/usr/bin/env bash
# Aktualisiert die native Installation unter Linux auf ein Release (T-801, T-803) oder rollt zurück.
#
#   update.sh                        neuestes Release installieren
#   update.sh --version 1.2.3        genau diese Version installieren (auch eine ältere)
#   update.sh --check                nur prüfen: Exit 0 = aktuell, 10 = Update verfügbar
#   update.sh --rollback             zur vorherigen Version zurückkehren
#   update.sh --archive DATEI        ein bereits geladenes Archiv installieren (kein Netz)
#
# Ablauf: Release-Archiv (tar.gz) und SHA256SUMS laden, Prüfsumme und Herkunftsnachweis (Sigstore, GitHub
# Artifact Attestation) prüfen, in /var/www/reader/releases/<Version> entpacken und den Symlink "current"
# atomar umschalten (rename). Caddy liest bei jeder Anfrage über den Symlink; es gibt keine Unterbrechung
# und keinen Neustart. Die vorherige Version bleibt als Symlink "previous" für --rollback erhalten.
#
# Der Auth Key eines Nutzers kommt hier nirgends vor. Ein GitHub-Token (nur für private Repositories) liegt in
# /etc/reader/update.env als GITHUB_TOKEN und wird nie auf der Kommandozeile übergeben oder ausgegeben.
set -euo pipefail

READER_ROOT="${READER_ROOT:-/var/www/reader}"
READER_ETC="${READER_ETC:-/etc/reader}"
GITHUB_API_URL="${GITHUB_API_URL:-https://api.github.com}"
DEFAULT_REPO="toeck98/PageFliqqer"

log() { printf 'reader-update: %s\n' "$*"; }
warn() { printf 'reader-update: Warnung: %s\n' "$*" >&2; }
die() {
	printf 'reader-update: Fehler: %s\n' "$*" >&2
	exit 1
}

usage() {
	sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
}

# Liest NAME=Wert-Zeilen, ohne die Datei als Shell-Skript auszuführen. Nur freigegebene Namen werden übernommen,
# und nur, wenn sie nicht schon in der Umgebung stehen (die Umgebung hat Vorrang).
load_env_file() {
	local file="$1" line name value
	[ -r "$file" ] || return 0
	while IFS= read -r line || [ -n "$line" ]; do
		line="${line%$'\r'}"
		case "$line" in '' | '#'*) continue ;; esac
		name="${line%%=*}"
		value="${line#*=}"
		name="${name//[[:space:]]/}"
		case "$name" in
			READER_REPO | GITHUB_TOKEN | GH_TOKEN | READER_KEEP_RELEASES)
				if [ -z "${!name:-}" ]; then
					value="${value%\"}"
					value="${value#\"}"
					export "$name=$value"
				fi
				;;
		esac
	done <"$file"
}

# ---- Optionen --------------------------------------------------------------------------------------
want_version=""
archive=""
checksums=""
mode="update"
skip_attestation=0
repo_opt=""
keep_opt=""

while [ $# -gt 0 ]; do
	case "$1" in
		--version) want_version="${2:?--version braucht eine Versionsnummer}"; shift 2 ;;
		--archive) archive="${2:?--archive braucht eine Datei}"; shift 2 ;;
		--checksums) checksums="${2:?--checksums braucht eine Datei}"; shift 2 ;;
		--repo) repo_opt="${2:?--repo braucht OWNER/REPO}"; shift 2 ;;
		--keep) keep_opt="${2:?--keep braucht eine Zahl}"; shift 2 ;;
		--check) mode="check"; shift ;;
		--rollback) mode="rollback"; shift ;;
		--skip-attestation) skip_attestation=1; shift ;;
		-h | --help) usage; exit 0 ;;
		*) die "unbekannte Option: $1 (siehe --help)" ;;
	esac
done

load_env_file "$READER_ETC/update.env"
repo="${repo_opt:-${READER_REPO:-$DEFAULT_REPO}}"
keep="${keep_opt:-${READER_KEEP_RELEASES:-3}}"
token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"

case "$repo" in */*) ;; *) die "Repository muss die Form OWNER/REPO haben: $repo" ;; esac
[[ "$repo" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || die "ungültiger Repository-Name: $repo"
[[ "$keep" =~ ^[0-9]+$ ]] && [ "$keep" -ge 1 ] || die "--keep erwartet eine Zahl ab 1"

valid_version() { [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; }
[ -z "$want_version" ] || valid_version "$want_version" || die "ungültige Version: $want_version (erwartet z. B. 1.0.0)"

[ -d "$READER_ROOT" ] || die "$READER_ROOT fehlt; zuerst install.sh ausführen"
mkdir -p "$READER_ROOT/releases"

exec 9>"$READER_ROOT/.update.lock"
flock -n 9 || die "ein anderer Lauf von update.sh ist aktiv"

# ---- Stand der Installation ------------------------------------------------------------------------
link_version() { # Version, auf die ein Symlink zeigt (leer, wenn er fehlt)
	local target
	target="$(readlink "$READER_ROOT/$1" 2>/dev/null || true)"
	[ -n "$target" ] && basename "$target" || true
}
current="$(link_version current)"
previous="$(link_version previous)"

# Setzt einen Symlink atomar: neuen Link unter anderem Namen anlegen, dann per rename über den alten legen.
set_link() { # Name, Version
	ln -sfn "releases/$2" "$READER_ROOT/$1.new"
	mv -T "$READER_ROOT/$1.new" "$READER_ROOT/$1"
}

# ---- Rollback --------------------------------------------------------------------------------------
if [ "$mode" = "rollback" ]; then
	[ -n "$previous" ] || die "keine vorherige Version vorhanden"
	[ -d "$READER_ROOT/releases/$previous" ] || die "Verzeichnis der vorherigen Version fehlt: releases/$previous"
	set_link previous "${current:-$previous}"
	set_link current "$previous"
	log "zurückgerollt: $current -> $previous"
	log "Hinweis: Hat die neuere Version das Datenbankschema im Browser des Geräts angehoben, kann die ältere es nicht lesen. Hinweise zum Release prüfen (docs/deploy/linux-native.md)."
	exit 0
fi

# ---- Quelle bestimmen ------------------------------------------------------------------------------
workdir="$(mktemp -d "$READER_ROOT/.tmp.XXXXXX")"
trap 'rm -rf "$workdir"' EXIT

# curl mit Token, ohne dass es in der Prozessliste steht. Weiterleitungen nur auf HTTPS.
api_curl() {
	local args=(-fsS --proto-redir '=https' --retry 3 --retry-delay 2 --max-time 900)
	if [ -n "$token" ]; then
		curl "${args[@]}" --config <(printf 'header = "Authorization: Bearer %s"\n' "$token") "$@"
	else
		curl "${args[@]}" "$@"
	fi
}

version=""
if [ -n "$archive" ]; then
	[ -f "$archive" ] || die "Archiv nicht gefunden: $archive"
	base="$(basename "$archive")"
	[[ "$base" =~ ^pagefliqqer-web-(.+)\.tar\.gz$ ]] || die "Dateiname muss pagefliqqer-web-<Version>.tar.gz lauten"
	version="${BASH_REMATCH[1]}"
	valid_version "$version" || die "ungültige Version im Dateinamen: $version"
	[ -n "$checksums" ] || { [ -f "$(dirname "$archive")/SHA256SUMS" ] && checksums="$(dirname "$archive")/SHA256SUMS"; } || true
	archive_path="$archive"
else
	command -v jq >/dev/null || die "jq fehlt (apt install jq)"
	if [ -n "$want_version" ]; then
		release_url="$GITHUB_API_URL/repos/$repo/releases/tags/v$want_version"
	else
		release_url="$GITHUB_API_URL/repos/$repo/releases/latest"
	fi
	release_json="$workdir/release.json"
	api_curl -H 'Accept: application/vnd.github+json' -o "$release_json" "$release_url" ||
		die "Release nicht abrufbar ($release_url). Private Repositories brauchen GITHUB_TOKEN in $READER_ETC/update.env."
	tag="$(jq -r '.tag_name // empty' "$release_json")"
	[[ "$tag" =~ ^v[0-9] ]] || die "unerwarteter Tag in der Antwort von GitHub"
	version="${tag#v}"
	valid_version "$version" || die "ungültige Version im Release: $version"
fi

log "installiert: ${current:-keine}, Ziel: $version"

if [ "$mode" = "check" ]; then
	if [ "$current" = "$version" ]; then
		log "aktuell"
		exit 0
	fi
	log "Update verfügbar: $version"
	exit 10
fi

if [ "$current" = "$version" ] && [ -d "$READER_ROOT/releases/$version" ]; then
	log "Version $version ist bereits aktiv"
	exit 0
fi

# ---- Herunterladen und prüfen ----------------------------------------------------------------------
asset="pagefliqqer-web-${version}.tar.gz"

if [ ! -d "$READER_ROOT/releases/$version" ]; then
	if [ -z "$archive" ]; then
		asset_url() { jq -r --arg n "$1" '.assets[] | select(.name == $n) | .url' "$release_json"; }
		url="$(asset_url "$asset")"
		[ -n "$url" ] || die "Das Release enthält $asset nicht"
		log "lade $asset"
		api_curl -L -H 'Accept: application/octet-stream' -o "$workdir/$asset" "$url"
		sums_url="$(asset_url SHA256SUMS)"
		[ -n "$sums_url" ] || die "Das Release enthält SHA256SUMS nicht"
		api_curl -L -H 'Accept: application/octet-stream' -o "$workdir/SHA256SUMS" "$sums_url"
		archive_path="$workdir/$asset"
		checksums="$workdir/SHA256SUMS"
	fi

	# Prüfsumme: schützt vor beschädigten Downloads. Gegen Manipulation schützt erst der Herkunftsnachweis.
	if [ -n "$checksums" ]; then
		expected="$(awk -v n="$asset" '$2 == n || $2 == "*" n { print $1 }' "$checksums")"
		[ -n "$expected" ] || die "SHA256SUMS enthält keinen Eintrag für $asset"
		actual="$(sha256sum "$archive_path" | awk '{ print $1 }')"
		[ "$expected" = "$actual" ] || die "Prüfsumme stimmt nicht überein ($asset)"
		log "Prüfsumme in Ordnung"
	else
		warn "keine SHA256SUMS angegeben; Integrität nur über den Herkunftsnachweis geprüft"
	fi

	# Herkunftsnachweis: Das Archiv muss vom Workflow release.yml dieses Repositories gebaut sein.
	if [ "$skip_attestation" -eq 1 ]; then
		warn "Herkunftsnachweis wird übersprungen (--skip-attestation)"
	else
		command -v gh >/dev/null ||
			die "GitHub CLI (gh) fehlt, der Herkunftsnachweis lässt sich nicht prüfen. gh installieren oder bewusst --skip-attestation setzen."
		GH_TOKEN="${GH_TOKEN:-$token}" gh attestation verify "$archive_path" --repo "$repo" \
			--signer-workflow "$repo/.github/workflows/release.yml" >/dev/null ||
			die "Herkunftsnachweis ungültig oder nicht prüfbar. gh braucht eine Anmeldung (gh auth login) oder GH_TOKEN."
		log "Herkunftsnachweis in Ordnung"
	fi

	# Entpacken in ein leeres Verzeichnis. Das Archiv ist nicht vertrauenswürdig: absolute Pfade, "..", Symlinks
	# und Hardlinks werden vor dem Entpacken abgewiesen. (Die Listen stehen in Variablen statt in einer Pipe,
	# damit "pipefail" einen vorzeitig beendeten grep nicht als Erfolg der Prüfung wertet.)
	names="$(tar -tzf "$archive_path")"
	if grep -Eq '(^/|(^|/)\.\.(/|$))' <<<"$names"; then
		die "Archiv enthält unzulässige Pfade"
	fi
	details="$(tar -tvzf "$archive_path")"
	if grep -Eq '^[lh]' <<<"$details"; then
		die "Archiv enthält Symlinks oder Hardlinks"
	fi
	stage="$workdir/stage"
	mkdir "$stage"
	tar -xzf "$archive_path" -C "$stage" --no-same-owner --no-same-permissions
	for required in 200.html service-worker.js manifest.webmanifest _app/version.json; do
		[ -f "$stage/$required" ] || die "Archiv unvollständig: $required fehlt"
	done
	chmod -R u=rwX,go=rX "$stage"
	mv -T "$stage" "$READER_ROOT/releases/$version"
	log "entpackt nach releases/$version"
fi

# ---- Umschalten ------------------------------------------------------------------------------------
if [ -n "$current" ] && [ "$current" != "$version" ]; then
	set_link previous "$current"
fi
set_link current "$version"
log "aktiv: $version (vorher: ${current:-keine})"

# ---- Aufräumen: die neuesten $keep Versionen, current und previous bleiben immer ------------------
mapfile -t all < <(find "$READER_ROOT/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -V -r)
kept=0
for v in "${all[@]}"; do
	[ "$v" = "$(link_version current)" ] && continue
	[ "$v" = "$(link_version previous)" ] && continue
	kept=$((kept + 1))
	if [ "$kept" -gt "$keep" ]; then
		valid_version "$v" || continue
		rm -rf -- "${READER_ROOT:?}/releases/$v"
		log "entfernt: releases/$v"
	fi
done
