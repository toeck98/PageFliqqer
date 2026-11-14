# mock-opds

Mock-OPDS-Server für Entwicklung und CI (T-903). Liefert die Feeds aus `fixtures/kavita/` so aus, wie Kavitas
OPDS-Server es nach dem Quelltext tut (Pfade `/api/opds/<Schlüssel>/…`), und erzeugt für Page Streaming
**synthetische** Seitenbilder (PNG aus Farbe und Seitenzahl). Es steckt kein urheberrechtlich geschütztes Material
darin.

```sh
pnpm --filter mock-opds start      # http://127.0.0.1:5002
pnpm --filter mock-opds test
```

Erfordert Node ≥ 22.18 (Type-Stripping, ohne Build). Auth Key (im Pfad): `mock-auth-key-0000000000000000`,
änderbar über `MOCK_API_KEY`; ein Testwert ohne Bedeutung.

## Nachgebildetes Verhalten

Nach dem Quelltext von Kavitas OPDS-Server (siehe `fixtures/README.md` und `docs/spikes/T-901-opds.md`), **nicht
an einem echten Server gemessen**:

- Der Schlüssel steht im Pfad; falsch oder fehlend ergibt 401. Die Feeds tragen ihn in allen Links (Pfad und, bei
  Covern, `apiKey` im Query). Das ist Absicht: Der Client muss ihn entfernen.
- `GET …/image?libraryId&seriesId&volumeId&chapterId&pageNumber[&maxWidth][&saveProgress]` liefert die Seite
  (nullbasiert). `maxWidth` skaliert die synthetische Seite (nie größer als das Original). Kapitel 101 hat eine
  breite Seite (Index 14, doppelte Breite), alle anderen sind 600 × 900.
- Die Bildroute speichert einen Lesestand, außer bei einem User-Agent, der mit `Panels` beginnt, ohne
  `saveProgress=true`. Die Schreibzugriffe stehen unter `GET /__mock/state` (`progressWrites`).
- Pfade ohne Beachtung der Groß-/Kleinschreibung.

Feeds: Startkatalog, Bibliotheken, Bibliothek 1 (zwei Seiten, `rel=next`), Serie 1 (zwei Kapitel mit
Page Streaming, Kapitel 101 mit `pse:lastRead`), Serie 5 (EPUB, nur Datei), Suche (`/search`,
`/series?query=`).

**Nicht nachgebildet:** Seiten außerhalb dieser Fixtures, echte Suchfilterung (jede Suche liefert denselben Feed),
JPEG-Ausgabe (der Mock liefert nur PNG), Lesestand-Zustand als Quelle für `pse:lastRead`.

## Testwerkzeuge

| Mittel                                        | Wirkung                                    |
| --------------------------------------------- | ------------------------------------------ |
| Header `x-mock-status: 503`                   | Anfrage scheitert sofort mit diesem Status |
| Header `x-mock-delay: 500`, `MOCK_LATENCY_MS` | Antwort verzögern                          |
| `POST /__mock/reset`, `GET /__mock/state`     | Zustand zurücksetzen bzw. einsehen         |
