# Gerätetest Release 1.0 – vollständige Checkliste (iPad, Produktivinstallation)

Referenz: `T-806`, `NFR-01`, `NFR-06`, Ausstiegskriterien von P8

## Status

**nicht gemessen.** Es gab in der Entwicklungs- und CI-Umgebung weder ein iPad noch eine Produktivinstallation noch einen
produktiven Kavita-Server. Dieses Dokument ist die **Checkliste und die Protokollvorlage**; kein Feld enthält einen
Messwert. Das Abnahmekriterium von T-806 („Alle Pflichtpunkte bestanden; offene Punkte als Issues erfasst“) ist damit
**offen**: Es wurde kein Pflichtpunkt am Gerät geprüft, und es wurden keine Issues angelegt (siehe „Offene Punkte“). Das
Ergebnis der Langzeitprüfung aus T-006 liegt nicht vor und steht unten ebenfalls als „nicht gemessen“.

Ein Feld bleibt „nicht gemessen“, bis jemand es auf dem Gerät ausgefüllt hat (AGENTS.md).

## Voraussetzungen

- **Produktivinstallation** nach [docs/deploy/README.md](../deploy/README.md), erreichbar über HTTPS mit einem vom iPad
  akzeptierten Zertifikat; die Version steht unter Einstellungen › Diagnose.
- iPad 9. Generation (Q-04), aktuelles iPadOS (mindestens 17, NFR-01), App vom Home-Bildschirm gestartet (Standalone).
  Kein Mac (Q-05), also keine Web-Inspector-Hilfen.
- Kavita (Version notieren, mindestens 0.9.1) mit Testbibliothek: Serie mit mindestens vier Kapiteln (Bilder), eine
  Leseliste über zwei Serien, ein PDF, ein EPUB, eine Serie mit Doppelseiten, ein Kapitel in einem von der App nicht
  unterstützten Format (z. B. CBR).
- Übersetzung (optional, nur für Punkt 12): Dienst nach [translator.md](../deploy/translator.md), Anbieter und Modell notieren.
- Auth Key nie in Screenshots, Protokollen oder Tickets.

| Angabe                                         | Wert           |
| ---------------------------------------------- | -------------- |
| Datum, Tester                                  | nicht gemessen |
| App-Version (Einstellungen › Diagnose)         | nicht gemessen |
| Hosting-Variante (Docker/nativ, Linux/Windows) | nicht gemessen |
| iPad-Modell, iPadOS-Version                    | nicht gemessen |
| Kavita-Version                                 | nicht gemessen |
| Speicher-Backend laut Diagnose (OPFS/IDB)      | nicht gemessen |
| `navigator.storage.persisted()` laut Diagnose  | nicht gemessen |
| Freier Speicher vor dem Test                   | nicht gemessen |

## Checkliste

Die Pflichtpunkte (**P**) müssen bestehen; Wunschpunkte (**W**) dürfen Issues erzeugen. Die Spalte „Einzelheiten“ nennt das
Protokoll der jeweiligen Phase, dessen Prüfliste bei diesem Punkt mit durchzugehen ist. Ergebnis: bestanden, nicht bestanden
oder „nicht gemessen“.

| Nr. | P/W | Bereich                | Prüfpunkt                                                                                                                                                                                                                              | Einzelheiten                                                | Ergebnis       |
| --- | --- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------- |
| 1   | P   | Einrichtung            | `https://<Hostname>/` lädt ohne Zertifikatswarnung; „Zum Home-Bildschirm“; App startet im Vollbild; Service Worker registriert sich (NFR-05)                                                                                           | [user-guide.md](../user-guide.md), T-006                    | nicht gemessen |
| 2   | P   | Einrichtung            | Auth Key einfügen, „Verbinden“ zeigt Benutzernamen und Kavita-Version; falscher Schlüssel wird verständlich abgelehnt                                                                                                                  | P2 ([P2-reader.md](P2-reader.md))                           | nicht gemessen |
| 3   | P   | Einrichtung            | `/api/Admin/` im Browser des iPads liefert 404; `/api/Health` liefert 200                                                                                                                                                              | [docker.md](../deploy/docker.md#prüfung-abnahme-von-t-103)  | nicht gemessen |
| 4   | P   | Bibliothek             | Bibliotheken, Serien, Detailseite, Suche, Leselisten, Sammlungen, „Merkliste“ laden und zeigen Cover                                                                                                                                   | P2                                                          | nicht gemessen |
| 5   | P   | Reader Bilder          | Einzel-, Doppelseiten-, Scroll-Modus; Zoom, Gesten, Leserichtung rechts-nach-links; Seitenzahl-Anzeige; Lesestand wird gespeichert                                                                                                     | [P2-reader.md](P2-reader.md)                                | nicht gemessen |
| 6   | P   | Reader PDF             | PDF öffnen (erstes Entpacken kann dauern, T-008), blättern, zoomen, Lesestand; Download und Lesen offline                                                                                                                              | [P4-pdf.md](P4-pdf.md)                                      | nicht gemessen |
| 7   | P   | Reader EPUB            | EPUB öffnen, Spalten- und Scroll-Modus, Typografie, Inhaltsverzeichnis, Lesestelle gleicht mit Kavita-Weboberfläche ab (`bookScrollId`)                                                                                                | [P5-epub.md](P5-epub.md)                                    | nicht gemessen |
| 8   | P   | Download               | Kapitel, Band, Leseliste herunterladen; Fortschritt, Pause im Hintergrund, Wake Lock; nicht unterstütztes Format wird vor dem Download als solches gezeigt                                                                             | [P3-offline.md](P3-offline.md) (Abschnitte 1 und 2)         | nicht gemessen |
| 9   | P   | Flug-Szenario          | Flug-Check bestanden; App im Flugmodus kalt starten; heruntergeladene Serien und Listen vollständig lesen; Neustart im Flugmodus behält die Seite                                                                                      | [P3-offline.md](P3-offline.md) (Abschnitte 3 und 4)         | nicht gemessen |
| 10  | P   | Sync und Konflikte     | Rückkehr ins Netz: Outbox gleicht verlustfrei ab; Serverstand neuer → Serverstand gewinnt; lokaler Stand neuer → lokaler gewinnt; in Kavita nachprüfen                                                                                 | [P3-offline.md](P3-offline.md) (Abschnitt 6)                | nicht gemessen |
| 11  | P   | Sicherung              | Lesestände exportieren, App-Daten löschen oder neu installieren, einspielen; kein doppelter Outbox-Eintrag                                                                                                                             | [P3-offline.md](P3-offline.md) (Abschnitt 5)                | nicht gemessen |
| 12  | W   | Übersetzung            | Ohne Dienst kein Knopf; mit Dienst Übersetzung einer Blase, ganze Seite, Offline-Anzeige der Übersetzung                                                                                                                               | [P7-translate.md](P7-translate.md)                          | nicht gemessen |
| 13  | P   | App-Update             | Neue Version auf den Server legen (`reader-update`/`update.sh`/`Update-Reader.ps1`/Docker); App meldet „Neue Version verfügbar“; **vorhandene Downloads und der Lesestand bleiben erhalten**; bei laufendem Download wartet das Update | [docs/deploy/README.md](../deploy/README.md#aktualisierung) | nicht gemessen |
| 14  | P   | App-Update             | Update im Flugmodus: App startet offline weiterhin mit der alten Version, bis wieder Netz da ist                                                                                                                                       | ADR 0004                                                    | nicht gemessen |
| 15  | P   | Key-Ablauf             | Auth Key in Kavita widerrufen oder ablaufen lassen: App meldet das verständlich, Downloads bleiben lesbar, Outbox geht nicht verloren, neuer Schlüssel setzt Abgleich fort                                                             | [P3-offline.md](P3-offline.md), Flug-Check Punkt 5          | nicht gemessen |
| 16  | P   | Voller Speicher        | Speicher des iPads fast füllen, Download starten: App meldet Platzmangel, bricht sauber ab, bestehende Downloads bleiben intakt („Dateien prüfen“)                                                                                     | Speicherverwaltung                                          | nicht gemessen |
| 17  | P   | Datenverlust (NFR-06)  | „Dauerhafter Speicher“ ist aktiv oder wird mit Hinweis angefordert; Löschung der Websitedaten durch das System wird erkannt und gemeldet                                                                                               | Flug-Check, T-006                                           | nicht gemessen |
| 18  | P   | Leistung (NFR-02/03)   | Messreihe aus [P8-performance.md](P8-performance.md) durchgeführt; Zielwerte erreicht oder Abweichung begründet                                                                                                                        | [P8-performance.md](P8-performance.md)                      | nicht gemessen |
| 19  | P   | Sicherheit (NFR-04)    | Kein Auth Key in Diagnose-Export, Sicherung, Adressleiste; keine CSP-Verstöße (Seite startet nach Update ohne weißen Bildschirm)                                                                                                       | [security-review.md](../security-review.md)                 | nicht gemessen |
| 20  | W   | Bedienbarkeit (NFR-10) | Touch-Ziele mindestens 44 × 44 pt, Kontraste, VoiceOver benennt Bedienelemente der Hauptseiten                                                                                                                                         | `apps/web/e2e/a11y.spec.ts` (nur Desktop)                   | nicht gemessen |

## Langzeitprüfung aus T-006

Die Messung aus [T-006](../spikes/T-006-ipad-plattform.md) (Marker in localStorage, IndexedDB, Cache Storage und OPFS, nach 7
Tagen ohne Öffnen und nach dem Löschen der Websitedaten) **liegt nicht vor**; alle Werte dort stehen auf „nicht gemessen“.
Sie ist Voraussetzung für Punkt 17 und für die Aussage, dass Downloads einen längeren Zeitraum ohne Öffnen überstehen (R-01).

| Prüfpunkt aus T-006                               | Ergebnis       |
| ------------------------------------------------- | -------------- |
| Start im Standalone-Modus                         | nicht gemessen |
| `navigator.storage.persist()` wird gewährt        | nicht gemessen |
| `navigator.storage.estimate()` (Belegung / Quote) | nicht gemessen |
| Marker nach 7 Tagen ohne Öffnen                   | nicht gemessen |
| Verhalten nach Löschen der Websitedaten           | nicht gemessen |

## Bewertung gegen die Abnahmekriterien

| Kriterium                                            | Ergebnis                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| Alle Pflichtpunkte (**P**) bestanden                 | nicht gemessen (kein Punkt am Gerät geprüft)                  |
| Offene Punkte als Issues erfasst                     | nicht erledigt (siehe unten; es wurden keine Issues angelegt) |
| Ergebnis der Langzeitprüfung aus T-006 eingearbeitet | nicht möglich (Messung liegt nicht vor)                       |
| Gerätetests der Phasen P2 bis P7 liegen vor          | nein; alle stehen auf „nicht gemessen“                        |

## Offene Punkte

Folgende Punkte sind nach dem Stand dieses Repositories offen und gehören vor dem Release als Issues erfasst (nicht angelegt):

1. Gerätetests P2, P3, P4, P5, P7 sowie T-006 (Langzeit) und diese Liste: alle Punkte durchführen.
2. Leistungsmessung nach [P8-performance.md](P8-performance.md).
3. Erprobung der vier Installationsanleitungen auf frischen Systemen (jeweils die Prüftabelle in der Anleitung).
4. [security-review.md](../security-review.md): S-01 (Fehlerprotokoll von Caddy), S-04 (Dependabot-Alerts, Code Scanning), S-05
   (Ruleset, Standardzweig `main`).
5. Release 1.0.0 erzeugen (Standardzweig `main`, `release-please`), Produktivinstallation aktualisieren, iPad mit 1.0.0 prüfen.

## Protokoll

| Abschnitt                                       | Ergebnis       | Beobachtung |
| ----------------------------------------------- | -------------- | ----------- |
| Einrichtung (1 bis 3)                           | nicht gemessen |             |
| Bibliothek und Reader (4 bis 7)                 | nicht gemessen |             |
| Download, Flug-Szenario, Sync (8 bis 11)        | nicht gemessen |             |
| Übersetzung (12)                                | nicht gemessen |             |
| App-Update (13, 14)                             | nicht gemessen |             |
| Key-Ablauf, Speicher, Datenverlust (15 bis 17)  | nicht gemessen |             |
| Leistung, Sicherheit, Bedienbarkeit (18 bis 20) | nicht gemessen |             |

## Automatisierte Prüfungen (zur Einordnung)

Diese Prüfungen laufen ohne Gerät und ersetzen den Gerätetest nicht: Unit-Tests (`pnpm test`), Typprüfung (`pnpm check`),
Lint (`pnpm lint`), E2E mit WebKit gegen Mock-Kavita (CI, `ci / e2e`), Contract-Tests gegen `openapi.json`, Tests der Caddy-Regeln
(Allowlist, CSP, Regelgleichheit der Varianten). Sie zeigen nicht: das Verhalten von iPadOS (Speicherregeln,
Service-Worker-Lebensdauer), echte Kavita-Server, Zertifikate, Netzwerkzeiten und die Qualität der Übersetzung.
