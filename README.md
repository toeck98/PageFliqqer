# PageFliqqer

Selbst gehostete Progressive Web App, die Comics, Manga, PDFs und EPUBs aus einem bestehenden
[Kavita](https://www.kavitareader.com/)-Server auf dem iPad offline lesbar macht, den Lesefortschritt
zurück an Kavita meldet und im Online-Modus Sprechblasen übersetzen kann. Kein App Store, kein
Apple-Entwicklerkonto, kein Mac.

> Status: Phase P0 (Grundlagen und Verifikation). Die Planung steht in [`plan/plan.yaml`](plan/plan.yaml),
> die lesbare Fassung in [`plan/PLAN.md`](plan/PLAN.md).

## Aufbau

| Pfad        | Inhalt                                                  |
| ----------- | ------------------------------------------------------- |
| `apps/web/` | SvelteKit-App (PWA)                                     |
| `packages/` | Kavita-API-Paket, Mock-Server (`mock-kavita`)           |
| `deploy/`   | Caddy- und Compose-Dateien                              |
| `docs/`     | Spike-Protokolle, ADRs, Gerätetests                     |
| `plan/`     | Plan (Quelle der Wahrheit für Aufgaben, Entscheidungen) |
| `AGENTS.md` | Verbindliche Regeln für KI-Agenten                      |

## Betrieb und Benutzung

- Server einrichten (Docker oder nativ unter Linux/Windows, Updates, Konfiguration): [`docs/deploy/README.md`](docs/deploy/README.md)
- iPad-Kurzanleitung: [`docs/user-guide.md`](docs/user-guide.md), Fehlerbehebung: [`docs/troubleshooting.md`](docs/troubleshooting.md)
- Sicherheitsprüfung: [`docs/security-review.md`](docs/security-review.md)

## Entwickeln

Voraussetzungen: Node.js ≥ 22.17 (empfohlen: siehe `.nvmrc`), pnpm 10 (`corepack enable`).

```sh
pnpm install
pnpm dev          # Web-App im Entwicklungsmodus
pnpm lint         # Prettier + ESLint
pnpm check        # svelte-check
pnpm test         # Unit-Tests
pnpm build        # statischer Build der Web-App
```

Mock-Kavita für Entwicklung und Tests: `pnpm --filter mock-kavita start`.

## Plan pflegen

`plan/PLAN.md` wird aus `plan/plan.yaml` erzeugt und nie von Hand bearbeitet:

```sh
pnpm plan:validate
pnpm plan:render
```

## Lizenz

[MIT](LICENSE)
