#!/usr/bin/env bash
# Aktualisiert die Docker-Installation auf das neueste Image und rollt bei einem Fehlstart zurück (T-803).
#
#   ./update.sh                          Reader (und alle gestarteten Dienste) aktualisieren
#   ./update.sh --profile translate      zusätzlich das Profil translate einbeziehen
#
# Ablauf: Image-Stände merken, "docker compose pull", bei neuem Image "docker compose up -d", warten bis der
# Reader laut Gesundheitsprüfung "healthy" meldet. Wird er es nicht, setzt das Skript die alten Images wieder
# in Kraft (docker tag + up -d) und beendet sich mit Fehler. Danach wird das alte Image entfernt.
#
# Standard ist die manuelle Aktualisierung; das Skript läuft nur, wenn man es aufruft oder den Timer einschaltet
# (reader-docker-update.timer, siehe docs/deploy/README.md). Es liest keine Geheimnisse und gibt keine aus.
# Private Images: einmalig "docker login ghcr.io" (Token mit read:packages) für das Konto, das das Skript ausführt.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

log() { printf 'docker-update: %s\n' "$*"; }
die() {
	printf 'docker-update: Fehler: %s\n' "$*" >&2
	exit 1
}

profiles=()
while [ $# -gt 0 ]; do
	case "$1" in
		--profile) profiles+=(--profile "${2:?--profile braucht einen Namen}"); shift 2 ;;
		-h | --help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) die "unbekannte Option: $1 (siehe --help)" ;;
	esac
done

command -v docker >/dev/null || die "docker fehlt"
docker compose version >/dev/null 2>&1 || die "das Compose-Plugin fehlt (docker compose version)"
[ -f compose.yaml ] || die "compose.yaml nicht gefunden (Skript im Ordner deploy/docker ausführen)"
[ -f .env ] || die ".env fehlt (cp .env.example .env und ausfüllen)"

compose() { docker compose "${profiles[@]}" "$@"; }

# Nur ein Lauf gleichzeitig.
exec 9>.update.lock
flock -n 9 || die "ein anderer Lauf von update.sh ist aktiv"

# Stand vor dem Update: je laufendem Container Image-Referenz und Image-ID.
declare -A old_id=() ref_of=()
while IFS= read -r cid; do
	[ -n "$cid" ] || continue
	service="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.service" }}' "$cid")"
	ref_of[$service]="$(docker inspect --format '{{ .Config.Image }}' "$cid")"
	old_id[$service]="$(docker inspect --format '{{ .Image }}' "$cid")"
done < <(compose ps -q)

[ "${#old_id[@]}" -gt 0 ] || log "es läuft noch nichts; das Update startet den Dienst mit dem neuesten Image"

log "lade neue Images"
compose pull --quiet || die "docker compose pull ist fehlgeschlagen (Netz? Anmeldung bei ghcr.io für private Images?)"

changed=0
for service in "${!old_id[@]}"; do
	new="$(docker image inspect --format '{{ .Id }}' "${ref_of[$service]}" 2>/dev/null || true)"
	if [ -n "$new" ] && [ "$new" != "${old_id[$service]}" ]; then
		changed=1
		log "neues Image für $service: ${ref_of[$service]}"
	fi
done
if [ "$changed" -eq 0 ] && [ "${#old_id[@]}" -gt 0 ]; then
	log "bereits aktuell"
	exit 0
fi

compose up -d --remove-orphans

# Auf "healthy" warten (Gesundheitsprüfung des Reader-Images, Start bis 10 s + 3 Versuche à 30 s).
reader_cid="$(compose ps -q reader)"
status="starting"
if [ -n "$reader_cid" ]; then
	for _ in $(seq 1 45); do
		status="$(docker inspect --format '{{ if .State.Health }}{{ .State.Health.Status }}{{ else }}{{ .State.Status }}{{ end }}' "$reader_cid" 2>/dev/null || echo gone)"
		case "$status" in healthy | running) break ;; unhealthy | exited | dead | gone) break ;; esac
		sleep 2
	done
fi

case "$status" in
	healthy | running)
		log "Update erfolgreich (Reader: $status)"
		# Alte Images entfernen; schlägt das fehl (noch in Benutzung), bleibt es stehen.
		for service in "${!old_id[@]}"; do
			docker image rm "${old_id[$service]}" >/dev/null 2>&1 || true
		done
		;;
	*)
		log "Reader meldet '$status'; rolle auf die vorherigen Images zurück"
		for service in "${!old_id[@]}"; do
			docker image tag "${old_id[$service]}" "${ref_of[$service]}"
		done
		compose up -d --remove-orphans
		die "Update zurückgerollt. Ursache prüfen: docker compose logs reader"
		;;
esac
