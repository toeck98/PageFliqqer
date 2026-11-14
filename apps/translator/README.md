# Übersetzungsdienst (optional, Phase P7)

Kleiner Hono-Dienst unter `/translate/`: holt das Seitenbild mit dem Auth Key des Aufrufers von Kavita, lässt
ein bildfähiges Modell (OpenAI-kompatible Schnittstelle) Text erkennen und übersetzen und liefert Blöcke mit
Position als JSON. Entscheidung D-16, Aufgaben T-701 bis T-703, T-706, T-707.

```
pnpm --filter translator start   # Konfiguration über Umgebungsvariablen, siehe docs/deploy/translator.md
pnpm --filter translator test
pnpm --filter translator check
```

## Schnittstelle

Alle Pfade außer `/translate/healthz` verlangen den Header `x-api-key` (Kavita Auth Key). Fehlt er oder
lehnt Kavita ihn ab: `401`.

| Methode | Pfad                         | Antwort                                                                                                     |
| ------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET     | `/translate/healthz`         | `ok` (ohne Anmeldung)                                                                                       |
| GET     | `/translate/v1/capabilities` | `{ enabled, provider, model, targetLanguages[], dailyLimit, remainingToday }`                               |
| POST    | `/translate/v1/page`         | `{ page:{width,height}, blocks:[{id,bbox,kind,original,translated,confidence?}], provider, model, cached }` |

Anfrage von `POST /translate/v1/page`: `{ chapterId, page, targetLang, mode: 'point'|'region'|'page', point?, region?, glossary?, sourceLang?, extractPdf?, force? }`
(Koordinaten 0..1 relativ zur ganzen Seite; Antwortkoordinaten ebenso).

- `mode=point`: liefert höchstens einen Block, den am Tippunkt (oder den nächstgelegenen); leere Liste, wenn
  das Modell nichts fand.
- `mode=region`: Blöcke, die zu mindestens der Hälfte im Bereich liegen. `mode=page`: alle Blöcke.
- `glossary`: höchstens 100 Einträge, je höchstens 80 Zeichen; geht in den Cache-Schlüssel ein.
- Ohne Anbieter-Konfiguration: `capabilities` meldet `enabled: false` (`provider`, `model`: `null`,
  `targetLanguages`: `[]`), `/page` antwortet `503` mit Code `translation_disabled`.

Fehler: `{ "error": { "code": "...", "message": "..." } }`. Die Meldung ist ein fester Text.

| Status | Code                                                                 | Bedeutung                                                 |
| ------ | -------------------------------------------------------------------- | --------------------------------------------------------- |
| 400    | `bad_request`                                                        | Anfrage ungültig (Meldung nennt nur Feldnamen)            |
| 401    | `unauthorized`                                                       | Key fehlt oder ungültig                                   |
| 404    | `page_not_found`                                                     | Seite bei Kavita nicht gefunden                           |
| 413    | `payload_too_large`                                                  | Body größer als 64 KiB                                    |
| 422    | `model_response_invalid`                                             | Modellantwort auch nach einer Wiederholung unbrauchbar    |
| 422    | `image_too_large`, `image_unreadable`                                | Seitenbild über 20 MB bzw. kein lesbares Bild             |
| 429    | `daily_limit_reached`                                                | Tageslimit des Keys erreicht (Cache-Treffer zählen nicht) |
| 503    | `translation_disabled`, `provider_unavailable`, `kavita_unavailable` | Funktion aus bzw. Anbieter oder Kavita nicht erreichbar   |

## Aufbau

| Datei                            | Aufgabe                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `src/main.ts`                    | Start, Verdrahtung                                                             |
| `src/server.ts`                  | HTTP-Schicht (`createApp(deps)`)                                               |
| `src/service.ts`                 | Ablauf einer Anfrage: Cache, Limit, Ausschnitt, Anbieter, Wiederholung, Blöcke |
| `src/config.ts`                  | Umgebungsvariablen, Prüfung beim Start                                         |
| `src/kavita.ts`                  | Schlüsselprüfung (A-02) und Seitenbild (A-17) mit Größenlimit                  |
| `src/providers/`                 | `TranslationProvider`, OpenAI-kompatibler Adapter, Fake-Anbieter               |
| `src/crop.ts`, `src/geometry.ts` | Zuschnitt mit sharp, Koordinatenmathematik (rein)                              |
| `src/schema.ts`, `src/blocks.ts` | valibot-Schemas, Blöcke normieren und auswählen                                |
| `src/cache.ts`, `src/limits.ts`  | Plattencache, Tageslimit, Zwischenspeicher der Schlüsselprüfung                |
| `src/log.ts`                     | JSON-Logs mit Schwärzung                                                       |
| `prompts/`                       | Prompts, Ausgabeschema, Prompt-Version                                         |

## Datenschutz und Schlüssel

- Der Auth Key wird nie geloggt und steht in keiner Fehlermeldung. Das Tageslimit kennt nur seinen SHA-256.
  Beim Abruf des Seitenbilds geht er an Kavita (Header und, wie von Kavita 0.9.1.4 verlangt, Query `apiKey`).
- `TRANSLATOR_API_KEY` steht nur im Header `Authorization` der Anfrage an den Anbieter.
- Ohne `TRANSLATOR_BASE_URL` und `TRANSLATOR_MODEL` baut der Dienst keinen Anbieter-Client: keine Verbindung
  zu Dritten (NFR-09).

## Abhängigkeiten

Laut `plan.yaml` (`stack.dependencies`): `hono`, `sharp`, `valibot`. Zusätzlich `@hono/node-server`
(2.1.8, exakt festgeschrieben): der Node-Adapter, mit dem Hono unter Node.js auf einem Port lauscht. Hono
selbst enthält keinen Server für Node.js.
