# Gerätetest P8 – Leistung und Speicher (iPad, echter Kavita-Server)

Referenz: `T-805`, `NFR-02`, `NFR-03`

## Status

**Gerätemessungen: nicht gemessen.** In der Entwicklungs- und CI-Umgebung stand weder ein iPad noch ein produktiver
Kavita-Server zur Verfügung; alle Werte in den Tabellen „Zielgerät“ bleiben „nicht gemessen“, bis jemand sie auf dem Gerät
ausgefüllt hat. Das Abnahmekriterium von T-805 („Die Zielwerte aus NFR-02 und NFR-03 sind erreicht oder Abweichungen
begründet“) ist damit **offen**. Es gibt keine Abweichungen zu begründen, weil nichts gemessen wurde; es gibt auch keine
Auffälligkeiten, die behoben wurden.

**Gemessen** (am Build, nicht am Gerät) wurde die Bundle-Größe; sie ist als Budget im CI festgeschrieben (unten). Sie
sagt nichts über Kaltstart- oder Blätterzeiten auf dem iPad.

## Zielwerte

| Anforderung | Zielwert (`plan.yaml`)                                                                       | Messung laut Plan                                                       |
| ----------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| NFR-02      | Die App wird vom System nicht wegen Speicherdrucks neu geladen                               | 500 Seiten blättern und 2 GB herunterladen ohne Neuladen (T-208, T-805) |
| NFR-03      | Blättern unter 100 ms bei vorgeladener Seite; Kaltstart offline bis zur Startseite unter 2 s | Messung auf dem Zielgerät (T-805)                                       |

## Vorbereitung

- iPad 9. Generation (Q-04), aktuelles iPadOS, App vom Home-Bildschirm gestartet (Standalone). Version unter
  Einstellungen › Diagnose notieren.
- Es gibt keinen Mac (Q-05) und damit keinen Web Inspector. Vorgeschlagene Messmethoden ohne Mac:
  - **Zeiten:** Bildschirmaufnahme des iPads (Kontrollzentrum) und Bilder zählen. Bei 60 Bildern pro Sekunde entspricht ein
    Bild rund 16,7 ms; die Genauigkeit liegt damit im Bereich von zwei Bildern. Alternativ eine zweite Kamera auf Zeitlupe.
    Die Methode im Protokoll nennen. Die App enthält keine eingebaute Zeitmessung.
  - **Neuladen durch das System:** Beobachtung (die Seite startet neu, der Lesepunkt springt zurück, der Reader zeigt wieder
    den Ladezustand), zusätzlich Einstellungen › Diagnose (Abschnitt Gerät/Speicher) nach dem Lauf.
  - **Speicher:** Einstellungen › Speicherverwaltung (Belegung, frei) vor und nach dem Lauf.
- Auth Key nie in Screenshots, Aufnahmen oder Protokollen zeigen.

| Feld                        | Wert           |
| --------------------------- | -------------- |
| Datum, Tester               | nicht gemessen |
| iPad-Modell, iPadOS         | nicht gemessen |
| App-Version                 | nicht gemessen |
| Kavita-Version              | nicht gemessen |
| Speicher-Backend (OPFS/IDB) | nicht gemessen |
| Freier Speicher vor Beginn  | nicht gemessen |
| Netz (WLAN, Server im LAN?) | nicht gemessen |
| Messmethode für Zeiten      | nicht gemessen |

## Messreihe auf dem Zielgerät

Je Messung mindestens fünf Wiederholungen, Median und Streuung eintragen. Nur Werte eintragen, die gemessen wurden.

### 1. Kaltstart (NFR-03)

Vorgehen: App im App-Umschalter beenden, Zeit von der Berührung des Symbols bis zur sichtbaren Startseite.

| Szenario                                                  | Ziel                  | Median         | Streuung       | Ergebnis       |
| --------------------------------------------------------- | --------------------- | -------------- | -------------- | -------------- |
| Kaltstart offline (Flugmodus), Downloads vorhanden        | < 2 s                 | nicht gemessen | nicht gemessen | nicht gemessen |
| Kaltstart online (WLAN)                                   | kein Zielwert im Plan | nicht gemessen | nicht gemessen | nicht gemessen |
| Kaltstart offline, nach App-Update (neuer Service Worker) | kein Zielwert         | nicht gemessen | nicht gemessen | nicht gemessen |

### 2. Blätterzeiten (NFR-03)

Vorgehen: Seite vorgeladen (nach einer Sekunde Wartezeit), Zeit von der Berührung (Tippzone) bis zur sichtbaren neuen Seite.

| Szenario                                           | Ziel          | Median         | Schlechtester Wert | Ergebnis       |
| -------------------------------------------------- | ------------- | -------------- | ------------------ | -------------- |
| Comic/Manga (Bilder), heruntergeladen, Einzelseite | < 100 ms      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Comic/Manga, heruntergeladen, Doppelseitenmodus    | < 100 ms      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Comic/Manga, online (Seite vorgeladen)             | < 100 ms      | nicht gemessen | nicht gemessen     | nicht gemessen |
| PDF, heruntergeladen                               | < 100 ms      | nicht gemessen | nicht gemessen     | nicht gemessen |
| EPUB, heruntergeladen (Spaltenmodus)               | < 100 ms      | nicht gemessen | nicht gemessen     | nicht gemessen |
| Hineingezoomte Seite blättern                      | kein Zielwert | nicht gemessen | nicht gemessen     | nicht gemessen |

### 3. 500 Seiten blättern (NFR-02)

Vorgehen: Ein Kapitel oder mehrere Kapitel mit zusammen mindestens 500 Seiten ohne Pause durchblättern (heruntergeladen und
online getrennt). Beobachten, ob das System die App neu lädt.

| Szenario                      | Ziel          | Beobachtung    | Ergebnis       |
| ----------------------------- | ------------- | -------------- | -------------- |
| 500 Seiten, heruntergeladen   | kein Neuladen | nicht gemessen | nicht gemessen |
| 500 Seiten, online            | kein Neuladen | nicht gemessen | nicht gemessen |
| 500 Seiten, Doppelseitenmodus | kein Neuladen | nicht gemessen | nicht gemessen |

### 4. 2 GB Download am Stück (NFR-02)

Vorgehen: Wake Lock aktiv (Download-Zentrale), App im Vordergrund, so viele Kapitel in die Warteschlange legen, dass
zusammen mindestens 2 GB entstehen; Dauer, Speicherbelegung und etwaiges Neuladen notieren. Freier Speicher auf dem iPad
vorher prüfen (App-Grenzen: Speicherverwaltung).

| Messgröße                                                    | Ziel                                 | Wert           | Ergebnis       |
| ------------------------------------------------------------ | ------------------------------------ | -------------- | -------------- |
| Download von 2 GB ohne Neuladen der App                      | kein Neuladen                        | nicht gemessen | nicht gemessen |
| Gesamtdauer (Netz notieren)                                  | kein Zielwert                        | nicht gemessen | nicht gemessen |
| Belegung laut Speicherverwaltung danach                      | stimmt mit Summe der Kapitel überein | nicht gemessen | nicht gemessen |
| „Dateien prüfen“ danach                                      | alle vollständig                     | nicht gemessen | nicht gemessen |
| Bedienbarkeit der App während des Downloads (Blättern, Menü) | flüssig                              | nicht gemessen | nicht gemessen |

### 5. Bibliothek mit vielen Serien

Vorgehen: Bibliothek mit mindestens 1.000 Serien (Zahl im Protokoll nennen) öffnen, Raster scrollen, Suche ausführen,
sortieren.

| Szenario                                                        | Ziel          | Wert           | Ergebnis       |
| --------------------------------------------------------------- | ------------- | -------------- | -------------- |
| Bibliotheksansicht lädt (online)                                | kein Zielwert | nicht gemessen | nicht gemessen |
| Raster scrollen: Ruckeln, Neuladen der App?                     | flüssig       | nicht gemessen | nicht gemessen |
| Suche (Eingabe bis Ergebnis)                                    | kein Zielwert | nicht gemessen | nicht gemessen |
| Offline: Ansicht „Heruntergeladene Serien“ mit vielen Downloads | kein Zielwert | nicht gemessen | nicht gemessen |

### 6. EPUB mit großer Buchseite

Vorgehen: EPUB mit sehr langen Kapiteln (eine Kavita-„Seite“ mit mehreren hunderttausend Zeichen; Größe im Protokoll
nennen) im Spalten- und im Scroll-Modus öffnen und lesen.

| Szenario                                 | Ziel                   | Wert           | Ergebnis       |
| ---------------------------------------- | ---------------------- | -------------- | -------------- |
| Öffnen bis erste Spalte sichtbar         | kein Zielwert          | nicht gemessen | nicht gemessen |
| Spalten blättern (Median)                | < 100 ms               | nicht gemessen | nicht gemessen |
| Scroll-Modus: Ruckeln, Neuladen der App? | flüssig, kein Neuladen | nicht gemessen | nicht gemessen |
| Schriftgröße ändern bei großer Seite     | kein Zielwert          | nicht gemessen | nicht gemessen |

## Bundle-Budget im CI (gemessen am Build, nicht am Gerät)

Der Schritt „Bundle-Budget prüfen“ im Job `ci / build` (`.github/workflows/ci.yml`) führt
`node apps/web/scripts/check-bundle-budget.mjs apps/web/build` aus und lässt den Job scheitern, wenn eine Grenze überschritten
ist. Die Grenzen stehen in `apps/web/scripts/bundle-budget.json`; die Auswertung ist eine reine Funktion
(`bundle-budget.mjs`) mit Unit-Test (`apps/web/src/lib/deploy/bundle-budget.test.ts`).

Gemessen wurde am 2026-11-14 am Build von `pnpm build` auf dem Entwicklungsrechner (Desktop-Node, nicht iPad). Die
gzip-Größe wird mit `zlib` Stufe 9 bestimmt; Caddy liefert mit `zstd`/`gzip`, die tatsächliche Übertragungsgröße weicht
geringfügig ab.

| Kennzahl                        | Gemessen (Byte) | Gemessen  | Grenze (Byte) | Spielraum |
| ------------------------------- | --------------- | --------- | ------------- | --------- |
| Gesamtgröße aller Dateien (roh) | 990.206         | 967,0 KiB | 1.200.000     | rund 21 % |
| JavaScript gesamt (gzip)        | 339.909         | 331,9 KiB | 410.000       | rund 21 % |
| CSS gesamt (gzip)               | 6.986           | 6,8 KiB   | 9.000         | rund 29 % |
| Größter JavaScript-Chunk (gzip) | 33.783          | 33,0 KiB  | 42.000        | rund 24 % |
| Service Worker (gzip)           | 2.504           | 2,4 KiB   | 3.200         | rund 28 % |

**Herleitung der Grenzen:** `plan.yaml` nennt keinen Zahlenwert für die Bundle-Größe. Die Grenzen sind deshalb **nicht aus
einer Gerätemessung abgeleitet**, sondern der gemessene Stand mit rund 20 bis 30 % Spielraum, aufgerundet. Sie sollen
unbeabsichtigtes Wachstum (neue Abhängigkeit, fehlendes Code-Splitting) auffangen, nicht eine Ladezeit auf dem iPad
garantieren. Wächst die App aus guten Gründen, werden die Grenzen mit Begründung im Commit angehoben
(`node apps/web/scripts/check-bundle-budget.mjs --report` zeigt den Stand). Der größte Chunk ist ein Worker
(`_app/immutable/workers/worker-….js`); das Budget zählt ihn mit, weil der Service Worker alle Dateien auf dem Gerät
vorhält. Die Gesamtgröße zählt auch Symbole, Manifest und Fallback-Seite.

## Bewertung gegen die Abnahmekriterien

| Kriterium                                              | Ergebnis                              |
| ------------------------------------------------------ | ------------------------------------- |
| NFR-02: 500 Seiten blättern ohne Neuladen              | nicht gemessen                        |
| NFR-02: 2 GB herunterladen ohne Neuladen               | nicht gemessen                        |
| NFR-03: Blättern unter 100 ms bei vorgeladener Seite   | nicht gemessen                        |
| NFR-03: Kaltstart offline bis zur Startseite unter 2 s | nicht gemessen                        |
| Bundle-Größe als Budget im CI festgeschrieben          | erfüllt (Grenzen oben, im CI geprüft) |

T-805 gilt auf dem Zielgerät erst als gemessen, wenn die Tabellen ausgefüllt sind. Abweichungen von den Zielwerten sind
dann mit Ursache zu begründen (oder zu beheben), sonst bleibt NFR-02 bzw. NFR-03 offen.
