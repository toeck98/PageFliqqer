# Gerätetest T-208: Speicher- und Bedientest des Bild-Readers auf dem iPad

Status: **Checkliste und Protokollvorlage fertig, Messung steht aus.** Alle Werte unten sind **nicht gemessen**.
Dieses Dokument enthält bewusst keine erfundenen Messwerte (AGENTS.md): Ein Feld bleibt „nicht gemessen“, bis jemand
es auf dem Gerät ausgefüllt hat.

Bezug: T-208 (`plan/plan.yaml`), Anforderungen NFR-02 (Speicherbudget) und NFR-03 (Reaktionszeiten) sowie FR-201 bis
FR-210 und FR-110 für den Online-Fall. Entscheidungen: D-10 (Blob-URLs mit begrenztem Fenster), D-12 (`<img>` und
CSS-Transforms, eigene Gestenschicht).

Zielgerät (Q-04): iPad 9. Generation, 64 GB, aktuelles iPadOS, App vom Home-Bildschirm gestartet (Standalone-Modus).
Es gibt keinen Mac (Q-05); deshalb kommt der Test ohne Web Inspector aus (siehe „Messmethoden“).

Abnahmekriterien von T-208:

- Kein Neuladen der App während des Tests.
- Blättern zu vorgeladenen Seiten wirkt verzögerungsfrei (unter 100 ms, NFR-03, FR-201).

## Was die Automatik nicht ersetzt

Die Unit-Tests belegen die Logik (Seitenplan, Fenstergröße, Abbruch, Widerrufen der URLs, Gesten). Die
E2E-Tests (`apps/web/e2e/reader.spec.ts`) prüfen die Bedienung gegen den Mock-Kavita. **Nicht** belegt ist alles, was
vom echten WebKit auf dem iPad 9 abhängt: Speicherdruck, Dekodierzeit großer Bilder, Safari-Gesten, Drehen,
App-Wechsel. Genau dafür ist dieser Test.

## Vorbereitung

1. Aktuelle App-Version installieren (Release oder `main`) und vom Home-Bildschirm starten. Version unter
   Einstellungen › Diagnose notieren.
2. Kavita-Server mit Testinhalten, **ohne urheberrechtlich geschütztes Material in Berichten oder Fotos**:
   - **A:** Kapitel mit **mindestens 500 Seiten** (oder mehrere aufeinanderfolgende Kapitel, zusammen mindestens 500
     Seiten; ein Kapitelwechsel zählt, die App darf dabei nicht neu laden).
   - **B:** Kapitel mit **sehr großen Seiten** (mehr als 8 Megapixel je Seite, z. B. Scans mit 4000 × 6000 Pixeln),
     mindestens 30 Seiten.
   - **C:** Kapitel mit **Breitseiten** (Doppelseiten im Scan) mitten im Kapitel.
   - **D:** Webtoon-Kapitel (sehr hohe, schmale Seiten), mindestens 100 Seiten.
   - **E:** Leseliste über zwei Serien (für FR-110).
3. iPad: Bildschirmaufnahme in die Kontrollzentrale legen, Automatische Sperre auf „Nie“ für die Testdauer, Ladestand
   über 50 %, keine anderen großen Apps im Hintergrund (Ausgangslage: alle Apps beenden, Neustart des iPads).
4. Browser-Speicherstand notieren: freier Speicher des iPads (Einstellungen › Allgemein › iPad-Speicher).

## Messmethoden (ohne Mac)

- **Kein Neuladen erkennen.** Beim Neuladen verliert der Reader seinen Zustand. Vor jedem Durchgang das Menü
  **einblenden und eingeblendet lassen** (Tippen in die Mitte) und die Seitenzahl notieren. Bleibt das Menü während des
  gesamten Durchgangs sichtbar (Blättern über die Tippzonen am Rand, die nicht von den Leisten verdeckt sind, oder
  über die Tastatur), ist die App nicht neu geladen worden. Springt die Ansicht zu „Kapitel wird geöffnet …“ oder
  verschwindet das Menü ungewollt, gilt das als Neuladen: Seitenzahl notieren, Durchgang als **nicht bestanden** werten.
- **Reaktionszeit.** Zweites Gerät (Smartphone) filmt das iPad in Zeitlupe mit mindestens 120 Bildern pro Sekunde
  (Finger sichtbar). Gezählt werden die Bilder vom Loslassen des Fingers bis zur ersten Änderung der Seite; bei 240
  Bildern pro Sekunde entsprechen 24 Bilder 100 ms. Je Layout mindestens 20 Wechsel auswerten und **Median und
  schlechtesten Wert** eintragen. Die ersten 250 ms eines Tippens sind keine Verzögerung des Readers, sondern das
  Warten auf einen möglichen Doppeltipp (`doubleTapMs`, Standard 250 ms); Wischen und Tastatur haben es nicht. Die Spalte
  „Art“ in der Tabelle unterscheidet deshalb Wischen, Tippen und Tastatur.
- **Speicherdruck erkennen.** Safari meldet kein Speicherwarnereignis. Indizien: Bild bleibt schwarz oder grau,
  Seite erscheint verzögert (mehr als 1 s), App springt zur Startseite, Neuladen. Alles notieren, mit Seitenzahl.
- **Eigene Zählung der Objekt-URLs** ist auf dem iPad ohne Inspector nicht möglich. Die Grenze belegen die Unit-Tests
  (T-202) und die E2E-Tests am Desktop; der Gerätetest prüft ihre Wirkung (kein Neuladen, keine schwarzen Seiten).

## Checkliste

Reihenfolge einhalten, jeden Punkt abhaken oder mit der Beobachtung versehen. „n. g.“ heißt **nicht gemessen**.

### 1. Blättern: 500 Seiten in jedem Layout (NFR-02, FR-207)

Vor jedem Durchgang: Menü einblenden (Marker für „kein Neuladen“), Kapitel A öffnen, bei Seite 1 beginnen. Seiten
über die Tippzonen oder Wischen vorwärts blättern, ohne Pause (so schnell wie üblich, danach 20 Seiten mit
Höchsttempo). Alle 100 Seiten kurz prüfen: Seite sichtbar, Menü noch da.

- [ ] Einzelseite, Hochformat, Anpassung „Ganz sichtbar“, links nach rechts
- [ ] Einzelseite, Hochformat, Anpassung „Breite“ (Inhalt steht über, Verschieben und Randblättern prüfen)
- [ ] Doppelseite, Querformat (Layout „Automatisch“), mit „Titelseite einzeln“
- [ ] Doppelseite, Querformat, rechts nach links (Manga-Bibliothek)
- [ ] Vertikales Blättern (Leserichtung „Vertikal“)
- [ ] Webtoon/Scrollen (Kapitel D), 100 Seiten durchscrollen, auch mit schnellem Wischen
- [ ] Schnelles Durchblättern: 50 Seiten in unter 30 Sekunden ohne Wartezeit zwischen den Wischern (zum Abbrechen
      überholter Anfragen, FR-207)
- [ ] Rückwärts blättern über 100 Seiten (Seitenfenster in der Gegenrichtung)
- [ ] Sprung mit dem Seitenregler (Seite 1 → 250 → 500 → 1), danach weiterblättern
- [ ] Kapitelwechsel am Ende von Kapitel A: Weiterblättern öffnet das nächste Kapitel ohne Neuladen; am Anfang das
      vorherige (öffnet an seinem Ende)

### 2. Große Seiten und Zoom (FR-204, FR-205, FR-207)

Kapitel B (mehr als 8 Megapixel je Seite; die Fenstergröße schrumpft dafür auf ± 1).

- [ ] Alle 30 Seiten blättern ohne Neuladen, ohne schwarze Seiten
- [ ] Doppeltipp zoomt auf den Tippunkt, erneuter Doppeltipp zoomt zurück
- [ ] Pinch zoomt um die Fingermitte, Loslassen kurz über Zoomstufe 1 rastet auf 1 ein
- [ ] Im Zoom: Verschieben mit einem Finger folgt dem Finger, kein Springen
- [ ] Im Zoom: Wischen blättert erst, wenn der Inhalt am Rand steht (FR-205)
- [ ] Zoomen, dann Seite wechseln: neue Seite beginnt bei Zoom 1
- [ ] 20 × Zoomen und Zurückzoomen hintereinander auf verschiedenen Seiten ohne Neuladen
- [ ] Safari-eigenes Zoomen (Pinch auf der Oberfläche außerhalb des Bildes) und Zurück-Wischen vom Rand stören nicht
      (FR-205); Doppeltipp zoomt nicht die ganze Seite

### 3. Drehen (FR-203, FR-204)

- [ ] Hochformat → Querformat im Layout „Automatisch“: Wechsel auf Doppelseite, **dieselbe Seite bleibt sichtbar**
- [ ] Querformat → Hochformat: Wechsel auf Einzelseite, dieselbe Seite bleibt sichtbar
- [ ] Drehen im Zoom (Zoom geht auf 1 zurück, Seite bleibt)
- [ ] Anpassungsmodus bleibt beim Drehen erhalten (FR-204)
- [ ] Drehen im Webtoon-Modus: Lesestelle bleibt
- [ ] 10 × Drehen hintereinander ohne Neuladen
- [ ] Versatz (FR-609): Umschalter im Menü ändert die Paarbildung mit einem Tipp; Breitseiten bleiben allein; Stand
      wird pro Serie gemerkt (Kapitel neu öffnen, Serie wechseln und zurück)

### 4. App-Wechsel und Rückkehr (NFR-02, FR-209)

Jeweils Seitenzahl vor dem Wechsel notieren, Menü eingeblendet lassen.

- [ ] Home-Bildschirm drücken, 30 s warten, App wieder öffnen: gleiche Seite, Menü noch da
- [ ] In andere App wechseln (z. B. Safari mit einer großen Seite), 5 Minuten bleiben, zurück: gleiche Seite,
      Menü noch da
- [ ] App-Umschalter öffnen und wieder schließen (Bildschirm kurz abgedeckt)
- [ ] Bildschirm sperren (Seitentaste), 2 Minuten, entsperren: gleiche Seite
- [ ] Während des Blätterns Benachrichtigung oder Kontrollzentrum herunterziehen: Reader reagiert danach normal
- [ ] Nach Rückkehr: Die letzte Seite steht nach etwa 5 Sekunden in der Kavita-Weboberfläche (Lesestand, FR-209)
- [ ] App aus dem Umschalter beenden, neu starten, Kapitel öffnen: **Reader steht auf derselben Seite** (FR-209; hier
      ist ein Neustart gewollt und kein Verstoß gegen „kein Neuladen“)

### 5. Bedienung und Reaktionszeit (FR-201, FR-205, FR-206, FR-210, NFR-03)

- [ ] Wechsel zu einer vorgeladenen Seite: unter 100 ms bei Wischen (Tabelle 2)
- [ ] Wechsel zu einer vorgeladenen Seite: unter 100 ms über Tastatur, falls Hardware-Tastatur vorhanden
- [ ] Tippen: Wartezeit für den Doppeltipp (250 ms) ist spürbar, aber akzeptabel? Notieren; bei Bedarf Doppeltipp-Zoom
      abschalten oder `doubleTapMs` verkürzen (Entscheidung unten)
- [ ] Tippzonen „Seitlich“, „L-Form“, „Aus“: richtige Seite blättert vor, in rechts nach links gespiegelt
- [ ] Tippen in die Mitte blendet das Menü ein und aus; Seitenregler springt zu jeder Seite, Seitenzahl sichtbar
- [ ] Einstellungsblatt: Richtung, Layout, Anpassung, Titelseite einzeln, Tippzonen wirken sofort und werden je Serie
      gemerkt (FR-202)
- [ ] Manga-Bibliothek startet rechts nach links (FR-202)
- [ ] Hardware-Tastatur: Pfeile je nach Richtung, Leertaste, Umschalt+Leertaste, Pos1, Ende, Esc (FR-210)
- [ ] Touch-Ziele mindestens 44 × 44 pt (NFR-10): Menü, Regler, Knöpfe der Einstellungen
- [ ] Hell/Dunkel und Deutsch/Englisch: Reader-Texte vollständig übersetzt

### 6. Lesen in Listenreihenfolge, online (FR-110, T-209)

Leseliste E über zwei Serien.

- [ ] „Weiterlesen“ in der Liste öffnet den ersten nicht fertig gelesenen Eintrag
- [ ] Menü zeigt „Eintrag n von m“
- [ ] Am Ende eines Eintrags öffnet Weiterblättern den nächsten Eintrag, auch aus anderer Serie
- [ ] Am Anfang eines Eintrags öffnet Zurückblättern den vorherigen Eintrag an seinem Ende
- [ ] Am Listenende erscheint der Hinweis „Das war das letzte Kapitel.“
- [ ] „Zur Leseliste“ führt zurück zur Liste (nicht zur Serie)

### 7. Fortschritt (FR-209, T-207)

- [ ] Nach Schließen und erneutem Öffnen steht der Reader auf derselben Seite
- [ ] Auf dem iPad erreichter Stand ist in der Kavita-Weboberfläche sichtbar (innerhalb weniger Sekunden)
- [ ] In der Weboberfläche weitergelesener Stand (anderes Gerät) wird beim Öffnen auf dem iPad übernommen
- [ ] Letzte Seite erreicht: Kapitel gilt in Kavita als gelesen (`pageNum` = Seitenzahl, siehe T-008)
- [ ] Flugmodus während des Lesens (Netz weg): Reader blättert in bereits geladenen Seiten weiter, Seiten außerhalb des
      Fensters zeigen die Fehlermeldung mit „Seite neu laden“; nach Rückkehr des Netzes holt der Stand auf (Offline-Lesen
      selbst folgt in P3)

## Protokoll

Die folgenden Tabellen werden auf dem Gerät ausgefüllt. Solange ein Feld „nicht gemessen“ trägt, hat der Test dort
nicht stattgefunden.

### Rahmendaten

| Angabe                                     | Wert           |
| ------------------------------------------ | -------------- |
| Datum, Tester                              | nicht gemessen |
| iPadOS-Version                             | nicht gemessen |
| App-Version (Einstellungen › Diagnose)     | nicht gemessen |
| Kavita-Version                             | nicht gemessen |
| Freier Speicher des iPads vor dem Test     | nicht gemessen |
| Standalone-Modus (Home-Bildschirm) genutzt | nicht gemessen |
| Zusätzliche Apps im Hintergrund            | nicht gemessen |

### Tabelle 1: Durchgänge (Abschnitt 1 und 2)

„Neuladen“: ja/nein, mit Seitenzahl. „Auffälligkeiten“: schwarze Seiten, Verzögerung über 1 s, Ruckeln.

| Durchgang                                  | Kapitel | Seiten gesamt | Neuladen | Auffälligkeiten | Bestanden      |
| ------------------------------------------ | ------- | ------------- | -------- | --------------- | -------------- |
| Einzelseite, Hochformat, „Ganz sichtbar“   | A       | 500           | n. g.    | n. g.           | nicht gemessen |
| Einzelseite, Hochformat, „Breite“          | A       | 500           | n. g.    | n. g.           | nicht gemessen |
| Doppelseite, Querformat, links nach rechts | A       | 500           | n. g.    | n. g.           | nicht gemessen |
| Doppelseite, Querformat, rechts nach links | A       | 500           | n. g.    | n. g.           | nicht gemessen |
| Vertikal blättern                          | A       | 500           | n. g.    | n. g.           | nicht gemessen |
| Webtoon/Scrollen                           | D       | 100           | n. g.    | n. g.           | nicht gemessen |
| Schnelles Durchblättern                    | A       | 50 in 30 s    | n. g.    | n. g.           | nicht gemessen |
| Große Seiten (mehr als 8 Megapixel)        | B       | 30            | n. g.    | n. g.           | nicht gemessen |
| Zoom 20 ×                                  | B       | 20            | n. g.    | n. g.           | nicht gemessen |
| Drehen 10 ×                                | A       | 10            | n. g.    | n. g.           | nicht gemessen |
| App-Wechsel und Rückkehr (Abschnitt 4)     | A       | n. g.         | n. g.    | n. g.           | nicht gemessen |

### Tabelle 2: Reaktionszeit (NFR-03)

Median und schlechtester Wert aus mindestens 20 Wechseln, in Millisekunden, Zeitlupe des zweiten Geräts.

| Layout                                     | Art      | Wechsel | Median (ms)    | Schlechtester (ms) | unter 100 ms   |
| ------------------------------------------ | -------- | ------- | -------------- | ------------------ | -------------- |
| Einzelseite, Hochformat                    | Wischen  | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Einzelseite, Hochformat                    | Tippen   | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Doppelseite, Querformat                    | Wischen  | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Doppelseite, Querformat                    | Tippen   | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Einzelseite, Hochformat (Tastatur)         | Tastatur | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Große Seiten (mehr als 8 Megapixel)        | Wischen  | 20      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Sprung per Seitenregler (nicht vorgeladen) | Regler   | 10      | nicht gemessen | nicht gemessen     | nicht gemessen |

### Tabelle 3: Funktionsprüfung (Abschnitte 2, 3, 5, 6, 7)

Je Punkt der Checkliste: bestanden / nicht bestanden / nicht gemessen, mit Beobachtung.

| Bereich                               | Ergebnis       | Beobachtung |
| ------------------------------------- | -------------- | ----------- |
| Zoom und Verschieben (FR-205)         | nicht gemessen |             |
| Safari-Gesten unterdrückt (FR-205)    | nicht gemessen |             |
| Drehen, Seite bleibt (FR-203, FR-204) | nicht gemessen |             |
| Versatz je Serie (FR-609)             | nicht gemessen |             |
| Menü, Regler, Tippzonen (FR-206)      | nicht gemessen |             |
| Einstellungen je Serie (FR-202)       | nicht gemessen |             |
| Tastatur (FR-210)                     | nicht gemessen |             |
| Lesen in Listenreihenfolge (FR-110)   | nicht gemessen |             |
| Fortschritt und Fortsetzen (FR-209)   | nicht gemessen |             |
| Touch-Ziele 44 pt (NFR-10)            | nicht gemessen |             |

### Fenstergröße prüfen und anpassen

Das Seitenfenster steht in `apps/web/src/lib/reader/page-loader.ts`:

| Konstante               | Aktuell | Bedeutung                                                    |
| ----------------------- | ------- | ------------------------------------------------------------ |
| `DEFAULT_WINDOW_RADIUS` | 2       | Seiten vor und hinter der aktuellen, die im Speicher bleiben |
| `LARGE_WINDOW_RADIUS`   | 1       | dasselbe bei sehr großen Seiten                              |
| `LARGE_PAGE_MEGAPIXELS` | 8       | Schwelle für „sehr große Seite“                              |
| `DEFAULT_CONCURRENCY`   | 3       | gleichzeitige Seitenabrufe                                   |

Entscheidung nach dem Test (nur ausfüllen, wenn gemessen; sonst bleiben die Vorgaben):

| Frage                                                                                     | Antwort        |
| ----------------------------------------------------------------------------------------- | -------------- |
| Gab es Neuladen oder schwarze Seiten? Ab welcher Seitengröße?                             | nicht gemessen |
| Radius verkleinern (1) oder Schwelle (Megapixel) senken?                                  | nicht gemessen |
| Reicht Radius 2 für verzögerungsfreies Blättern?                                          | nicht gemessen |
| Doppeltipp-Wartezeit (250 ms) beibehalten, verkürzen, Doppeltipp-Zoom abschaltbar machen? | nicht gemessen |
| Änderung am Code nötig (Commit, Aufgabe)?                                                 | nicht gemessen |

## Bewertung gegen die Abnahmekriterien

| Kriterium                                                     | Ergebnis       |
| ------------------------------------------------------------- | -------------- |
| Kein Neuladen der App während des Tests (NFR-02, FR-207)      | nicht gemessen |
| Blättern zu vorgeladenen Seiten unter 100 ms (NFR-03, FR-201) | nicht gemessen |
| Alle Funktionen von FR-201 bis FR-210 und FR-110 auf dem iPad | nicht gemessen |

T-208 gilt erst als abgeschlossen, wenn diese Tabelle ausgefüllt ist. Der Plan (`plan/plan.yaml`) bleibt bis dahin
unverändert: Die Entscheidungen D-10 und D-12 (`confirmed_by: T-208`) sind noch nicht bestätigt.

## Abweichungen von den Annahmen

Noch keine, da nicht gemessen.
