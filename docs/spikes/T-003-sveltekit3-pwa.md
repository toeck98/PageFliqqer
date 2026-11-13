# Spike T-003: SvelteKit 3 als offline startende SPA

Status: **Gerüst gebaut, Gerätetest steht aus.** Die Abnahme (Kaltstart im Flugmodus auf dem iPad) ist nicht erfolgt.

## Verwendete Versionen (exakt per Lockfile)

| Paket                        | Version       |
| ---------------------------- | ------------- |
| Node (CI und lokal)          | 24.22.3       |
| pnpm                         | 10.34.9       |
| svelte                       | 5.57.3        |
| @sveltejs/kit                | 3.2.0         |
| @sveltejs/adapter-static     | 4.0.1         |
| @sveltejs/vite-plugin-svelte | 7.3.1         |
| vite                         | 8.3.8         |
| typescript                   | 6.0.3         |
| svelte-check / vitest        | 4.7.8 / 5.1.0 |

## Konfiguration

- `apps/web/vite.config.ts`: `sveltekit({ adapter: adapter({ fallback: '200.html', strict: true }) })`, keine `svelte.config.js` (Kit 3).
- `apps/web/src/routes/+layout.ts`: `ssr = false`, `prerender = false` (reiner Client-Modus).
- `apps/web/src/service-worker/index.ts`: legt `immutable`, `assets`, `prerendered` aus `$app/manifest` und `/200.html` im Cache `shell-<version>` ab; Navigationen werden aus dem Cache mit der Fallback-Seite beantwortet; `/api/`, `/translate/`, `/opds/` und alle fremden Origins werden nie angefasst; kein `skipWaiting()` beim Installieren, Aktivierung nur nach Nachricht `SKIP_WAITING` (Bestätigung durch den Nutzer).
- `apps/web/src/lib/pwa/update.svelte.ts`: erkennt eine wartende Version, zeigt „Neue Version verfügbar“, lädt nach Bestätigung neu.
- Routen: `/` (Status), `/items/[id]` (dynamisch), `/spike/platform` (T-006), `/spike/opfs` (T-007).
- Dokumentation: Kit-3-Dokumentation von `https://svelte.dev/docs/kit/llms.txt` am 2026-11-13 gelesen (Svelte-MCP wurde nicht verwendet, `.mcp.json` fehlt, siehe T-004).

## Was lokal geprüft wurde (Entwicklerrechner, kein iPad)

| Prüfung                                         | Ergebnis                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm install` mit den exakten Versionen        | erfolgreich                                                         |
| `svelte-check` (App) und `tsc` (Service Worker) | 0 Fehler                                                            |
| `vitest`                                        | 7 Tests bestanden                                                   |
| `vite build` mit adapter-static                 | erfolgreich; erzeugt `200.html`, `service-worker.js`, Worker-Bundle |
| Service Worker im Browser ausgeführt            | **nicht geprüft** (kein Browser/Gerät in der Entwicklungsumgebung)  |

## Prüfpunkte auf dem iPad (auszufüllen)

Voraussetzung: Testumgebung aus T-009 (`deploy/docker/README.md`), App über HTTPS erreichbar.

| #   | Prüfpunkt                                                                                                         | Ergebnis      |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Seite im Safari öffnen; auf `/` steht „Service Worker steuert die Seite: ja“ (ggf. nach 2. Laden)                 | nicht geprüft |
| 2   | „Zum Home-Bildschirm“, Start vom Symbol: Vollbild, „Standalone: ja“                                               | nicht geprüft |
| 3   | Flugmodus an, App aus dem App-Umschalter entfernen, **kalt** vom Symbol starten: App erscheint                    | nicht geprüft |
| 4   | Offline: `/items/1` und `/items/42` aus der Navigation und per direktem Aufruf (Safari-Tab nach Neustart)         | nicht geprüft |
| 5   | Neuen Build bereitstellen (`pnpm build`, neue Version), online App öffnen: Hinweis „Neue Version verfügbar“       | nicht geprüft |
| 6   | „Jetzt aktualisieren“: App lädt neu, neue Build-Version angezeigt, alter Cache gelöscht (Anzeige „Aktiver Cache“) | nicht geprüft |
| 7   | Versionen und Konfiguration im Protokoll vermerkt (siehe oben)                                                    | erledigt      |

## Rückfallpfad

Scheitert Punkt 3 oder 4 mit Kit 3, denselben Test mit SvelteKit 2.70 und `@vite-pwa/sveltekit` wiederholen (D-03).
Bisher gibt es keinen Hinweis auf ein Scheitern, aber auch keine Messung.

## Bewertung

Offen bis zum Gerätetest.
