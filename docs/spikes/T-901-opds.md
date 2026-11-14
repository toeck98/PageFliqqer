# T-901: Kavitas OPDS-Server untersuchen

Phase P9, Entscheidung D-21, Anforderungen FR-902 und FR-904. Stand: 2026-11-14.

## Was dieser Spike belegt und was nicht

**Nichts hier ist an einem laufenden Kavita-Server gemessen.** Die Aufgabe verlangt, Kavitas OPDS-Server „am eigenen
System“ zu untersuchen. Dafür stand in der Entwicklungsumgebung kein Kavita-Server zur Verfügung. Die Befunde stammen
aus zwei Quellen:

- **Quelltext von Kavitas OPDS-Server** (`OpdsService.cs`, `OPDSController.cs`, `Feed*`-Klassen, Zweig `develop`,
  abgerufen 2026-11-14) und die OpenAPI-Spezifikation 0.9.1.22. Das Fixtures-Verzeichnis hält fest, wie die Beispiel-
  Feeds daraus entstanden sind (`packages/mock-opds/fixtures/README.md`). In der Sitzung, in der dieses Dokument
  entstand, wurde der Quelltext **nicht erneut** abgerufen; die Angaben unten folgen den Fixtures, dem Parser und
  `docs/deploy/opds.md`, die auf dem damaligen Abruf beruhen.
- **OPDS 1.2 und OPDS-PSE 1.2** für alles, was Kavita nicht erzeugt (`generic/spec-example.xml`).

Die Beispiel-Feeds sind **von Hand nachgebaut, keine Aufzeichnungen**: Elementreihenfolge, Namensräume, Beziehungen,
Vorlagen und Form der Kennungen folgen dem Quelltext, Titel und Kennungen sind erfunden. Wo ein Wert vom Server
abhängt, steht in der Spalte „Gemessen“ ausdrücklich **nein**. Jeder dieser Punkte ist in
`docs/device-tests/P9-opds.md` als offene Messung eingetragen.

## Ergebnisse je Punkt

Die Liste folgt `architecture.opds_contract.to_confirm_in_spike`.

| #   | Punkt                                                               | Befund (Quelle)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Beispiel                                                                                                 | Gemessen                                                           |
| --- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Zählweise von `pse:lastRead`                                        | Quelltext: Kavita schreibt die **Zahl der gelesenen Seiten** (`pagesRead`), nicht „Seite ab 1“. Bei einem Stand auf der nullbasierten Seite 14 steht `lastRead="14"`; das ist zugleich der nullbasierte Index der ersten noch nicht gelesenen Seite. Die Spezifikation zählt ab 1; für andere Server gilt deshalb „Seite = lastRead − 1“ (`lastReadToPage` in `pse.ts`), bis je Server gemessen ist.                                                                                                                                   | `series-1.xml`: `d5p1:count="30" d5p1:lastRead="14" d5p1:lastReadDate="2026-11-13T21:15:00"`             | nein                                                               |
| 2   | `{maxWidth}` und Bildformate                                        | Quelltext: Kavitas Page-Streaming-Vorlage nennt **nur `{pageNumber}`**, kein `{maxWidth}`. Die App sendet `maxWidth` deshalb nur, wenn die Vorlage es nennt (`supportsMaxWidth`); bei Kavita lädt sie Seiten in voller Größe. Bildformat der Bildroute: Kavita liefert das Format der Seite im Archiv (nach T-008 für die native Route JPEG und PNG; für die OPDS-Route nicht bestätigt). Der Mock liefert PNG und wertet `maxWidth` aus (Test `pse.test.ts`).                                                                         | `series-1.xml`: `…&chapterId=101&pageNumber={pageNumber}`                                                | nein                                                               |
| 3   | Authentifizierung und Verhalten bei 401                             | Kavita: Schlüssel im **Pfad** (`/api/opds/<Schlüssel>/…`), kein Header. Die App sendet ihn nur im Header `x-api-key`; Caddy setzt ihn ein (`opds-routes.sh`). Ohne gültigen Header antwortet der **Proxy** mit 401 (geprüft gegen das Skript-Verhalten im E2E-Proxy, siehe unten). Wie Kavita auf einen falschen Schlüssel antwortet, ist nicht gemessen; die App wertet jedes 401 und 403 als `UnauthorizedError` und führt zur Einrichtung. Basic: nur für spätere Server.                                                           | `GET /opds/kavita/` ohne Header: 401; mit `x-api-key: a/../b`: 401                                       | teilweise: nur der Proxy-Teil gegen den Nachbau, nicht gegen Caddy |
| 4   | Links relativ, absolut oder auf andere Hosts                        | Kavita: nur **absolute Pfade** auf demselben Host (`/api/opds/<Schlüssel>/…`, Cover `/api/image/…?…&apiKey=…`), kein fremder Host. Der Client löst jeden Link relativ zur Feed-Adresse auf (`resolveLink`) und schreibt ihn auf `/opds/<name>/…` um. Alles, was danach nicht unter der Route der Quelle liegt, wird **nicht geladen**, sondern als nicht erreichbar markiert (`foreign-host`, `scheme`, `outside-source`, `invalid`). Für Server mit relativen und fremden Links ist der Fall in `generic/spec-example.xml` abgedeckt. | `root.xml`: `href="/api/opds/<Schlüssel>/libraries"` wird zu `/opds/kavita/libraries`                    | nein                                                               |
| 5   | Kavita: Form der Links, Entfernen des Schlüssel-Segments            | Das Schlüssel-Segment steht direkt hinter `/api/opds/`. `stripKavitaOpdsPath` entfernt genau dieses Segment, `cleanQuery` jeden Parameter `apiKey`; Cover werden auf die native Route `/api/Image/<art>` umgeschrieben (Header `x-api-key` genügt dort, T-008). Ein Test geht alle Fixtures durch und prüft, dass weder die umgeschriebenen Links noch das zwischengespeicherte Katalogmodell den Schlüssel oder `apiKey` enthalten.                                                                                                   | `…/series-cover?seriesId=1&apiKey=<Schlüssel>` wird zu `/api/Image/series-cover?seriesId=1`              | nein (Form nach Quelltext)                                         |
| 6   | Kennungen im Page-Streaming-Link                                    | Der Link trägt `libraryId`, `seriesId`, `volumeId` und `chapterId` im Query. Daraus bildet die App den Schlüssel `opds-kavita:<chapterId>` und überträgt den Lesestand unter `kavita:<chapterId>` an die native Schnittstelle (`kavitaStreamIds`, `opds-progress.ts`).                                                                                                                                                                                                                                                                 | `series-1.xml`: `image?libraryId=1&seriesId=1&volumeId=11&chapterId=101&pageNumber={pageNumber}`         | nein                                                               |
| 7   | Schreibt die Bildroute ohne `saveProgress` keinen Lesestand?        | **Nein, nach dem Quelltext schreibt sie ihn.** Bedingung in `OPDSController.GetPageStreamedImage`: `!userAgent.StartsWith("Panels") \|\| !saveProgress` (Speichern). `saveProgress=false` unterdrückt das Speichern also nicht; nur ein User-Agent, der mit `Panels` beginnt, bei weggelassenem `saveProgress`. Folge: Caddy entfernt `saveProgress` und setzt für die Bildroute den User-Agent `Panels (PageFliqqer)`. Das widerspricht der Annahme der Aufgabenbeschreibung und ist der wichtigste Befund dieses Spikes.             | `deploy/docker/opds-routes.sh`: `uri query -saveProgress`, `header_up User-Agent "Panels (PageFliqqer)"` | nein                                                               |
| 8   | `pse:lastRead` im Feed, Aufbau von „Continue From“                  | Der Page-Streaming-Link trägt `lastRead` und `lastReadDate`, sobald ein Stand besteht. Ein Kapitel mit Stand erscheint **zweimal**: zuerst als Eintrag `Continue from <Titel>`, dann als gewöhnlicher Eintrag; beide haben denselben Page-Streaming-Link. Der Client führt Einträge mit gleicher Vorlage zusammen und behält den gewöhnlichen (`dedupeEntries`). Der Präfix „Continue from“ ist englisch und wird nicht ausgewertet.                                                                                                   | `series-1.xml`: zwei Einträge mit `<id>101</id>`                                                         | nein                                                               |
| 9   | Caddy: Header-Wert in den Pfad, ohne Schlüssel im Zugriffsprotokoll | `opds-routes.sh` erzeugt `header_regexp` (`^[A-Za-z0-9_-]{1,128}$`, sonst 401), `rewrite * /api/opds/{http.request.header.x-api-key}{path}` und `log_skip`. Caddy schreibt standardmäßig kein Zugriffsprotokoll. Ob das **Fehlerprotokoll** bei einem Verbindungsfehler die umgeschriebene Adresse enthält, ist offen. Die erzeugte Konfiguration wurde **nicht mit `caddy validate` geprüft** (kein Caddy verfügbar).                                                                                                                 | `docs/deploy/opds.md`, Abschnitt „Sicherheitsmodell“                                                     | nein                                                               |

### Was in dieser Sitzung gegen den Nachbau geprüft wurde

Der E2E-Proxy (`apps/web/e2e/support/proxy.ts`) bildet die Regeln aus `opds-routes.sh` nach. Gegen den Mock-OPDS
(`packages/mock-opds`, der Kavitas Verhalten nach Quelltext nachbildet) ergab ein Lauf: Quellenliste liefert die
freigegebene Quelle; `/opds/kavita/` ohne Header, mit `a/../b` und mit falschem Schlüssel: 401; mit Schlüssel: Atom-Feed;
unbekannter Name und andere Schreibweise: 404; ein Seitenabruf mit `saveProgress=true` schreibt im Mock **keinen**
Lesestand (Proxy entfernt den Parameter und setzt den User-Agent). Das beweist die Regeln des Nachbaus, **nicht**
Caddy und **nicht** Kavita.

## Weitere Befunde

- **Kein Seitenmaß, keine Breitseiten-Kennung.** Der Feed nennt nur `pse:count`. Die App misst Maße beim Laden
  (Reader) und beim Herunterladen (`handlers/pse.ts`); breit heißt Breite durch Höhe größer 1,1 (`isWideSize`).
- **Keine Suchfilterung im Mock.** Kavitas Suchbeschreibung nennt `…/series?query={searchTerms}`
  (`search-description.xml`); die Ergebnisse sind Serien, nicht Kapitel.
- **Einträge ohne Page Streaming** (EPUB) bieten nur `acquisition/open-access` auf eine Datei (`series-5-epub.xml`);
  sie sind in der App gekennzeichnet und nicht lesbar (FR-908 ist eine Ausbaustufe).
- **Paginierung:** Kavita setzt in `rel=next` ein wörtliches `&amp;`, das nach dem XML-Lesen als `&amp;` stehen bleibt;
  der Parser entfernt den Rest (`decodeHref`).

## Entscheidung zu D-21

**D-21 bleibt bestehen, der Rückfall (T-909/T-910 als Pflichtumfang) wird nicht ausgelöst.** Begründung: Nach dem
Quelltext bietet Kavita Page Streaming mit Seitenzahl und Lesestand, und die Kennungen im Link genügen, um den Stand
über die native Schnittstelle zurückzumelden. Zwei Annahmen des Plans waren zu korrigieren und sind umgesetzt:

1. `saveProgress=false` schützt nicht vor dem Schreiben des Lesestands; der Proxy muss den User-Agent setzen (Punkt 7).
2. Kavitas Vorlage nennt kein `{maxWidth}`; Seiten kommen in voller Größe (Punkt 2).

**Vorbehalt:** Die Entscheidung stützt sich auf Quelltext und Spezifikation, nicht auf Messungen. Deshalb behält D-21
den Status `provisional`. Gelten die Punkte 1, 2, 7 und 9 am echten Server nicht, ist der Rückfall zu prüfen. Das
Messprotokoll steht in `docs/device-tests/P9-opds.md`.
