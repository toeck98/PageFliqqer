# Spike T-701: Übersetzungsqualität und Anbieterwahl

Status: **Messung steht aus.** Dieser Bericht enthält die Methode, die Tabellenvorlagen, den Prompt- und
Schema-Entwurf und eine **vorläufige** Annahme zur Anzeigeart. Es gibt **keine Messwerte**: Die 20 Testseiten, ein
lokales bildfähiges Modell und ein Cloud-Modell standen bei der Erstellung nicht zur Verfügung. Jede Messzelle
unten steht auf „nicht gemessen“ und bleibt es, bis jemand mit Modellzugang sie ausfüllt. Die Aufgabe ist damit
**nicht abgenommen**; D-16 ist **nicht bestätigt**.

Bezug: `T-701`, `FR-801`, `FR-807`, `NFR-09`, Entscheidung `D-16`, Frage zur Zielsprache (beantwortet am
2026-11-13: Zielsprache Deutsch; Anbieter wird anhand von Qualität und Kosten gewählt).

## Was schon steht (und was nicht)

| Ergebnis                                                                                             | Stand                                                 |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Prompts je Betriebsart, Ausgabeschema, Prompt-Version `v1` (`apps/translator/prompts/`)              | Entwurf, **nicht gegen Messwerte abgestimmt**         |
| Dienst mit Anbieter-Schnittstelle, OpenAI-kompatiblem Adapter, Zuschnitt, Cache (`apps/translator/`) | gebaut, getestet gegen Fake-Anbieter und Fake-`fetch` |
| Qualität, Positionsgenauigkeit, Dauer und Kosten **eines echten Modells**                            | **nicht gemessen**                                    |
| Ausschnittgröße um den Tippunkt (Standard 35 % der kürzeren Seite)                                   | **ungemessene Annahme**                               |
| Längste Kante des Modellbilds (1568 px)                                                              | **ungemessene Annahme**                               |
| Auslegung von Koordinaten auf dem Raster 0..1000 als Promille (`normalizeBBox`)                      | **ungemessene Annahme**                               |
| Empfehlung für Anbieter und Modell                                                                   | **offen**                                             |

Ausdrücklich nicht bekannt und deshalb hier nicht behauptet: welches Modell Text in Comic-Schrift zuverlässig liest,
wie genau Modelle Rechtecke angeben, wie lange eine Anfrage dauert und was sie kostet.

## Methode

### Testmaterial

20 **eigene** Testseiten (nur Material, das der Prüfer besitzt; keine Seiten in das Repository einchecken, keine
Namen oder Titel in Berichte schreiben, die Rückschlüsse auf urheberrechtlich geschützte Werke geben):

| Seitentyp                   | Anzahl | Zweck                                                     |
| --------------------------- | ------ | --------------------------------------------------------- |
| Manga, japanisch (vertikal) | 6      | Leserichtung rechts nach links, vertikaler Text, Furigana |
| Comic, englisch             | 6      | Standard-Sprechblasen, Erzählkästen                       |
| Lettering in Großbuchstaben | 4      | Comic-Schriften, enge Zeilen, Betonungen                  |
| Lautmalerei (Onomatopoesie) | 4      | Text außerhalb von Blasen, stilisierte Schrift            |

Je Seite wird von Hand eine Referenz erstellt: Anzahl der Textblöcke, Originaltext, Rechteck je Block.

### Anbieter

Mindestens zwei Anbieter über dieselbe OpenAI-kompatible Chat-Completions-Schnittstelle (`TRANSLATOR_BASE_URL`,
`TRANSLATOR_MODEL`), derselbe Prompt (`v1`) und dieselben Einstellungen (Temperatur 0):

1. ein **lokales** bildfähiges Modell (z. B. über Ollama oder LM Studio),
2. ein **Cloud**-Modell.

Anbieter, Modell, Version und Messdatum werden im Bericht festgehalten.

### Wege

| Weg                           | Beschreibung                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Seite**                     | `mode=page`: ganze Seite an das Modell, alle Blöcke zurück                                                                        |
| **Blase (klein/mittel/groß)** | `mode=point`: Ausschnitt um den Tippunkt in drei Größen (Vorschlag: 25 %, 35 %, 50 % der kürzeren Seite; `TRANSLATOR_POINT_CROP`) |
| **Bereich**                   | `mode=region`: von Hand markiertes Rechteck um mehrere Texte                                                                      |

Für jeden Weg und Seitentyp werden die Seiten mehrfach geprüft, damit Schwankungen sichtbar werden
(mindestens 3 Läufe je Seite und Anbieter).

### Messgrößen

| Größe                         | Wie gemessen                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vollständigkeit               | erkannte Blöcke gegen Referenz: Recall (Anteil gefundener Blöcke) und Fehlfunde je Seite                                                                |
| Texterkennung                 | Zeichenfehlerrate des Originals gegen Referenz                                                                                                          |
| Übersetzungsqualität          | Bewertung 1 bis 5 durch einen Leser mit Kenntnis der Quellsprache (Verständlichkeit, Ton, Namen); Stichprobe zusätzlich zweitbewertet                   |
| Positionsgenauigkeit          | Überlappung (IoU) von Modellrechteck und Referenz; Anteil mit IoU ≥ 0,5; Anteil, bei dem der Mittelpunkt des Modellrechtecks in der Referenzblase liegt |
| Trefferquote Tipp             | Anteil der Tipps, bei denen `pickPointBlock` die richtige Blase liefert (Tippunkte in der Mitte, am Rand und nahe einer Nachbarblase)                   |
| Dauer                         | Wanduhrzeit der Anfrage an das Modell und gesamt (Kavita-Abruf, Zuschnitt, Modell); Median und 90. Perzentil                                            |
| Kosten                        | Cloud: Token bzw. Preis je Anfrage laut Abrechnung des Anbieters, hochgerechnet je Seite und je Tipp. Lokal: nur Dauer, keine Kosten ermittelbar        |
| Ungültige Antworten           | Anteil der Antworten, die `parseModelOutput` ablehnt oder die erst im zweiten Versuch gültig sind                                                       |
| Schemaverstoß bei Koordinaten | Anteil mit Werten außerhalb 0..1 und Anteil, bei dem das Modell ein 0..1000-Raster verwendet                                                            |

## Messtabellen (Vorlagen)

Alle Zellen: **nicht gemessen**.

### Vollständigkeit und Texterkennung je Anbieter und Seitentyp (Weg „Seite“)

| Anbieter / Modell     | Seitentyp                | Recall Blöcke  | Fehlfunde je Seite | Zeichenfehlerrate |
| --------------------- | ------------------------ | -------------- | ------------------ | ----------------- |
| lokal: nicht gemessen | Manga japanisch          | nicht gemessen | nicht gemessen     | nicht gemessen    |
| lokal: nicht gemessen | Comic englisch           | nicht gemessen | nicht gemessen     | nicht gemessen    |
| lokal: nicht gemessen | Lettering Großbuchstaben | nicht gemessen | nicht gemessen     | nicht gemessen    |
| lokal: nicht gemessen | Lautmalerei              | nicht gemessen | nicht gemessen     | nicht gemessen    |
| Cloud: nicht gemessen | Manga japanisch          | nicht gemessen | nicht gemessen     | nicht gemessen    |
| Cloud: nicht gemessen | Comic englisch           | nicht gemessen | nicht gemessen     | nicht gemessen    |
| Cloud: nicht gemessen | Lettering Großbuchstaben | nicht gemessen | nicht gemessen     | nicht gemessen    |
| Cloud: nicht gemessen | Lautmalerei              | nicht gemessen | nicht gemessen     | nicht gemessen    |

### Übersetzungsqualität und Positionen je Anbieter und Seitentyp

| Anbieter / Modell     | Seitentyp                | Übersetzung (1–5) | IoU Median     | Anteil IoU ≥ 0,5 | Mittelpunkt in Blase |
| --------------------- | ------------------------ | ----------------- | -------------- | ---------------- | -------------------- |
| lokal: nicht gemessen | Manga japanisch          | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| lokal: nicht gemessen | Comic englisch           | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| lokal: nicht gemessen | Lettering Großbuchstaben | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| lokal: nicht gemessen | Lautmalerei              | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| Cloud: nicht gemessen | Manga japanisch          | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| Cloud: nicht gemessen | Comic englisch           | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| Cloud: nicht gemessen | Lettering Großbuchstaben | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |
| Cloud: nicht gemessen | Lautmalerei              | nicht gemessen    | nicht gemessen | nicht gemessen   | nicht gemessen       |

### Dauer und Kosten je Weg

| Anbieter / Modell     | Weg                 | Dauer Median   | Dauer P90      | Kosten je Anfrage | Ungültige Antworten |
| --------------------- | ------------------- | -------------- | -------------- | ----------------- | ------------------- |
| lokal: nicht gemessen | Seite               | nicht gemessen | nicht gemessen | nicht ermittelbar | nicht gemessen      |
| lokal: nicht gemessen | Blase klein (25 %)  | nicht gemessen | nicht gemessen | nicht ermittelbar | nicht gemessen      |
| lokal: nicht gemessen | Blase mittel (35 %) | nicht gemessen | nicht gemessen | nicht ermittelbar | nicht gemessen      |
| lokal: nicht gemessen | Blase groß (50 %)   | nicht gemessen | nicht gemessen | nicht ermittelbar | nicht gemessen      |
| lokal: nicht gemessen | Bereich             | nicht gemessen | nicht gemessen | nicht ermittelbar | nicht gemessen      |
| Cloud: nicht gemessen | Seite               | nicht gemessen | nicht gemessen | nicht gemessen    | nicht gemessen      |
| Cloud: nicht gemessen | Blase klein (25 %)  | nicht gemessen | nicht gemessen | nicht gemessen    | nicht gemessen      |
| Cloud: nicht gemessen | Blase mittel (35 %) | nicht gemessen | nicht gemessen | nicht gemessen    | nicht gemessen      |
| Cloud: nicht gemessen | Blase groß (50 %)   | nicht gemessen | nicht gemessen | nicht gemessen    | nicht gemessen      |
| Cloud: nicht gemessen | Bereich             | nicht gemessen | nicht gemessen | nicht gemessen    | nicht gemessen      |

### Weg „einzelne Blase antippen“ gegen „erst alle Blasen der Seite erkennen“

| Anbieter / Modell     | Ausschnitt    | Trefferquote richtige Blase | Dauer Tipp     | Kosten Tipp       | Dauer Seite    | Kosten Seite      |
| --------------------- | ------------- | --------------------------- | -------------- | ----------------- | -------------- | ----------------- |
| lokal: nicht gemessen | klein (25 %)  | nicht gemessen              | nicht gemessen | nicht ermittelbar | nicht gemessen | nicht ermittelbar |
| lokal: nicht gemessen | mittel (35 %) | nicht gemessen              | nicht gemessen | nicht ermittelbar | nicht gemessen | nicht ermittelbar |
| lokal: nicht gemessen | groß (50 %)   | nicht gemessen              | nicht gemessen | nicht ermittelbar | nicht gemessen | nicht ermittelbar |
| Cloud: nicht gemessen | klein (25 %)  | nicht gemessen              | nicht gemessen | nicht gemessen    | nicht gemessen | nicht gemessen    |
| Cloud: nicht gemessen | mittel (35 %) | nicht gemessen              | nicht gemessen | nicht gemessen    | nicht gemessen | nicht gemessen    |
| Cloud: nicht gemessen | groß (50 %)   | nicht gemessen              | nicht gemessen | nicht gemessen    | nicht gemessen | nicht gemessen    |

## Prompt- und Schema-Entwurf

Dateien: `apps/translator/prompts/` (`system.md`, `page.md`, `region.md`, `point.md`, `schema.json`, `VERSION`).

- **Aufbau:** Ein System-Prompt (Rolle, Regeln, Koordinatenkonvention) und ein Zusatz je Betriebsart. Platzhalter
  für Zielsprache (englischer Sprachname), optionale Quellsprache, Namensliste und, bei `point`, den Tippunkt im
  Ausschnitt.
- **Koordinaten:** Das Modell gibt Rechtecke als Bruchteile **des Bildes, das es sieht** (0..1, Ursprung oben links).
  Der Dienst rechnet auf die ganze Seite um (`toPageBBox`). Weil der Ausschnitt bei `point` und `region` kleiner ist als
  die Seite, sieht das Modell nie Koordinaten der ganzen Seite.
- **Namensliste:** Einträge stehen als in Anführungszeichen gesetzte Zeichenketten im Prompt und gelten als Daten.
  Länge und Anzahl sind begrenzt (100 Einträge, je 80 Zeichen).
- **Ausgabeschema:** `{ blocks: [{ bbox:{x,y,w,h}, kind: speech|caption|sfx|other, original, translated, confidence? }] }`,
  per `response_format` erzwungen (zuerst `json_schema`, bei Ablehnung `json_object`).
- **Prüfung im Dienst:** `parseModelOutput` (valibot) prüft Block für Block. Unbrauchbare Blöcke entfallen. Hat das
  Modell Blöcke geliefert und keiner ist brauchbar, wird einmal wiederholt, danach antwortet der Dienst mit 422.
  Eine leere Liste ist gültig. Der Client sieht nie rohe Modellausgabe.
- **Koordinaten normieren:** Werte werden auf 0..1 begrenzt. **Annahme, ungemessen:** Reicht ein Rechteck deutlich
  über 1 hinaus, aber nicht über 1000, wird es als Promille (Raster 0..1000) gelesen. Die Messung soll zeigen, ob und
  welche Modelle so antworten.
- **Reihenfolge:** Lesereihenfolge (Manga rechts nach links). Der Dienst sortiert nicht um; die Listenansicht der App
  zeigt die Blöcke in der gelieferten Reihenfolge.
- **Ausschnitt `point`:** Quadrat um den Tippunkt, am Rand verschoben statt verkleinert; Ergebnis ist **genau der
  Block, der den Punkt enthält oder ihm am nächsten liegt**. Standardgröße 35 % der kürzeren Seite (**ungemessene
  Annahme**, drei Größen sind zu vergleichen).
- **Bildaufbereitung:** Zuschnitt und Verkleinerung mit sharp auf höchstens 1568 px Kantenlänge (**ungemessene
  Annahme**), JPEG Qualität 85.

## Entscheidung zu D-16

**Vorläufig, nicht bestätigt – Messung steht aus.** `D-16` behält den Status `provisional`; `confirmed_by` bleibt
unverändert, bis die Tabellen oben gefüllt sind.

Begründete **Standardannahme** bis zur Messung (nicht gemessen, nur abgeleitet aus der Bauweise):

1. **Anzeigeart: Overlay mit Listenansicht als Rückfall.** Positionsangaben von Sprachmodellen können ungenau sein
   (D-16, Folgen). Deshalb bleibt die Listenansicht (FR-804) immer verfügbar. Das Overlay ist der Standard, solange
   Blöcke gültige Rechtecke haben; fehlen sie oder sind sie unplausibel, zeigt die App die Liste. Ob die Positionen
   verlässlich genug sind, um das Overlay als Standard zu behalten, **entscheidet die Messung** (Kriterium unten).
2. **Hauptweg: einzelne Blase antippen** (FR-801). Er schickt nur einen Ausschnitt und ist deshalb voraussichtlich
   schneller und billiger als die ganze Seite (Annahme, nicht gemessen).
3. **Anbieter und Modell:** **keine Empfehlung.** Die Adapter-Schnittstelle bleibt offen für lokal und Cloud. Die
   Wahl erfolgt nach der Messung.

### Entscheidungskriterium (zur Anwendung nach der Messung)

Vorschlag, vom Entscheider anzupassen: Das Overlay bleibt Standard, wenn für den gewählten Anbieter bei den
Seitentypen, die der Nutzer liest, mindestens 80 % der Blöcke eine Überlappung (IoU) von 0,5 oder mehr haben und beim
Tipp mindestens 90 % die richtige Blase treffen. Andernfalls wird die Listenansicht der Standard und das Overlay eine
Option; D-16 wird dann angepasst (`status`, `consequences`) und `confirmed_by: [T-701]` gesetzt. Die Zahlen sind ein
Vorschlag, keine Messung.

## Offene Punkte

- Die 20 Seiten, die Referenzen und mindestens zwei Anbieter bereitstellen; Messläufe durchführen.
- Tabellen füllen, Prompt-Version erhöhen, falls Prompts angepasst werden (Cache-Schlüssel ändert sich dann).
- Empfehlung für Anbieter, Modell und Standardanzeige eintragen; D-16 bestätigen oder anpassen.
- Gerätetest mit echtem Anbieter auf zehn Seiten: `docs/device-tests/P7-translate.md`.
