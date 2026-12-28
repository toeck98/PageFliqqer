# mock-kavita

Mock-Kavita-Server für Entwicklung und CI (T-010). Beantwortet alle 53 Endpunkte aus
`plan/plan.yaml` (`architecture.api_contract`) mit **synthetischen** Daten; es steckt kein
urheberrechtlich geschütztes Material darin (Seitenbilder werden aus Farbe und Seitenzahl erzeugt).
Die Routen für `Rating` und `Annotation` bleiben für T-613/T-614 im Mock, stehen aber nicht im Vertrag.

```sh
pnpm --filter mock-kavita start      # http://127.0.0.1:5001
pnpm --filter mock-kavita test
```

Erfordert Node ≥ 22.18 (die TypeScript-Dateien laufen per eingebautem Type-Stripping, ohne Build).

## Testdaten

| Bibliothek              | Inhalt                                                                      |
| ----------------------- | --------------------------------------------------------------------------- |
| 1 Mock Comics           | Serie 1 (Kapitel 101, **30 Seiten, Seite 14 breit**), Serie 2 (Kapitel 102) |
| 2 Mock Manga und Bücher | Serie 3 PDF (301), Serie 4 Manga (201), Serie 5 EPUB (401)                  |

Leseliste 1 enthält die Kapitel 101 und 102 (zwei Serien). Auth Key (Header `x-api-key`):
`mock-auth-key-0000000000000000`, änderbar über `MOCK_API_KEY`. Das ist ein Testwert ohne Bedeutung.

## Nachgebildetes Verhalten

Aus dem Kavita-Quelltext belegt (siehe `docs/spikes/T-008-kavita-api.md`):

- Schlüsselreihenfolge Query `apiKey` → Header `x-api-key`; ein leerer `apiKey`-Parameter bedeutet „nicht angemeldet“.
- `progress`: `pageNum` auf `0..Seitenzahl` begrenzt, kein Eintrag bei `0` ohne Vorgänger, gleicher Wert ändert den
  Zeitstempel nicht, `lastModifiedUtc` setzt der Server, `pageNum == Seitenzahl` gilt als gelesen.
- Buch-HTML mit protokollrelativen Ressourcen-URLs `//host/api/book/<id>/book-resources?apiKey=<Image-only-Schlüssel>&file=…`.
- Header `Pagination` bei seitenweisen Listen. Pfade werden ohne Beachtung der Schreibweise verglichen (`MOCK_STRICT_CASE=1` schaltet strikt).

**Nicht belegt** (Annahmen, bis T-008 am Server gemessen ist): Antwort von `get-progress` ohne Eintrag, Inhalt von
`Health`, Verhalten ohne `PageNumber`, Bildformat (der Mock liefert nur PNG).

## Fehler und Verzögerungen einstreuen

| Mittel                                                  | Wirkung                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------ |
| Header `x-mock-status: 503`                             | Anfrage scheitert sofort mit diesem Status                               |
| Header `x-mock-delay: 500`                              | Antwort um 500 ms verzögern                                              |
| `MOCK_LATENCY_MS`, `MOCK_FAIL_RATE`, `MOCK_FAIL_STATUS` | dauerhaft für alle Anfragen                                              |
| `POST /__mock/config` mit JSON                          | `latencyMs`, `failRate`, `failStatus`, `requireApiKeyQuery` zur Laufzeit |
| `MOCK_REQUIRE_APIKEY_QUERY=1`                           | `image` und `thumbnail` verlangen `apiKey` (Verdachtsfall aus T-008)     |
| `POST /__mock/reset`, `GET /__mock/state`               | Zustand zurücksetzen bzw. einsehen                                       |

## Prüfskript für den echten Server

`tools/probe.mjs` prüft die offenen Punkte aus T-008 gegen einen echten Kavita-Server, siehe
`docs/spikes/T-008-kavita-api.md`.

## Fixtures

`fixtures/` ist für **echte, bereinigte Beispielantworten** aus dem T-008-Lauf reserviert und derzeit leer. Die
synthetischen Daten des Mocks stehen in `src/data.ts`.
