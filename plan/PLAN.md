# Kavita Offline Reader - Offline-fähige PWA fürs iPad

> Diese Datei wird aus `plan.yaml` erzeugt (`node tools/plan.mjs render`). Änderungen bitte nur in `plan.yaml`.

Selbst gehostete Progressive Web App, die Comics, Manga, PDFs und EPUBs aus einem bestehenden Kavita-Server auf dem iPad offline lesbar macht, Lesefortschritt zurück synchronisiert und im Online-Modus Sprechblasen auf Knopfdruck übersetzt. Weitere Server lassen sich als OPDS-Quellen anbinden. Kein App Store, kein Apple-Entwicklerkonto, kein Mac.

**Leitziel:** Eine App, die auf dem iPad auch offline funktioniert und Lesefortschritt, Gelesen-Status und Lesezeichen über die Kavita-Schnittstelle zurückmeldet, sobald sie wieder online ist. Kavita steht im Mittelpunkt. Alles andere (weitere Formate, Komfort, Übersetzung, OPDS, weitere Server) ordnet sich dem unter: Im Zweifel haben Offline-Lesen und der verlustfreie Rückweg des Lesestands zu Kavita Vorrang.

| Angabe | Wert |
| --- | --- |
| Stand | 2026-11-13 |
| Status | draft |
| Fakten geprüft am | 2026-11-13 |
| Phasen / Aufgaben | 10 / 102 (davon 10 optional) |
| Anforderungen | 86 funktional, 13 nicht-funktional |
| Geschätzter Aufwand | 688 h Pflicht, 125 h optional |
| Längste Abhängigkeitskette | 171 h über 23 Aufgaben |

## Inhalt

- [1 Getroffene Wahl](#1-getroffene-wahl)
- [2 Prüfung des Gemini-Konzepts](#2-prüfung-des-gemini-konzepts)
- [3 Ökosystem-Prüfung Svelte 5](#3-ökosystem-prüfung-svelte-5)
- [4 Architekturentscheidungen](#4-architekturentscheidungen)
- [5 Technologie-Stack](#5-technologie-stack)
- [6 Architektur](#6-architektur)
- [7 Anforderungen](#7-anforderungen)
- [8 Phasen und Aufgaben](#8-phasen-und-aufgaben)
- [9 GitHub](#9-github)
- [10 Bereitstellung](#10-bereitstellung)
- [11 Teststrategie](#11-teststrategie)
- [12 Risiken](#12-risiken)
- [13 Offene Fragen](#13-offene-fragen)
- [14 Glossar und Quellen](#14-glossar-und-quellen)

## 1 Getroffene Wahl

| Thema | Wahl |
| --- | --- |
| Stack | TypeScript + Svelte 5 (React nur, falls das Ökosystem ein Problem wäre - geprüft, ist es nicht; siehe ecosystem_check) |
| Hosting | linux-docker, windows-docker, linux-native, windows-native |
| Inhalte in Version 1 | image, archive, pdf, epub |
| Planformat | YAML + erzeugte Markdown-Ansicht + JSON-Schema |
| Zusatz | QoL-Features einplanen, u. a. Sprechblasen-Übersetzung auf Knopfdruck im Online-Modus; OPDS-Unterstützung (Nachtrag vom 2026-11-13): zunächst nur Kavitas eigener OPDS-Server, Calibre-Web später; Kavita-Leselisten anzeigen, in Reihenfolge lesen und herunterladen (Nachtrag vom 2026-11-13); neun priorisierte Zusatzideen und engere erste Zielversion (siehe first_target und backlog_priorities) |

**Erste Zielversion (v0.3.0, Phasen P0, P1, P2, P3):** Erste Zielversion ist der Stand nach P3: Comics und Manga aus Kavita offline lesen, Leselisten, automatisches Vorausladen, Lesestand samt Sicherung zurück zu Kavita. Alles danach (PDF, EPUB, Komfort, Übersetzung, Härtung, OPDS) ist Ausbau und wird nach backlog_priorities und nach Bedarf gezogen; die Phasenreihenfolge P4 bis P9 ist ein Vorschlag, keine Festlegung.

Prioritäten des Auftraggebers vom 2026-11-13. Abbildung auf den Plan: high = Muss und Teil der ersten Zielversion, mid = Soll, low = Kann in optionaler Aufgabe.

| Idee | Priorität | Phase | Aufgaben |
| --- | --- | --- | --- |
| Immer eins voraus | hoch | P3 | T-313 |
| Sicherung der ausstehenden Lesestände | hoch | P3 | T-314 |
| Reisemodus | mittel | P6 | T-610 |
| Speicherbudget | mittel | P6 | T-611 |
| Zähler am App-Symbol | mittel | P6 | T-612 |
| Namensliste für die Übersetzung | mittel | P7 | T-709 |
| Bewerten am Ende | niedrig | P6 | T-613 |
| Markierungen in EPUBs | niedrig | P6 | T-614 |
| iPhone-Layout | niedrig | P6 | T-615 |

## 2 Prüfung des Gemini-Konzepts

Geprüft wurde der Chat-Auszug mit Gemini. Die dort erwähnte PLAN.md (1.186 Zeilen) lag nicht vor und ist nicht Teil dieser Prüfung. Kavita-Aussagen wurden gegen die openapi.json des Kavita-Repos (Branch develop, Version 0.9.1.22) geprüft, Bibliotheksversionen gegen die npm-Registry am 2026-11-13.

**Gesamturteil:** Die Grundarchitektur trägt (PWA, Same-Origin-Proxy, seitenweiser Abruf, OPFS + IndexedDB, Outbox-Sync). Veraltet oder lückenhaft sind Authentifizierung, die Versionslage des Stacks (SvelteKit 3), die HTTPS-Pflicht, Sicherheit, Tests/CI und die Formate PDF/EPUB.

| ID | Aussage | Urteil | Befund | Folge |
| --- | --- | --- | --- | --- |
| R-01 | Eine PWA läuft per 'Zum Home-Bildschirm' als Vollbild-App auf dem iPad, ohne App Store und ohne 7-Tage-Ablauf. | bestätigt | Zutreffend. Die 7-Tage-Frist betrifft nur per Gratis-Zertifikat signierte native Apps. Web-Apps auf dem Home-Bildschirm erhalten laut WebKit dieselben Speicherquoten wie Safari. Die 2024 angekündigte EU-Einschränkung für Home-Screen-Web-Apps hat Apple vor Auslieferung zurückgenommen; einzelne Übersichtsartikel behaupten noch das Gegenteil. | Auf dem Zielgerät in Phase P0 verifizieren (T-006). |
| R-02 | Kein Mac nötig. | unvollständig | Für Bau und Betrieb stimmt das. Für das Debugging von Safari auf dem iPad ist der Web Inspector aber an einen Mac gebunden. Ohne Mac braucht die App eine eigene Diagnose-Seite und exportierbare Logs. | Diagnose-Seite und Log-Export einplanen (FR-702, T-605). |
| R-03 | Offline über Service Worker + Cache API + IndexedDB/OPFS. | bestätigt | Zutreffend. Präzisierung: Die Cache API hält nur die App-Shell. Inhalte liegen in OPFS, Metadaten in IndexedDB. | Als D-04 und D-09 festgehalten. |
| R-04 | Direkte Anbindung an Kavitas REST-API mit Login. | korrigiert | Seit Kavita v0.8.9 (Januar 2026) authentifizieren sich Fremd-Clients mit benannten Auth Keys im Header x-api-key. JWTs sind dafür nicht mehr nötig, der feste API-Key pro Nutzer wurde entfernt. v0.9.0 hat alle zuvor als veraltet markierten Endpunkte gelöscht. Die OpenAPI-Spezifikation 0.9.1.22 nennt als einziges Security-Schema 'AuthKey' (apiKey im Header x-api-key). Ein Passwort-Login in der App entfällt; das funktioniert damit auch für OIDC-Konten. | Onboarding per Auth Key (D-06, FR-101). Gilt ab Kavita 0.8.9; Mindestversion 0.9.1 festlegen (Q-01). |
| R-05 | Same-Origin: Caddy-Container auf eigener Subdomain reicht /api/* an Kavita durch, dadurch kein CORS. | unvollständig | Richtig und empfehlenswert. Es fehlen zwei Punkte: (1) HTTPS mit einem vom iPad akzeptierten Zertifikat ist harte Voraussetzung, sonst wird kein Service Worker registriert. (2) Der Proxy sollte nur die benötigten API-Präfixe durchlassen, nicht die gesamte Kavita-API inklusive Admin-Endpunkten. | D-05 mit API-Allowlist, NFR-05, T-103. |
| R-06 | Eigene Subdomain = eigenes, sauberes Speicherkontingent. | bestätigt | Quoten gelten pro Origin. Seit Safari 17 bis zu 60 % der Gesamtkapazität pro Origin für Safari und Home-Screen-Web-Apps. Daten sind standardmäßig 'best effort'; navigator.storage.persist() wird heuristisch gewährt, u. a. für Home-Screen-Web-Apps. Gelöscht wird immer die ganze Origin, nie einzelne Dateien. | persist() anfordern, Status anzeigen, Flug-Check (FR-306, FR-307). |
| R-07 | Seitenbilder über Kavitas Page-Image-API statt Archiv-Download; fortsetzbar; gleiche Seitenreihenfolge. | bestätigt | GET /api/Reader/image (chapterId, page, optional extractPdf) existiert in 0.9.1.22. Zusätzlich liefert /api/Reader/chapter-info mit includeDimensions die Maße jeder Seite samt isWide und doublePairs, und extractPdf=true lässt Kavita PDF-Seiten als Bilder ausliefern. Damit passt PDF in dieselbe Pipeline. | D-07; PDF über extractPdf (FR-401). |
| R-08 | iPad 9 hat 3 GB RAM; große Archive im Browser entpacken riskiert WebKit-Abstürze. | bestätigt | Zutreffend (A13, 3 GB). Die Speichergrenze bleibt das zentrale Designkriterium für den Reader. | NFR-02, adaptives Seitenfenster (FR-207). |
| R-09 | Bilddaten in OPFS über Web Worker mit IndexedDB-Fallback, Metadaten in Dexie, navigator.storage.persist(). | bestätigt | Sinnvoll. Synchrone OPFS-Zugriffe (createSyncAccessHandle) gibt es nur in Dedicated Workers. Das konkrete Verhalten auf der iPadOS-Version des Zielgeräts muss gemessen werden. | Spike T-007. |
| R-10 | Safari hat keine Background Sync API; deshalb Outbox mit Abgleich bei Start, Online-Wechsel und Rückkehr in die App. | unvollständig | Zutreffend. Gemini übersieht die zweite Folge: Auch Background Fetch fehlt. Downloads laufen nur, solange die App im Vordergrund ist und das Display an bleibt. | Fortsetzbare Download-Queue, Wake Lock während Downloads, klare Anzeige (FR-303, FR-304). |
| R-11 | Reader: &lt;img> + CSS-Transforms statt Canvas, ±2 Seiten im Speicher, automatische Doppelseiten-Erkennung, Pinch-Zoom, Wischgesten. | bestätigt | Tragfähig. Die Doppelseiten-Erkennung muss nicht im Client geraten werden: Kavita liefert isWide pro Seite. Für Gesten ist keine Bibliothek nötig; die verbreiteten Gesture-Pakete sind seit 2024/2025 ohne Release. | D-12, FR-203, FR-205. |
| R-12 | Tech-Stack: Svelte 5 + SvelteKit (Static/SPA), TypeScript, Vite, vite-plugin-pwa (Workbox), Tailwind v4, Dexie, Caddy. | korrigiert | Richtung stimmt, Versionslage nicht mehr. SvelteKit 3.0 ist am 2026-10-01 erschienen und ändert Grundlegendes: Konfiguration in vite.config statt svelte.config.js, #lib statt $lib, $app/state statt $app/stores, Service Worker unter src/service-worker/ als Modul. Mindestversionen: Node 22.17, TypeScript 6, Vite 8.0.12, Svelte 5.57.1. KI-Codegeneratoren kennen diesen Stand meist nicht und erzeugen SvelteKit-2-Code. | D-03 (SvelteKit 3 mit Rückfallpfad), D-04 (eingebauter Service Worker), AGENTS.md + Svelte-MCP (T-004). |
| R-13 | Konfliktprüfung beim Sync, damit kein neuerer Stand überschrieben wird. | bestätigt | Umsetzbar: ProgressDto enthält lastModifiedUtc; GET /api/Reader/get-progress liefert den Serverstand. | D-11, FR-311. |
| R-14 | Offene Frage: hauptsächlich Comics, Manga oder auch PDFs? | unvollständig | EPUB fehlte ganz. Kavita stellt dafür eine eigene Book-API bereit, die EPUB-Seiten als aufbereitetes HTML liefert (book-info, chapters, book-page, book-resources). Damit ist keine eigene EPUB-Engine nötig, wohl aber ein zweiter Reader-Typ. | D-08, Phase P5. |
| R-15 | (nicht behandelt) Sicherheit, Tests, CI/CD, API-Drift, Update-Verhalten der PWA. | unvollständig | Im Chat-Auszug fehlen: Content Security Policy, sichere Ablage des Auth Keys, Umgang mit nicht vertrauenswürdigem EPUB-HTML, Teststrategie ohne iPad im CI, automatische Erkennung von Kavita-API-Änderungen und ein kontrollierter Update-Ablauf für die installierte App. | NFR-04 bis NFR-08, D-14, D-19, Abschnitt github und test_strategy. |
| R-16 | Native App per Sideloading: Gratis-Zertifikate laufen nach 7 Tagen ab, sonst 99 $/Jahr. | bestätigt | Zutreffend, für dieses Projekt aber ohne Bedeutung, da D-01 die PWA festlegt. | Keine. |

## 3 Ökosystem-Prüfung Svelte 5

**Frage:** Ist das kleinere Svelte-Ökosystem für dieses Projekt ein Problem?

**Ergebnis:** Nein. Alle kritischen Bausteine sind Browser-APIs oder Framework-neutrale Bibliotheken. Die wenigen Svelte-spezifischen Pakete unterstützen Svelte 5 offiziell und wurden in den letzten Wochen veröffentlicht. React brächte bei keinem benötigten Baustein einen Vorteil. Das eigentliche Risiko ist nicht die Größe des Ökosystems, sondern das Alter von SvelteKit 3 (sechs Wochen); dafür gibt es D-03 mit Rückfallpfad und den Spike T-003.

Vorgehen: Jede benötigte Fähigkeit einzeln gegen die npm-Registry geprüft (Version, Peer-Abhängigkeit auf Svelte 5, letztes Release).

| Bedarf | Lösung | Svelte-spezifisch | Status | Hinweis |
| --- | --- | --- | --- | --- |
| Service Worker / Offline-App-Shell | SvelteKit 3 eingebaut (src/service-worker), alternativ @vite-pwa/sveltekit 2.0.2 (unterstützt Kit 3) | ja | ok |  |
| IndexedDB | dexie 4.4.7 (Framework-neutral, liveQuery ist Store-kompatibel) | nein | ok |  |
| OPFS, Storage API, Wake Lock, Pointer Events | Browser-APIs, keine Bibliothek | nein | ok |  |
| Gesten (Wischen, Pinch-Zoom, Doppeltipp) | Eigene Schicht auf Pointer Events (ca. 300 Zeilen) | nein | ok | @use-gesture/vanilla (letztes Release 2024-03) und svelte-gestures (2025-09) sind inaktiv. Betrifft React genauso (@use-gesture/react ist dasselbe Projekt). |
| UI-Komponenten (Dialoge, Menüs, Slider, Tabs) | bits-ui 2.21.0 (peer svelte ^5.33) + shadcn-svelte 1.8.1, Tailwind CSS 4.3.5 | ja | ok |  |
| Virtuelle Listen für große Bibliotheken | virtua 0.54.2 (peer svelte >=5.0), alternativ @tanstack/svelte-virtual 3.13 | ja | ok |  |
| Server-State / Caching von API-Antworten | @tanstack/svelte-query 6.4.1 (peer svelte ^5.25) - optional, Dexie reicht voraussichtlich | ja | ok |  |
| Typisierter Kavita-Client | openapi-typescript 7.13.0 + openapi-fetch 0.17.0 (Framework-neutral) | nein | ok, mit Hinweis | openapi-typescript verlangt TypeScript ^5 als Peer; der Generator läuft deshalb im Paket packages/kavita-api mit eigener TypeScript-5-Abhängigkeit. |
| EPUB-Darstellung | Kavita Book-API liefert HTML; Darstellung mit DOMPurify + Shadow DOM, keine EPUB-Bibliothek | nein | ok |  |
| PDF-Darstellung | Kavita extractPdf=true liefert Seitenbilder; pdf.js (pdfjs-dist 6.5) nur als spätere Option | nein | ok |  |
| OPDS-Kataloge lesen | DOMParser des Browsers für Atom-XML, JSON für OPDS 2.0; keine Bibliothek | nein | ok |  |
| Ganze Dateien aus OPDS verarbeiten (Ausbaustufe) | @zip.js/zip.js 2.25.0 für CBZ (streamend), pdfjs-dist 6.5 für PDF, foliate-js 1.0.1 für EPUB | nein | ok, mit Hinweis | foliate-js wurde zuletzt 2025-04 veröffentlicht, epubjs seit 2023 nicht mehr; die Auswahl trifft der Spike T-909. Alle Kandidaten sind Framework-neutral. |
| Internationalisierung (de/en) | @inlang/paraglide-js 3.2.2 | nein | ok |  |
| Tests | vitest 5.1.0, @testing-library/svelte 5.4.2 (peer svelte ^5), @playwright/test 1.65.0 (WebKit), fake-indexeddb 6.2.8, msw 3.0.5 | ja | ok |  |
| Linting / Typprüfung | eslint 10 + eslint-plugin-svelte 3.24.1, svelte-check 4.7.8, prettier-plugin-svelte 4.1.1, typescript-eslint 8.72 | ja | ok, mit Hinweis | typescript-eslint unterstützt TypeScript &lt;6.1; zusammen mit SvelteKit 3 (verlangt ^6.0) ergibt das die Festlegung auf TypeScript 6.0.x. TypeScript 7 nicht verwenden, bis die Peer-Bereiche es erlauben. |
| KI-gestützte Entwicklung | Offizieller Svelte-MCP-Server (https://mcp.svelte.dev/mcp bzw. @sveltejs/mcp) mit get-documentation und svelte-autofixer | ja | ok | Gleicht den Wissensrückstand der Modelle bei Svelte 5 Runes und SvelteKit 3 aus. |

Wechsel zu React nur, wenn:

- Spike T-003 scheitert sowohl mit SvelteKit 3 als auch mit SvelteKit 2.70 daran, eine offline startende App-Shell auf dem iPad zu liefern.
- Eine zwingend benötigte Bibliothek existiert ausschließlich für React (derzeit keine bekannt).

## 4 Architekturentscheidungen

| ID | Entscheidung | Status | Bestätigt durch |
| --- | --- | --- | --- |
| D-01 | PWA statt nativer iPadOS-App | festgelegt | T-006 |
| D-02 | Frontend in TypeScript mit Svelte 5 (Runes) | festgelegt | T-003 |
| D-03 | SvelteKit 3 als SPA mit adapter-static, Rückfall auf SvelteKit 2.70 | vorläufig | T-003 |
| D-04 | Service Worker: SvelteKit-eigener Mechanismus, nur App-Shell | vorläufig | T-003 |
| D-05 | Same-Origin-Reverse-Proxy (Caddy) mit API-Allowlist | festgelegt | T-009, T-103 |
| D-06 | Authentifizierung mit Kavita Auth Key im Header x-api-key | festgelegt | T-008 |
| D-07 | Inhalte seitenweise über die Kavita-API, PDF über extractPdf | festgelegt | T-008 |
| D-08 | EPUB über Kavitas Book-API statt eigener EPUB-Engine | vorläufig | T-008, T-501 |
| D-09 | Speicher: OPFS für Binärdaten, IndexedDB (Dexie) für Metadaten | vorläufig | T-007 |
| D-10 | Auslieferung an den Reader über Blob-URLs mit begrenztem Fenster | vorläufig | T-007, T-208 |
| D-11 | Synchronisation über Outbox mit zeitstempelbasierter Konfliktregel | festgelegt | T-008, T-306 |
| D-12 | Reader-Rendering mit &lt;img> und CSS-Transforms, eigene Gestenschicht | festgelegt | T-208 |
| D-13 | UI mit Tailwind CSS 4 und Bits UI / shadcn-svelte | festgelegt |  |
| D-14 | Typisierter Kavita-Client aus der OpenAPI-Spezifikation mit Drift-Überwachung | festgelegt | T-104 |
| D-15 | Monorepo mit pnpm-Workspaces | festgelegt |  |
| D-16 | Sprechblasen-Übersetzung über optionalen Sidecar mit Anbieter-Abstraktion | vorläufig | T-701 |
| D-17 | Auslieferung pull-basiert über GitHub Releases und GHCR | festgelegt | T-111 |
| D-18 | Benutzeroberfläche zweisprachig (de, en) | festgelegt |  |
| D-19 | EPUB-HTML wird als nicht vertrauenswürdig behandelt | festgelegt | T-502 |
| D-20 | Quellen-Schnittstelle: Kavita-API und OPDS als gleichrangige Quellentypen | festgelegt | T-113 |
| D-21 | OPDS-Client: Version 1.2 mit Page Streaming zuerst, Zugriff über den eigenen Proxy | vorläufig | T-901 |
| D-22 | Sicherung ausstehender Lesestände von Hand, mit Erinnerung | festgelegt | T-314 |

### D-01 PWA statt nativer iPadOS-App

**Entscheidung:** Die Anwendung wird als installierbare Progressive Web App gebaut.

**Begründung:** Kein Mac, kein Entwicklerkonto, keine ablaufenden Zertifikate, Hosting auf eigener Infrastruktur.

**Verworfene Alternativen:**

- SwiftUI-App per Sideloading: Mac und Xcode nötig; Gratis-Zertifikate laufen nach 7 Tagen ab.
- Capacitor/Flutter-Hülle: Gleiche Signatur- und Verteilungsprobleme wie nativ.

**Folgen:** Kein Hintergrund-Download, kein Background Sync; Speicher unterliegt den WebKit-Regeln.

### D-02 Frontend in TypeScript mit Svelte 5 (Runes)

**Entscheidung:** Svelte 5 im Runes-Modus, durchgängig TypeScript im strict-Modus.

**Begründung:** Kleinstes Bundle und geringster Laufzeit-Overhead auf einem Gerät mit 3 GB RAM. Die Ökosystem-Prüfung (ecosystem_check) hat keinen Baustein gefunden, der unter Svelte fehlt.

**Verworfene Alternativen:**

- React 19: Kein Vorteil bei den benötigten Bausteinen, größeres Bundle. Bleibt Rückfalloption (siehe ecosystem_check.switch_to_react_if).
- Vue 3: Kein projektspezifischer Vorteil.
- C# Blazor WebAssembly: Mehrere MB Runtime, höherer RAM-Bedarf, JavaScript-Interop für alle relevanten Browser-APIs trotzdem nötig.

**Folgen:** Codegeneratoren müssen auf Runes-Syntax festgelegt werden (T-004).

### D-03 SvelteKit 3 als SPA mit adapter-static, Rückfall auf SvelteKit 2.70

**Entscheidung:** SvelteKit 3.2.x mit @sveltejs/adapter-static 4.x im reinen Client-Modus (kein SSR), Versionen exakt per Lockfile festgeschrieben.

**Begründung:** Neues Projekt auf der aktuellen Hauptversion vermeidet eine spätere Migration. Kit 3 bringt typisierte Modul-Service-Worker mit. Kit 2 (npm-Tag version-2, zuletzt 2.70.4 am 2026-11-05) wird weiter gepflegt und dient als Rückfall.

**Verworfene Alternativen:**

- SvelteKit 2.70.x: Wartungszweig; Migration auf 3 wäre absehbar. Rückfall, falls T-003 mit Kit 3 scheitert.
- Svelte 5 + Vite ohne Kit, eigener Router: Routing, Build des Service Workers und statischer Export müssten selbst gebaut werden.

**Folgen:** Kit-3-Konventionen sind verbindlich: Konfiguration im sveltekit()-Plugin in vite.config.ts, #lib statt $lib, $app/state statt $app/stores, $app/env statt $app/environment, Service Worker unter src/service-worker/index.ts. SPA-Fallback und ssr=false gemäß aktueller Dokumentation umsetzen (über Svelte-MCP abrufen, nicht aus dem Gedächtnis).

**Rückfall:** Bei Scheitern von T-003: SvelteKit 2.70.x + @vite-pwa/sveltekit; plan.yaml in T-011 anpassen.

### D-04 Service Worker: SvelteKit-eigener Mechanismus, nur App-Shell

**Entscheidung:** Handgeschriebener Service Worker in src/service-worker/index.ts, der ausschließlich die App-Shell (Build-Dateien aus $app/manifest) vorab cacht und Navigationsanfragen offline mit der SPA-Fallback-Seite beantwortet. Keine Laufzeit-Caches für API-Daten.

**Begründung:** Inhalte werden explizit in OPFS/IndexedDB verwaltet; Workbox-Strategien bringen hier nichts und wären eine weitere, gerade erst an Kit 3 angepasste Abhängigkeit.

**Verworfene Alternativen:**

- @vite-pwa/sveltekit 2.0.x (Workbox): Version 2.0 mit Kit-3-Unterstützung ist vom 2026-11-01; zusätzliche Schicht ohne Nutzen für die Inhalte. Bleibt Alternative.

**Folgen:** Update-Ablauf (neue Version erkennen, Nutzer fragen, skipWaiting) wird selbst implementiert (T-102).

### D-05 Same-Origin-Reverse-Proxy (Caddy) mit API-Allowlist

**Entscheidung:** Ein Caddy-Server liefert die statischen Dateien aus und leitet nur freigegebene Pfade unter /api/ an Kavita weiter. Optional leitet er /translate/ an den Übersetzungsdienst.

**Begründung:** Kein CORS, eigene Origin mit eigener Speicherquote, automatisches TLS, läuft identisch unter Linux und Windows, nativ wie im Container.

**Verworfene Alternativen:**

- Direkter Zugriff auf Kavita mit CORS: Kavita müsste CORS für die Reader-Origin erlauben; Preflights und Header-Probleme.
- App unter einem Unterpfad der Kavita-Domain: Teilt Origin und Speicher mit der Kavita-Weboberfläche; Service-Worker-Scope-Konflikte.
- nginx / IIS: Mehr Konfigurationsaufwand für TLS; Caddy deckt alle vier Hosting-Varianten mit einer Datei ab.

**Folgen:** Allowlist muss gepflegt werden, wenn neue Endpunkte genutzt werden (architecture.proxy.api_allowlist).

### D-06 Authentifizierung mit Kavita Auth Key im Header x-api-key

**Entscheidung:** Der Nutzer erzeugt in Kavita einen benannten Auth Key und trägt ihn einmalig in der App ein. Die App sendet ihn bei jedem API-Aufruf im Header x-api-key. Kein Passwort, kein JWT, kein Key in URLs.

**Begründung:** Offizieller Weg für Fremd-Clients seit Kavita 0.8.9; unabhängig von lokalem Konto oder OIDC; einzeln widerrufbar; Ablaufdatum abfragbar über /api/Plugin/authkey-expires.

**Verworfene Alternativen:**

- Benutzername/Passwort mit JWT und Refresh-Token: Funktioniert nicht mit OIDC-Konten, Token-Erneuerung offline fehleranfällig.
- Proxy setzt den Key serverseitig: Macht die Reader-Seite für jeden mit Netzwerkzugang zur offenen Tür, es sei denn, man baut eine zweite Anmeldung davor.

**Folgen:** Der Key liegt in IndexedDB auf dem Gerät; Schutz über strikte CSP (NFR-04). Bilder müssen per fetch geladen werden, nicht per &lt;img src> auf die API. Gemessen an Kavita 0.9.1.4 (T-008, 2026-11-13): GET /api/Reader/image und /api/Reader/thumbnail liefern mit dem Header allein 400, mit leerem apiKey 401 und mit apiKey im Query 200; Cover (/api/Image/*-cover) und book-resources kommen mit dem Header aus. Der Browser sendet weiterhin nur den Header; Caddy setzt für genau diese beiden Pfade apiKey aus dem Header in den Query zum Upstream (ersetzt einen vom Client mitgesendeten Wert, kein Zugriffsprotokoll). Das ist keine Anmeldung durch den Proxy: ohne gültigen Header weist Kavita die Anfrage ab.

### D-07 Inhalte seitenweise über die Kavita-API, PDF über extractPdf

**Entscheidung:** Bildbasierte Inhalte werden Seite für Seite über GET /api/Reader/image geladen und einzeln gespeichert. PDFs laufen über denselben Weg mit extractPdf=true.

**Begründung:** Kein Entpacken im Browser, seitengenau fortsetzbare Downloads, identische Seitenzählung wie Kavita, eine Pipeline für drei Formate.

**Verworfene Alternativen:**

- Archiv-Download (/api/Download/chapter) und Entpacken per WASM: RAM-Risiko auf dem iPad 9, CBR/RAR-Entpacker nötig, Abbruch = Neustart.
- pdf.js im Client: Hoher RAM-Bedarf, zweite Render-Pipeline. Als spätere Option dokumentiert (T-402).

**Folgen:** PDF-Text ist nicht markierbar; Auflösung der PDF-Seiten bestimmt Kavita.

### D-08 EPUB über Kavitas Book-API statt eigener EPUB-Engine

**Entscheidung:** EPUB-Inhalte werden als von Kavita aufbereitetes HTML geladen (GET /api/Book/{chapterId}/book-page?page=n), Ressourcen über book-resources.

**Begründung:** Seitenzählung und Fortschritt (pageNum + bookScrollId) bleiben mit der Kavita-Weboberfläche kompatibel; keine EPUB-Bibliothek nötig.

**Verworfene Alternativen:**

- Original-EPUB herunterladen und mit foliate-js oder epub.js rendern: Fortschritt ließe sich nicht verlustfrei auf Kavitas Modell abbilden; epub.js ist kaum gepflegt.

**Folgen:** Abhängig vom HTML-Format, das Kavita liefert; wird in T-008 dokumentiert und in T-501 festgeschrieben.

### D-09 Speicher: OPFS für Binärdaten, IndexedDB (Dexie) für Metadaten

**Entscheidung:** Seitenbilder, EPUB-Seiten, Ressourcen und Cover liegen als Dateien im Origin Private File System und werden über einen Dedicated Worker geschrieben und gelesen. Metadaten, Queue, Outbox und Einstellungen liegen in IndexedDB über Dexie 4. Fällt OPFS aus, speichert dieselbe Schnittstelle Blobs in IndexedDB.

**Begründung:** OPFS ist für viele große Dateien schneller und speicherschonender als IndexedDB-Blobs; Dexie liefert Schema-Versionierung und Live-Abfragen.

**Verworfene Alternativen:**

- Alles in IndexedDB: Langsamer bei tausenden Blobs; bleibt als Fallback hinter derselben Schnittstelle.
- Cache API für Seitenbilder: Keine Kontrolle über Teilzustände, keine Größenabfrage pro Kapitel.

**Folgen:** Zwei Speicher müssen konsistent gehalten werden; Integritätsprüfung nötig (FR-313).

### D-10 Auslieferung an den Reader über Blob-URLs mit begrenztem Fenster

**Entscheidung:** Der Seitenlader liefert pro Seite ein Blob (aus OPFS oder per fetch) und erzeugt eine Objekt-URL. Es existieren höchstens so viele Objekt-URLs wie das Seitenfenster groß ist; beim Verlassen des Fensters wird die URL widerrufen.

**Begründung:** Erprobtes Muster, unabhängig vom Service Worker, volle Kontrolle über den Speicher.

**Verworfene Alternativen:**

- Service Worker beantwortet &lt;img src=/api/Reader/image...> aus OPFS und setzt den Auth-Header: OPFS-Zugriff im Service Worker unter WebKit unbestätigt; Ausfall des Service Workers würde den Reader lahmlegen. Wird in T-007 mitgemessen.

**Folgen:** Sorgfältiges Widerrufen der URLs ist Pflicht (Tests in T-202).

### D-11 Synchronisation über Outbox mit zeitstempelbasierter Konfliktregel

**Entscheidung:** Jede Fortschrittsänderung wird zuerst lokal gespeichert und als Outbox-Eintrag vorgemerkt. Die Sync-Engine arbeitet die Outbox ab bei App-Start, beim Ereignis online, bei visibilitychange auf sichtbar, alle 60 Sekunden während die App offen und online ist, und auf Knopfdruck. Vor dem Schreiben wird der Serverstand gelesen: Ist lastModifiedUtc des Servers neuer als der lokale Zeitstempel, gewinnt der Server und der lokale Eintrag wird verworfen; sonst wird der lokale Stand geschrieben.

**Begründung:** Safari kennt keine Background Sync API. Die Regel verhindert, dass ein älterer Offline-Stand einen neueren Stand von einem anderen Gerät überschreibt.

**Verworfene Alternativen:**

- Immer 'weiteste Seite gewinnt': Verhindert bewusstes Zurückblättern und erneutes Lesen.

**Folgen:** Pro Kapitel wird nur der jüngste Outbox-Eintrag gesendet (Zusammenfassen). Gerätezeit wird beim Online-Start gegen den Date-Header des Servers abgeglichen.

### D-12 Reader-Rendering mit &lt;img> und CSS-Transforms, eigene Gestenschicht

**Entscheidung:** Seiten werden als &lt;img>-Elemente dargestellt; Zoom und Verschieben über CSS-Transforms auf einem Container. Gesten werden mit Pointer Events selbst implementiert (touch-action: none, Safari-eigenes Zoomen unterdrückt).

**Begründung:** Umgeht Canvas-Größen- und Speichergrenzen von iOS, nutzt die Bilddekodierung des Browsers; Gesture-Bibliotheken sind inaktiv.

**Verworfene Alternativen:**

- Canvas-Rendering: Flächen- und Speicherlimits unter iOS, doppelter Speicherbedarf.

**Folgen:** Gestenlogik braucht eigene Unit-Tests mit synthetischen Pointer-Sequenzen (T-203).

### D-13 UI mit Tailwind CSS 4 und Bits UI / shadcn-svelte

**Entscheidung:** Tailwind CSS 4 über @tailwindcss/vite; Dialoge, Menüs, Slider und Tabs aus Bits UI, als shadcn-svelte-Komponenten ins Repo kopiert.

**Begründung:** Zugängliche Grundbausteine mit Svelte-5-Unterstützung; kopierter Code bleibt anpassbar und ist keine Laufzeitabhängigkeit mit Eigenleben.

**Verworfene Alternativen:**

- Skeleton oder Flowbite-Svelte: Mehr vorgegebenes Design als nötig.

**Folgen:** Touch-Ziele mindestens 44 x 44 pt (NFR-10).

### D-14 Typisierter Kavita-Client aus der OpenAPI-Spezifikation mit Drift-Überwachung

**Entscheidung:** packages/kavita-api erzeugt Typen mit openapi-typescript aus einer eingecheckten Kopie der Kavita-openapi.json und stellt einen schmalen Client auf openapi-fetch bereit. Ein geplanter Workflow vergleicht wöchentlich mit der aktuellen Spezifikation und öffnet bei Änderungen an genutzten Endpunkten einen Pull Request.

**Begründung:** Kavita hat in 0.8.9 und 0.9.0 Endpunkte geändert und entfernt; Brüche sollen im CI auffallen, nicht im Flugzeug.

**Verworfene Alternativen:**

- Handgeschriebene Typen: Veralten unbemerkt.

**Folgen:** Die Liste architecture.api_contract ist die maßgebliche Aufzählung genutzter Endpunkte.

### D-15 Monorepo mit pnpm-Workspaces

**Entscheidung:** Ein GitHub-Repository mit apps/web, apps/translator, packages/kavita-api, deploy/, plan/, docs/.

**Begründung:** Ein Versionsstand, ein CI, gemeinsame Typen zwischen Web-App und Übersetzungsdienst.

**Verworfene Alternativen:**

- Getrennte Repositories: Mehr Verwaltungsaufwand für ein Ein-Personen-Projekt.

**Folgen:** Workflows nutzen Pfadfilter, damit nicht jeder Job bei jeder Änderung läuft.

### D-16 Sprechblasen-Übersetzung über optionalen Sidecar mit Anbieter-Abstraktion

**Entscheidung:** Ein kleiner Dienst (Node.js, TypeScript, Hono) unter /translate/ nimmt Kapitel-ID, Seitennummer und Zielsprache entgegen, holt das Seitenbild mit dem Auth Key des Aufrufers selbst von Kavita, lässt es von einem bildfähigen Sprachmodell analysieren und liefert Textblöcke mit Position, Originaltext und Übersetzung als JSON. Der erste Adapter spricht die OpenAI-kompatible Chat-Completions-Schnittstelle und funktioniert damit sowohl mit lokalen Servern (z. B. Ollama, LM Studio) als auch mit Cloud-Anbietern. Ergebnisse werden serverseitig auf Platte und im Client in IndexedDB gecacht.

**Begründung:** API-Schlüssel gehören nicht in den Browser. Ein bildfähiges Modell erledigt Texterkennung und Übersetzung in einem Schritt und kommt mit Comic-Schriften besser zurecht als klassische OCR. Die Abstraktion hält die Wahl zwischen lokal und Cloud offen.

**Verworfene Alternativen:**

- OCR und Übersetzung im Browser (WASM): Zu schwer für 3 GB RAM, schwache Ergebnisse bei Comic-Lettering.
- Spezialisierte Pipeline (Textdetektor + Manga-OCR + Übersetzungs-API) in Python: Zweite Sprache, GPU-Bedarf, deutlich mehr Betrieb. Über die Anbieter-Schnittstelle später nachrüstbar.

**Folgen:** Positionsangaben von Sprachmodellen können ungenau sein; deshalb gibt es eine Listenansicht als Rückfall (FR-804). Bei Cloud-Anbietern verlassen Seitenbilder den eigenen Server (NFR-09). Qualität und Anbieterwahl klärt T-701. Hauptweg in der Bedienung ist die einzelne Sprechblase: Die App sendet den Tipp-Punkt, der Dienst schneidet einen Bereich um den Punkt aus und lässt nur die dort liegende Blase übersetzen. Das ist schneller und billiger als die ganze Seite. Ganze Seite und frei markierter Bereich laufen über denselben Endpunkt.

### D-17 Auslieferung pull-basiert über GitHub Releases und GHCR

**Entscheidung:** GitHub Actions baut bei jedem Release ein statisches Archiv (zip und tar.gz) der Web-App sowie Container-Images für linux/amd64 und linux/arm64 in der GitHub Container Registry. Der Server holt neue Versionen selbst ab (docker compose pull bzw. Skript mit gh release download), ausgelöst per Timer oder von Hand.

**Begründung:** GitHub braucht keinen Zugang zum Heimserver; alle vier Hosting-Varianten nutzen dieselben Artefakte.

**Verworfene Alternativen:**

- Push-Deployment per SSH aus GitHub Actions: SSH-Zugang von außen nötig.
- Self-hosted Runner: Dauerhaft laufender Dienst mit Repo-Zugriff auf dem Heimserver; nur für private Repos vertretbar. Optional dokumentiert.

**Folgen:** Bei privatem Repository braucht der Server ein Token mit read:packages bzw. Lesezugriff auf Releases.

### D-18 Benutzeroberfläche zweisprachig (de, en)

**Entscheidung:** Texte über Paraglide JS; Deutsch ist Standard, Englisch zweite Sprache.

**Begründung:** Geringer Mehraufwand, wenn von Anfang an keine Texte fest im Markup stehen.

**Verworfene Alternativen:**

- Nur Deutsch, fest verdrahtet: Nachträgliches Herauslösen ist teurer.

**Folgen:** Lint-Regel gegen feste Texte in Komponenten.

### D-19 EPUB-HTML wird als nicht vertrauenswürdig behandelt

**Entscheidung:** HTML aus der Book-API wird mit DOMPurify bereinigt (keine Skripte, keine Event-Attribute, keine fremden URLs), in einem Shadow DOM dargestellt und durch eine CSP ohne Inline-Skripte abgesichert.

**Begründung:** EPUB-Dateien können beliebiges HTML enthalten; in derselben Origin liegt der Auth Key.

**Verworfene Alternativen:**

- Sandboxed iframe: Erschwert Messung für Paginierung und bookScrollId; bleibt Option, falls Shadow DOM nicht reicht.

**Folgen:** Sanitizer-Konfiguration ist sicherheitsrelevant und bekommt eigene Tests (T-508).

### D-20 Quellen-Schnittstelle: Kavita-API und OPDS als gleichrangige Quellentypen

**Entscheidung:** Bibliothek, Reader, Download-Engine, Speicherverwaltung und Flug-Check sprechen ausschließlich mit einer Schnittstelle ContentSource (Katalog durchsuchen, Einheit beschreiben, Seite holen, Fortschritt lesen und schreiben, Fähigkeiten melden). Die Kavita-API ist die erste Implementierung, OPDS die zweite. Lokale Schlüssel enthalten die Kennung der Quelle.

**Begründung:** OPDS nachträglich in eine auf Kavita-Kennungen verdrahtete App einzubauen, hieße Datenmodell, Reader und Downloads umzubauen. Früh eingeführt kostet die Schnittstelle wenig.

**Verworfene Alternativen:**

- Kavita ebenfalls nur über OPDS anbinden: OPDS liefert keine Seitenmaße und keinen verlässlichen Fortschritts-Abgleich; Kavitas OPDS-Feed verlangt den Schlüssel in der URL. Die native API bleibt für Kavita der bessere Weg.
- OPDS als getrennter App-Teil mit eigenem Reader: Doppelte Reader- und Download-Logik.

**Folgen:** Die Aufgabe T-113 liegt in P1, vor Bibliothek und Reader. Fähigkeits-Angaben der Quelle (progressSync, pageDimensions, search, pageStreaming, fileDownload) steuern, was die Oberfläche anbietet.

### D-21 OPDS-Client: Version 1.2 mit Page Streaming zuerst, Zugriff über den eigenen Proxy

**Entscheidung:** Die App liest OPDS-1.2-Kataloge (Atom-XML) und nutzt zum Lesen die Page Streaming Extension (PSE): Seiten einzeln als Bild, wahlweise mit maxWidth. Damit passen OPDS-Inhalte in die vorhandene Bild-Pipeline samt Offline-Download. Fremde OPDS-Server werden nicht direkt angesprochen, sondern über fest konfigurierte Proxy-Routen /opds/{name}/ in Caddy. Erste und vorerst einzige OPDS-Quelle ist Kavitas eigener OPDS-Server unter /opds/kavita/; Calibre-Web wird später nachgearbeitet (T-912). OPDS 2.0, OPDS Progression und ganze Dateien sind Ausbaustufen.

**Begründung:** Kavitas OPDS-Server bietet Page Streaming nach PSE 1.2 an (laut OpenAPI-Spezifikation), ebenso andere Comic-Server wie Komga. Der Proxy vermeidet CORS, lässt die CSP bei connect-src 'self' und erreicht auch Server, die nur im Heimnetz stehen.

**Verworfene Alternativen:**

- Direkter Zugriff aus dem Browser: OPDS-Server senden in der Regel keine CORS-Header; die CSP müsste für fremde Hosts geöffnet werden.
- Frei eingebbare Server-Adresse mit generischem Proxy: Ein Proxy mit frei wählbarem Ziel ist ein offenes Tor ins Heimnetz. Ziele legt nur der Betreiber fest.
- Ganze Dateien als Standardweg: Braucht Entpacker sowie EPUB- und PDF-Engines im Browser, also genau das Speicherrisiko, das D-07 vermeidet. Als optionale Ausbaustufe geplant (T-909, T-910).

**Folgen:** Kavitas OPDS-Adresse enthält den Auth Key im Pfad. Damit er in keiner vom Browser aufgerufenen Adresse steht, sendet die App ihn wie gewohnt im Header x-api-key; Caddy setzt ihn beim Weiterleiten in den Pfad ein, und der Client entfernt ihn aus allen Links der Feeds. Solange Kavita die einzige OPDS-Quelle ist, bringt P9 keine zusätzlichen Inhalte gegenüber der nativen Anbindung; der Nutzen liegt im erprobten OPDS-Client für spätere Server. Weitere OPDS-Server trägt der Betreiber in OPDS_UPSTREAMS ein, nicht der Nutzer in der App. Für Kavitas OPDS-Quelle wird der Lesestand wie bei der nativen Anbindung über Outbox und /api/Reader/progress an Kavita zurückgemeldet, auch wenn offline gelesen wurde: Die nötigen Kennungen (Bibliothek, Serie, Band, Kapitel) stehen in den Page-Streaming-Links. Der Parameter saveProgress der Bildroute bleibt deshalb aus, damit es nur einen Schreibweg gibt. Nach dem Quelltext (T-901) genügt das nicht: Kavitas Bildroute speichert den Lesestand auch ohne saveProgress, außer bei einem User-Agent "Panels…"; Caddy setzt ihn für diese Route. Kavitas Page-Streaming-Vorlage nennt kein {maxWidth}; die App lädt dort in voller Größe. Beides ist am echten Server nicht gemessen. Bei anderen OPDS-Servern bleibt der Lesestand lokal, solange sie keine OPDS Progression anbieten. Einträge ohne PSE-Link (typisch: EPUB aus Calibre-Web) sind erst mit der Ausbaustufe lesbar.

**Rückfall:** Zeigt T-901, dass die Zielserver PSE nicht brauchbar anbieten, wird T-909/T-910 vom optionalen zum Pflichtumfang von P9.

### D-22 Sicherung ausstehender Lesestände von Hand, mit Erinnerung

**Entscheidung:** Noch nicht an Kavita gemeldete Stände werden auf Wunsch als Datei über das Teilen-Menü gesichert. Die App erinnert daran nach einstellbarer Lesezeit ohne Netz (Minuten) und nach einstellbarer Zahl offline gelesener Kapitel. Eine Sicherung ohne Zutun gibt es nicht.

**Begründung:** Safari auf iPadOS bietet Web-Apps keinen Weg, eine Datei ohne Nutzeraktion außerhalb des eigenen Speichers abzulegen (showSaveFilePicker fehlt), und eine geschlossene Web-App kann weder Zeit messen noch sich melden. Eine zweite Kopie innerhalb des App-Speichers schützt nicht, weil iPadOS immer den ganzen Speicher der Origin löscht.

**Verworfene Alternativen:**

- Automatische Sicherung in eine Datei: Technisch nicht möglich; jede Dateiablage braucht eine Nutzeraktion.
- Erinnerung per Push-Mitteilung bei geschlossener App: Push braucht Netz; mit Netz gleicht die App ohnehin ab.

**Folgen:** Erinnerungen erscheinen nur bei geöffneter App und nur an Stellen, an denen sie nicht stören. Sobald Netz da ist, ersetzt der Abgleich die Sicherung.

## 5 Technologie-Stack

| Sprache | Version | Einsatz | Hinweis |
| --- | --- | --- | --- |
| TypeScript | 6.0.x | apps/web, apps/translator, Werkzeuge | Nicht 7.x: SvelteKit 3 verlangt ^6.0, typescript-eslint &lt;6.1. |
| Svelte-Komponenten (.svelte, Runes) | 5.57.x | apps/web |  |
| PowerShell / Bash | - | deploy/-Skripte |  |

| Laufzeit | Festlegung |
| --- | --- |
| node | >=22.17 (Mindestversion SvelteKit 3); im CI Node 24 LTS |
| package_manager | pnpm (Workspaces), Version über packageManager-Feld festgeschrieben |
| target_browser | Safari / WebKit auf iPadOS (Zielgerät iPad 9. Generation); Desktop-Browser zum Entwickeln |

| Paket | Geprüfte Version | Bereich | Zweck |
| --- | --- | --- | --- |
| svelte | 5.57.3 | web | UI-Framework |
| @sveltejs/kit | 3.2.0 | web | Routing, Build, Service-Worker-Build |
| @sveltejs/adapter-static | 4.0.1 | web | Statischer Export mit SPA-Fallback |
| vite | 8.3.8 | web | Build-Werkzeug |
| tailwindcss | 4.3.5 | web | Styling (mit @tailwindcss/vite) |
| bits-ui | 2.21.0 | web | Zugängliche Headless-Komponenten |
| shadcn-svelte | 1.8.1 | web-dev | CLI zum Kopieren von Komponenten |
| dexie | 4.4.7 | web | IndexedDB-Schicht |
| virtua | 0.54.2 | web | Virtuelle Listen |
| dompurify | 3.4.17 | web | Bereinigung von EPUB-HTML |
| @inlang/paraglide-js | 3.2.2 | web | Übersetzungen der Oberfläche |
| valibot | 1.5.0 | web, translator | Laufzeit-Validierung von Antworten und Einstellungen |
| openapi-typescript | 7.13.0 | kavita-api-dev | Typgenerierung aus openapi.json |
| openapi-fetch | 0.17.0 | kavita-api | Typisierter fetch-Client |
| hono | 4.13.18 | translator | HTTP-Framework des Übersetzungsdienstes |
| @hono/node-server | 2.1.8 | translator | Node-Adapter für Hono im Übersetzungsdienst |
| sharp | 0.35.5 | translator | Seitenbilder zuschneiden und verkleinern, bevor sie an das Modell gehen |
| vitest | 5.1.0 | dev | Unit- und Komponententests |
| @testing-library/svelte | 5.4.2 | dev | Komponententests |
| @playwright/test | 1.65.0 | dev | End-to-End-Tests mit WebKit |
| fake-indexeddb | 6.2.8 | dev | IndexedDB in Unit-Tests |
| eslint | 10.x | dev | Linting (mit eslint-plugin-svelte 3.24, typescript-eslint 8.72) |
| svelte-check | 4.7.8 | dev | Typprüfung der Komponenten |
| prettier | 3.10.1 | dev | Formatierung (mit prettier-plugin-svelte 4.1) |

| Infrastruktur | Version | Zweck |
| --- | --- | --- |
| Caddy | 2.x | Statische Auslieferung, Reverse Proxy, automatisches TLS |
| Docker / Docker Compose | aktuell | Container-Varianten unter Linux und Windows |
| Kavita | >=0.9.1 | Bestehender Medienserver (wird nicht verändert) |

### Verzeichnisstruktur

| Pfad | Zweck |
| --- | --- |
| `apps/web/` | SvelteKit-App (PWA) |
| `apps/web/src/service-worker/` | Service Worker (App-Shell) |
| `apps/web/src/lib/storage/` | Storage-Worker, OPFS, Dexie-Schema |
| `apps/web/src/lib/reader/` | Seitenplan, Seitenlader, Gesten, Viewer |
| `apps/web/src/lib/epub/` | EPUB-Abruf, Sanitizer, Renderer |
| `apps/web/src/lib/sources/` | ContentSource-Schnittstelle, Kavita- und OPDS-Implementierung |
| `apps/web/src/lib/opds/` | OPDS-Parser, PSE, URL-Umschreibung |
| `apps/web/src/lib/sync/` | Outbox, Sync-Engine |
| `apps/web/src/lib/downloads/` | Download-Engine und Regeln |
| `apps/web/src/lib/translate/` | Client der Übersetzungsfunktion |
| `apps/web/e2e/` | Playwright-Tests |
| `apps/translator/` | Übersetzungsdienst (optional) |
| `packages/kavita-api/` | Eingecheckte openapi.json, generierte Typen, Client |
| `packages/mock-kavita/` | Mock-Server mit Testdaten für CI und Entwicklung |
| `packages/mock-opds/` | Mock-OPDS-Server mit Beispiel-Feeds |
| `deploy/docker/` | Dockerfiles, compose.yaml, Caddyfile |
| `deploy/native-linux/` | systemd-Units, Installations- und Update-Skript |
| `deploy/native-windows/` | PowerShell-Skripte, Dienst-Einrichtung |
| `plan/` | plan.yaml, plan.schema.json, PLAN.md, tools/ |
| `docs/adr/` | Ausformulierte Architekturentscheidungen |
| `docs/device-tests/` | Checklisten und Protokolle der Gerätetests |
| `.github/` | Workflows, Issue-Vorlagen, Dependabot, CODEOWNERS |
| `AGENTS.md` | Verbindliche Regeln für KI-Agenten und Codegeneratoren |

## 6 Architektur

Der Browser auf dem iPad lädt eine statische SvelteKit-App von einer eigenen HTTPS-Origin. Ein Service Worker hält die App-Shell offline verfügbar. Alle Kavita-Zugriffe gehen über denselben Host unter /api/ durch Caddy an den Kavita-Server. Inhalte werden seitenweise in OPFS abgelegt, Metadaten und Warteschlangen in IndexedDB. Ein optionaler Dienst unter /translate/ übersetzt Seiten im Online-Modus. Weitere Server werden als OPDS-Quellen über feste Routen unter /opds/ eingebunden.

```mermaid
flowchart LR
  subgraph iPad
    APP["Web-App (SvelteKit)"]
    SW["Service Worker (App-Shell)"]
    WK["Storage-Worker"]
    OPFS[("OPFS: Seiten, EPUB, Cover")]
    IDB[("IndexedDB: Metadaten, Queue, Outbox")]
    APP --- SW
    APP --> WK --> OPFS
    APP --> IDB
  end
  subgraph Server
    CADDY["Caddy: TLS, statische Dateien, Proxy"]
    KAVITA["Kavita"]
    TR["Übersetzungsdienst (optional)"]
    OPDS["OPDS-Server (optional)"]
  end
  LLM["Modell-Anbieter (lokal oder Cloud)"]
  APP -- "HTTPS /api/ mit x-api-key" --> CADDY --> KAVITA
  APP -- "HTTPS /translate/" --> CADDY
  CADDY --> TR
  TR --> KAVITA
  TR --> LLM
  APP -- "HTTPS /opds/" --> CADDY
  CADDY --> OPDS
```

| Komponente | Technik | Aufgaben |
| --- | --- | --- |
| Web-App (PWA) | SvelteKit 3, Svelte 5, TypeScript | Oberfläche; Reader für Bild, PDF, EPUB; Download-Verwaltung; Synchronisation; Übersetzungs-Overlay |
| Service Worker | SvelteKit src/service-worker | App-Shell vorab cachen; Navigation offline beantworten; Update-Signal an die App |
| Storage-Worker | Dedicated Worker, OPFS (createSyncAccessHandle) | Dateien schreiben, lesen, löschen; Belegung ermitteln; IndexedDB-Fallback |
| Caddy | Caddy 2 | TLS; Statische Dateien mit Cache-Regeln und Sicherheits-Headern; Proxy /api/ (Allowlist); Proxy /translate/ (optional); Proxy /opds/{name}/ zu fest konfigurierten Zielen (optional) |
| Kavita | bestehend | Bibliothek, Seitenbilder, EPUB-HTML, Fortschritt |
| OPDS-Server (optional) | zunächst Kavitas OPDS-Server; später z. B. Calibre-Web | Kataloge als OPDS-Feed; Seitenbilder über PSE; Dateien zum Download |
| Übersetzungsdienst (optional) | Node.js, Hono, TypeScript | Seite von Kavita holen; Bildfähiges Modell aufrufen; Ergebnis validieren und cachen; Ratenbegrenzung |
| Modell-Anbieter | OpenAI-kompatible Schnittstelle, lokal oder Cloud | Texterkennung und Übersetzung |

### Proxy

| Pfad | Ziel | Hinweis |
| --- | --- | --- |
| `/api/*` | KAVITA_UPSTREAM | nur Pfade aus api_allowlist, alles andere 404; Zeitlimit für die Antwort mindestens 180 s (Kaltstart beim PDF-Entpacken, gemessen: > 60 s) |
| `/api/Reader/image und /api/Reader/thumbnail` | KAVITA_UPSTREAM mit zusätzlichem Query-Parameter apiKey=&lt;Wert des Headers x-api-key> | Kavita 0.9.1.4 verlangt den Parameter (T-008); Caddy setzt ihn serverseitig ein, ersetzt einen vom Client gesendeten Wert und schreibt kein Zugriffsprotokoll (log_skip) |
| `/translate/*` | TRANSLATOR_UPSTREAM | nur wenn der Dienst aktiviert ist |
| `/opds/index.json` | erzeugte Liste der konfigurierten Quellen | Namen und Anzeigenamen, keine internen Adressen |
| `/opds/kavita/*` | KAVITA_UPSTREAM/api/Opds/&lt;Auth Key aus Header x-api-key>/ | nur wenn OPDS_KAVITA=on; der Schlüssel wird serverseitig aus dem Header in den Pfad gesetzt |
| `/opds/{name}/*` | Eintrag aus OPDS_UPSTREAMS | nur konfigurierte Namen, alles andere 404 |
| `/*` | statische Dateien | unbekannte Pfade liefern die SPA-Fallback-Seite |

Freigegebene API-Präfixe: `/api/Health`, `/api/Plugin/`, `/api/Server/server-info-slim`, `/api/Account/refresh-account`, `/api/Library/libraries`, `/api/Series/`, `/api/Search/`, `/api/Image/`, `/api/Reader/`, `/api/Book/`, `/api/Download/`, `/api/Collection`, `/api/Rating/`, `/api/Annotation`, `/api/ReadingList`, `/api/want-to-read`

Caddy vergleicht Pfade unter Beachtung der Groß-/Kleinschreibung; der Client verwendet exakt die Schreibweise der openapi.json. Die Liste enthält nur Gruppen, aus denen die App mindestens einen Endpunkt aufruft, mit einer Ausnahme (T-804, Test packages/kavita-api/src/allowlist.test.ts gleicht sie mit dem Quelltext ab): Rating/ und Annotation stehen im Vertrag als optionale Endpunkte (A-47 bis A-52), die der Validator (plan:validate) in der Liste verlangt, die App ruft sie aber noch nicht auf. Wer diese Funktionen nicht bauen will, nimmt A-47 bis A-52 aus dem Vertrag und die beiden Gruppen aus der Liste und aus allen Caddyfiles. Volume, Chapter und reading-profile wurden in T-804 entfernt (nicht im Vertrag, nicht genutzt).

| Cache-Regel für | Header |
| --- | --- |
| /_app/immutable/* | `Cache-Control: public, max-age=31536000, immutable` |
| Service-Worker-Datei, Fallback-HTML, manifest.webmanifest | `Cache-Control: no-cache` |

Sicherheits-Header:

- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
- `Strict-Transport-Security: max-age=31536000`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`

SvelteKit schreibt ein kleines Inline-Startskript in die Fallback-Seite. Es wird über die CSP-Konfiguration von SvelteKit per Hash zugelassen (Meta-Tag in der Seite); der Header von Caddy darf dem nicht widersprechen. Praktisch heißt das: script-src wird von SvelteKit erzeugt, Caddy setzt die übrigen Direktiven, insbesondere frame-ancestors. Die endgültige Aufteilung legt T-103 fest und prüft sie im E2E-Lauf.

### Konfiguration

| Variable | Beispiel | Genutzt von | Bedeutung |
| --- | --- | --- | --- |
| `READER_DOMAIN` | reader.example.org | reverse-proxy | Öffentlicher Hostname der App |
| `KAVITA_UPSTREAM` | http://kavita:5000 | reverse-proxy, translator | Interne Adresse des Kavita-Servers |
| `TLS_MODE` | acme-http \| acme-dns \| internal \| off | reverse-proxy | Art der Zertifikatsbeschaffung; off nur hinter einem vorgeschalteten TLS-Proxy |
| `ACME_EMAIL` | admin@example.org | reverse-proxy | Kontaktadresse für Let's Encrypt |
| `TRANSLATOR_UPSTREAM` | http://translator:8787 | reverse-proxy | Interne Adresse des Übersetzungsdienstes; leer = Funktion aus |
| `OPDS_KAVITA` | on \| off | reverse-proxy | Kavitas eigenen OPDS-Server als Quelle unter /opds/kavita/ freigeben |
| `OPDS_UPSTREAMS` | calibre=http://calibre-web:8083 | reverse-proxy | Weitere OPDS-Server als name=Adresse (später, z. B. Calibre-Web); leer = keine weiteren |
| `TRANSLATOR_PROVIDER` | openai-compatible | translator | Adapter |
| `TRANSLATOR_BASE_URL` | http://ollama:11434/v1 | translator | Basis-URL des Modell-Anbieters |
| `TRANSLATOR_MODEL` | &lt;bildfähiges Modell> | translator | Modellname |
| `TRANSLATOR_API_KEY` | (Secret) | translator | Schlüssel des Anbieters; bei lokalem Server leer |
| `TRANSLATOR_DAILY_LIMIT` | 300 | translator | Maximale Seiten pro Tag und Auth Key |
| `TRANSLATOR_CACHE_DIR` | /data/cache | translator | Verzeichnis für den Ergebnis-Cache |

### Genutzte Kavita-Endpunkte

Geprüft gegen: Kavita openapi.json, Branch develop, Version 0.9.1.22, abgerufen 2026-11-13. Authentifizierung: Header x-api-key: &lt;Auth Key> bei jedem Aufruf.

| ID | Methode | Pfad | Parameter | Zweck |
| --- | --- | --- | --- | --- |
| A-01 | GET | `/api/Health` |  | Erreichbarkeit prüfen |
| A-02 | GET | `/api/Plugin/authkey-expires` |  | Key prüfen, Ablaufdatum lesen |
| A-03 | GET | `/api/Server/server-info-slim` |  | Kavita-Version für Kompatibilitätsprüfung |
| A-04 | GET | `/api/Account/refresh-account` |  | Benutzername und Einstellungen |
| A-05 | GET | `/api/Library/libraries` |  | Bibliotheken auflisten |
| A-06 | POST | `/api/Series/v2` | PageNumber, PageSize; Body SeriesFilterV2Dto | Serien einer Bibliothek, paginiert |
| A-07 | POST | `/api/Series/on-deck` | PageNumber, PageSize, libraryId | Weiterlesen |
| A-08 | POST | `/api/Series/recently-added-v2` | PageNumber, PageSize | Zuletzt hinzugefügt |
| A-09 | GET | `/api/Series/{seriesId}` |  | Serie |
| A-10 | GET | `/api/Series/series-detail` | seriesId | Aufbereitete Detailansicht |
| A-11 | GET | `/api/Series/volumes` | seriesId | Bände mit Kapiteln und Fortschritt |
| A-12 | GET | `/api/Search/search` | queryString | Suche |
| A-13 | GET | `/api/Image/series-cover` | seriesId | Cover Serie |
| A-14 | GET | `/api/Image/volume-cover` | volumeId | Cover Band |
| A-15 | GET | `/api/Image/chapter-cover` | chapterId | Cover Kapitel |
| A-16 | GET | `/api/Reader/chapter-info` | chapterId, extractPdf, includeDimensions | Seitenzahl, Format, Seitenmaße, isWide |
| A-17 | GET | `/api/Reader/image` | chapterId, page, extractPdf | Seitenbild (Bild, Archiv, PDF) |
| A-18 | GET | `/api/Reader/thumbnail` | chapterId, pageNum | Vorschaubild für den Scrubber |
| A-19 | GET | `/api/Reader/get-progress` | chapterId | Serverstand samt lastModifiedUtc |
| A-20 | POST | `/api/Reader/progress` | Body ProgressDto {libraryId, seriesId, volumeId, chapterId, pageNum, bookScrollId} | Fortschritt speichern |
| A-21 | GET | `/api/Reader/continue-point` | seriesId | Kapitel zum Weiterlesen |
| A-22 | GET | `/api/Reader/next-chapter` | seriesId, volumeId, currentChapterId | Nächstes Kapitel |
| A-23 | GET | `/api/Reader/prev-chapter` | seriesId, volumeId, currentChapterId | Vorheriges Kapitel |
| A-24 | POST | `/api/Reader/mark-chapter-read` | Body MarkChapterReadDto | Kapitel als gelesen markieren |
| A-25 | POST | `/api/Reader/bookmark` | Body BookmarkDto | Lesezeichen setzen |
| A-26 | POST | `/api/Reader/unbookmark` | Body BookmarkDto | Lesezeichen entfernen |
| A-27 | GET | `/api/Reader/chapter-bookmarks` | chapterId | Lesezeichen eines Kapitels |
| A-28 | GET | `/api/Book/{chapterId}/book-info` |  | EPUB: Titel, Seitenzahl |
| A-29 | GET | `/api/Book/{chapterId}/chapters` |  | EPUB: Inhaltsverzeichnis |
| A-30 | GET | `/api/Book/{chapterId}/book-page` | page | EPUB: aufbereitetes HTML einer Seite |
| A-31 | GET | `/api/Book/{chapterId}/book-resources` | file | EPUB: Bilder, Schriften, Stylesheets |
| A-32 | GET | `/api/Download/chapter-size` | chapterId | Größenabschätzung |
| A-33 | GET | `/api/Download/volume-size` | volumeId | Größenabschätzung |
| A-34 | GET | `/api/Download/series-size` | seriesId | Größenabschätzung |
| A-35 | GET | `/api/Collection` |  | Sammlungen (optional) |
| A-36 | POST | `/api/ReadingList/lists` | PageNumber, PageSize, includePromoted, sortByLastModified | Leselisten des Nutzers, paginiert |
| A-37 | GET | `/api/ReadingList` | readingListId | Einzelne Leseliste |
| A-38 | GET | `/api/ReadingList/items` | readingListId | Einträge in Listenreihenfolge mit Serie, Band, Kapitel und Fortschritt |
| A-39 | GET | `/api/ReadingList/next-chapter` | currentChapterId, readingListId | Nächster Eintrag der Leseliste |
| A-40 | GET | `/api/ReadingList/prev-chapter` | currentChapterId, readingListId | Vorheriger Eintrag der Leseliste |
| A-41 | GET | `/api/Image/readinglist-cover` | readingListId | Cover der Leseliste |
| A-42 | GET | `/api/Download/readinglist-size` | readingListId | Größenabschätzung einer Leseliste |
| A-43 | POST | `/api/ReadingList/create` | Body CreateReadingListDto | Leseliste anlegen (Bearbeiten, optional) |
| A-44 | POST | `/api/ReadingList/update-by-chapter` | Body UpdateReadingListByChapterDto | Kapitel zur Leseliste hinzufügen (Bearbeiten, optional) |
| A-45 | POST | `/api/ReadingList/update-position` | Body UpdateReadingListPosition | Eintrag verschieben (Bearbeiten, optional) |
| A-46 | POST | `/api/ReadingList/delete-item` | Body UpdateReadingListPosition | Eintrag entfernen (Bearbeiten, optional) |
| A-47 | POST | `/api/Rating/series` | Body UpdateRatingDto | Serie bewerten (optional) |
| A-48 | POST | `/api/Rating/chapter` | Body UpdateRatingDto | Kapitel bewerten (optional) |
| A-49 | GET | `/api/Annotation/all` | chapterId | EPUB-Markierungen eines Kapitels (optional) |
| A-50 | POST | `/api/Annotation/create` | Body AnnotationDto | EPUB-Markierung anlegen (optional) |
| A-51 | POST | `/api/Annotation/update` | Body AnnotationDto | EPUB-Markierung ändern (optional) |
| A-52 | DELETE | `/api/Annotation` | annotationId | EPUB-Markierung löschen (optional) |
| A-53 | POST | `/api/Reader/mark-read` | Body MarkReadDto {seriesId} | Serie als gelesen markieren (T-606) |
| A-54 | POST | `/api/Reader/mark-unread` | Body MarkReadDto {seriesId} | Serie als ungelesen markieren (T-606) |
| A-55 | POST | `/api/Reader/mark-volume-read` | Body MarkVolumeReadDto {seriesId, volumeId} | Band als gelesen markieren (T-606) |
| A-56 | POST | `/api/Reader/mark-volume-unread` | Body MarkVolumeReadDto {seriesId, volumeId} | Band als ungelesen markieren (T-606) |
| A-57 | POST | `/api/Reader/mark-multiple-unread` | Body MarkVolumesReadDto {seriesId, volumeIds, chapterIds} | Einzelne Kapitel als ungelesen markieren (T-606) |
| A-58 | GET | `/api/Series/series-by-collection` | collectionId, PageNumber, PageSize | Serien einer Sammlung, paginiert (T-606, FR-107) |
| A-59 | POST | `/api/want-to-read/v2` | PageNumber, PageSize; Body SeriesFilterV2Dto | Merkliste (Want to read), paginiert (T-606, FR-107) |

Im Spike T-008 zu bestätigen:

- Seitenbild-Abruf funktioniert allein mit Header x-api-key (ohne apiKey-Query). GEMESSEN (T-008, Kavita 0.9.1.4, 2026-11-13): NEIN. /api/Reader/image und /api/Reader/thumbnail liefern nur mit Header 400 (application/problem+json), mit leerem apiKey 401, mit apiKey im Query 200 (image/jpeg bzw. image/png). /api/Image/series-cover, volume-cover, chapter-cover, readinglist-cover und /api/Book/{id}/book-resources kommen mit dem Header aus (200). Lösung: Caddy setzt apiKey für Reader/image und Reader/thumbnail aus dem Header ein (architecture.proxy.routes).
- Zeitlimit: Der erste Abruf eines PDFs (410 Seiten) lieferte nach 60 s ein 504 des vorgeschalteten nginx (Kavita entpackt serverseitig). Betrieb: proxy_read_timeout für /api/Reader/ mindestens 180 s; die Download-Engine braucht ein passendes Zeitlimit und Wiederholung beim ersten Seitenabruf eines PDFs.
- Form von chapter-info mit includeDimensions (gemessen, Archiv mit 45 Seiten): pageDimensions mit einem Eintrag je Seite, nullbasiert (pageNumber 0 bis 44; Beispiel 1988x3057, isWide false; 3 Seiten isWide true); doublePairs ist ein Objekt {"0": Zahl, …, "44": Zahl}, kein Array. Weitere gemessene Formen: authkey-expires {expiresAt}, server-info-slim kavitaVersion 0.9.1.4, get-progress {volumeId, chapterId, pageNum, seriesId, libraryId, bookScrollId (null), lastModifiedUtc}.
- pageNum-Semantik: ab welchem Wert Kavita ein Kapitel als gelesen wertet. Quelltextbefund: nullbasierte Seite; gelesen bei pagesRead >= Seitenzahl (Web-Reader meldet auf der letzten Seite Seitenzahl); Server begrenzt auf 0..Seitenzahl; lastModifiedUtc setzt der Server selbst, gleicher Wert erneut gesendet ändert nichts. Am Server bestätigen.
- Struktur des book-page-HTML und Form der Ressourcen-URLs. GEMESSEN (T-008, Kavita 0.9.1.4, EPUB mit 19 Seiten): book-page liefert ROHES HTML als Text, nicht als JSON-String (Quelltext von develop sagte JSON-String). Eingebettete Stylesheets sind auf .book-content begrenzt (z. B. .book-content .calibre), nicht auf .reading-section; der Wrapper in T-503 setzt beide Klassen (reading-section book-content). Ressourcen-URLs: //&lt;host>/api/book/&lt;chapterId>/book-resources?apiKey=&lt;Image-only-Schlüssel>&file=... (protokollrelativ, kleingeschriebener Pfad, eingebetteter Schlüssel); sie stehen in src/href und auch in @font-face { src: url(...) } innerhalb von &lt;style>. book-resources mit nur Header: 200. book-info und chapters: 200. Beim Speichern Schlüssel und Host entfernen und alle Ressourcen, auch in CSS, umschreiben (T-501, T-502).
- Format von bookScrollId, wie es die Kavita-Weboberfläche schreibt und liest. Quelltextbefund: XPath des ersten sichtbaren Elements, vor dem Speichern vom Gerüst-Präfix befreit (descopeBookReaderXpath), beim Laden wieder aufgesetzt; beginnt er mit id( bleibt er unverändert.
- Bildformate, die /api/Reader/image liefert (JPEG, PNG, WebP, AVIF, JXL) und ob das Zielgerät alle darstellt.

### OPDS

Geprüft gegen: OPDS 1.2, OPDS-PSE 1.2, OPDS Progression 1.0 (Entwurf), Kavita openapi.json 0.9.1.22 (Pfade unter /api/Opds/{apiKey}/) und Kavita-Wiki; abgerufen 2026-11-13. OPDS 1.2: Atom-XML mit Navigations- und Akquisitions-Feeds; Blättern über link rel=next. OPDS 2.0: JSON (Ausbaustufe).

Referenzserver: Kavitas eigener OPDS-Server (Q-09). Einstieg: /api/Opds/{apiKey}; Seitenbilder: /api/Opds/{apiKey}/image mit libraryId, seriesId, volumeId, chapterId, pageNumber, saveProgress.

| Link-Relation | Verwendung |
| --- | --- |
| `start, subsection, next, previous` | Navigation und Blättern |
| `search (OpenSearch-Beschreibung)` | Suche |
| `http://opds-spec.org/image, http://opds-spec.org/image/thumbnail` | Cover und Vorschaubild |
| `http://vaemendis.net/opds-pse/stream` | Seitenweises Lesen; href ist eine Vorlage mit {pageNumber} (nullbasiert) und optional {maxWidth}; Attribute pse:count, pse:lastRead, pse:lastReadDate |
| `http://opds-spec.org/acquisition (und Unterarten)` | Ganze Datei; Ausbaustufe T-910 |
| `http://opds-spec.org/progression` | Fortschritt lesen (GET) und schreiben (PUT), wenn der Server es anbietet; Ausbaustufe T-908 |

Im Spike T-901 zu bestätigen:

- Zählweise von pse:lastRead je Server (die Spezifikation zählt Seiten ab 0, lastRead ab 1).
- Welche Server {maxWidth} auswerten und welche Bildformate sie liefern.
- Authentifizierung je Server (Basic, Schlüssel im Header) und Verhalten bei 401.
- Ob Links in den Feeds relativ, absolut oder auf andere Hosts zeigen; sie müssen auf die Proxy-Route umgeschrieben werden.
- Kavita: Form der Links in den Feeds (enthalten den Auth Key im Pfad) und zuverlässiges Entfernen des Schlüssel-Segments im Client.
- Kavita: Die Page-Streaming-Links enthalten libraryId, seriesId, volumeId und chapterId, sodass der Lesestand über die native Schnittstelle zurückgemeldet werden kann.
- Kavita: Ohne saveProgress schreibt die Bildroute keinen Lesestand (wichtig für Herunterladen und Vorladen).
- Kavita: ob der Feed pse:lastRead liefert und wie der Eintrag 'Continue From' aufgebaut ist.
- Caddy: Einsetzen des Header-Werts in den Pfad beim Weiterleiten, ohne dass der Schlüssel im Zugriffsprotokoll landet.

### Datenmodell

IndexedDB 'reader' über Dexie; Schema-Version beginnt bei 1; jede Änderung als Dexie-Migration

Ab T-113 sind alle Kennungen, die Inhalte bezeichnen (Bibliothek, Serie, Band, Kapitel und alles, was daran hängt), Zeichenketten der Form &lt;Quelle>:&lt;Kennung der Quelle>, z. B. kavita:1234 oder komga:0A1B2C. Die Feldnamen der Tabellen bleiben unverändert; OPFS-Pfade verwenden die Kennung mit ersetztem Doppelpunkt.

| Tabelle | Schlüssel | Felder | Indizes |
| --- | --- | --- | --- |
| auth | `id` | id='default', authKey, username, kavitaVersion, keyExpiresAt, validatedAt |  |
| sources | `id` | id, kind(kavita\|opds), name, proxyPrefix, catalogPath, authKind(authkey\|basic\|none), credential, capabilities, addedAt |  |
| catalogCache | `[sourceId+url]` | sourceId, url, feed, fetchedAt | sourceId |
| settings | `key` | key, value |  |
| libraries | `id` | id, name, type, fetchedAt |  |
| series | `id` | id, libraryId, name, format, pages, pagesRead, coverKey, fetchedAt | libraryId, name |
| volumes | `id` | id, seriesId, number, name, fetchedAt | seriesId |
| chapters | `id` | id, volumeId, seriesId, libraryId, number, title, pages, format, fetchedAt | volumeId, seriesId |
| readingLists | `id` | id, title, summary, itemCount, promoted, coverKey, fetchedAt |  |
| readingListItems | `[readingListId+order]` | readingListId, order, itemId, chapterId, volumeId, seriesId, libraryId, seriesName, title, pagesTotal | readingListId, chapterId |
| downloads | `chapterId` | chapterId, seriesId, volumeId, libraryId, kind(image\|pdf\|epub), state(queued\|running\|paused\|complete\|error), unitsTotal, unitsDone, bytes, createdAt, completedAt, lastReadAt, pinned, origin(manual\|rule\|list\|ahead\|trip), error | state, seriesId |
| pages | `[chapterId+page]` | chapterId, page, path, bytes, mime, width, height, isWide | chapterId |
| epubResources | `[chapterId+file]` | chapterId, file, path, bytes, mime | chapterId |
| progress | `chapterId` | chapterId, seriesId, volumeId, libraryId, pageNum, bookScrollId, updatedAtLocal, serverLastModifiedUtc, dirty |  |
| outbox | `++id` | id, kind(progress\|mark-read\|bookmark\|unbookmark\|rating\|annotation), chapterId, payload, createdAt, attempts, nextAttemptAt, lastError | kind, chapterId, nextAttemptAt |
| readerPrefs | `scope` | scope('global'\|'library:&lt;id>'\|'series:&lt;id>'\|'list:&lt;id>'), prefs |  |
| downloadRules | `++id` | id, seriesId oder readingListId, keepNextUnread, deleteAfterRead, enabled |  |
| translations | `[chapterId+page+targetLang]` | chapterId, page, targetLang, blocks (wachsen mit jeder übersetzten Blase), fullPage, provider, model, createdAt | chapterId |
| glossaries | `[seriesId+targetLang]` | seriesId, targetLang, entries[{source, target}], updatedAt |  |
| log | `++id` | id, ts, level, area, message, context | ts |

| OPFS-Pfad | Inhalt |
| --- | --- |
| `/v1/chapters/{chapterId}/p/{page}.bin` | Seitenbild unverändert, wie von Kavita geliefert |
| `/v1/chapters/{chapterId}/epub/pages/{page}.html` | EPUB-Seite (rohes HTML), ohne eingebetteten Image-only-Schlüssel und Host, Ressourcen auf lokale Pfade umgeschrieben (auch in &lt;style>/@font-face), sonst unbereinigt gespeichert, bei Anzeige bereinigt |
| `/v1/chapters/{chapterId}/epub/res/{hash}` | EPUB-Ressource; hash = SHA-1 des Ressourcennamens |
| `/v1/covers/{art}-{id}.bin` | Cover |
| `/v1/thumbs/{chapterId}/{page}.bin` | Vorschaubilder (optional) |

### Abläufe

**F-01 Onboarding**

1. Nutzer öffnet die App, sieht die Anleitung zum Erzeugen eines Auth Keys in Kavita.
2. Nutzer fügt den Key ein; App ruft A-02 und A-03 auf.
3. Bei Erfolg: Key, Benutzername, Version und Ablaufdatum speichern; navigator.storage.persist() anfordern.
4. Läuft die App im Browser-Tab, Hinweis 'Zum Home-Bildschirm' anzeigen.

**F-02 Kapitel herunterladen (Bild/PDF)**

1. A-16 mit includeDimensions (bei PDF extractPdf=true) laden und Seitenliste anlegen.
2. Download-Eintrag mit unitsTotal anlegen, Zustand queued.
3. Engine lädt bis zu 3 Seiten parallel über A-17, schreibt jede über den Storage-Worker nach OPFS und trägt sie in pages ein.
4. Nach jeder Seite unitsDone erhöhen; Abbruch jederzeit möglich, Fortsetzung überspringt vorhandene Seiten.
5. Bei Vollständigkeit Zustand complete; Cover und Kapitel-Metadaten sind lokal vorhanden.

**F-03 Offline lesen und später synchronisieren**

1. Reader fordert Seite n beim Seitenlader an; dieser liest zuerst aus OPFS, sonst aus dem Netz.
2. Seitenwechsel schreibt progress lokal (dirty) und legt bzw. ersetzt den Outbox-Eintrag des Kapitels.
3. Sync-Trigger feuert; pro Kapitel A-19 lesen und Konfliktregel aus D-11 anwenden.
4. Bei 'lokal gewinnt' A-20 senden, Eintrag löschen, serverLastModifiedUtc aktualisieren.
5. Bei 'Server gewinnt' lokalen Stand ersetzen, Eintrag löschen, Hinweis im Sync-Protokoll.
6. Fehler: attempts erhöhen, nextAttemptAt mit exponentiellem Backoff setzen; 401 stoppt den Sync und fordert einen neuen Key an.

**F-04 Seite übersetzen**

1. Nutzer schaltet den Übersetzungsmodus ein und tippt auf eine Sprechblase (oder drückt lange darauf); alternativ wählt er im Menü 'ganze Seite' oder 'Bereich markieren'.
2. App prüft die translations-Tabelle: Liegt für diese Stelle schon ein Block vor, wird er sofort angezeigt.
3. Sonst und online: POST /translate/v1/page mit chapterId, page, targetLang, mode (point, region oder page), dem Punkt bzw. Bereich, der Namensliste der Serie und Header x-api-key.
4. Dienst holt das Seitenbild über A-17 mit demselben Key (prüft so die Berechtigung), fragt seinen Cache, ruft sonst den Anbieter auf.
5. Dienst validiert die Antwort gegen das Schema, cacht und liefert Blöcke mit normierten Koordinaten.
6. App speichert das Ergebnis und zeichnet das Overlay; Tippen auf einen Block wechselt zwischen Übersetzung und Original.

**F-05 App-Update**

1. Neuer Service Worker wird installiert und wartet.
2. App zeigt 'Neue Version verfügbar'; Nutzer bestätigt, wenn kein Download läuft.
3. Service Worker übernimmt, Seite lädt neu; Dexie-Migrationen laufen beim Start.

**F-06 OPDS-Quelle nutzen**

1. Betreiber setzt OPDS_KAVITA=on (später weitere Server in OPDS_UPSTREAMS); Caddy stellt die Route /opds/{name}/ und den Eintrag in /opds/index.json bereit.
2. App liest /opds/index.json und bietet die Quelle in den Einstellungen an; für Kavita nutzt sie den vorhandenen Auth Key, bei anderen Servern gibt der Nutzer Zugangsdaten ein.
3. App lädt den Startkatalog über die Proxy-Route, wandelt den Feed in das interne Katalogmodell und schreibt alle Links auf die Proxy-Route um.
4. Nutzer navigiert bis zu einem Eintrag; hat er einen PSE-Link, öffnet der Bild-Reader und lädt Seiten über die href-Vorlage mit passender maxWidth.
5. Download reiht den Eintrag in die vorhandene Warteschlange ein; Seiten landen wie bei Kavita in OPFS.
6. Der Lesestand wird lokal gespeichert und für Kavita über die Outbox an /api/Reader/progress zurückgemeldet, sobald die App online ist; Quellen ohne Abgleich überspringt die Sync-Engine.

**F-07 Leseliste herunterladen und offline in Reihenfolge lesen**

1. App lädt die Leseliste (A-37) und ihre Einträge (A-38) und spiegelt beides in readingLists und readingListItems.
2. Nutzer tippt auf 'Liste herunterladen'; die App zeigt die geschätzte Größe (A-42) und reiht alle fehlenden Einträge in Listenreihenfolge in die Download-Warteschlange ein.
3. Nutzer öffnet einen Eintrag aus der Liste; der Reader merkt sich die Leseliste als Lesekontext.
4. Am Ende eines Eintrags bestimmt der Lesekontext den nächsten: online über A-39, offline aus readingListItems; es geht auch über Seriengrenzen hinweg weiter.
5. Der Lesestand jedes Eintrags läuft wie gewohnt über die Outbox zurück an Kavita; die Fortschrittsanzeige der Liste wird danach aktualisiert.

**F-08 Immer eins voraus**

1. Beim Lesen online prüft die App bei jedem Seitenwechsel, ob etwa 80 % des aktuellen Elements erreicht sind.
2. Ist das Vorausladen für diese Serie oder Leseliste an, bestimmt der Lesekontext das nächste Element.
3. Fehlt es lokal, reicht der freie Speicher und ist die App online, reiht sie es mit Herkunft 'ahead' in die Warteschlange ein.
4. Automatisch geladene Elemente werden nach dem Lesen und Abgleich als Erste wieder aufgeräumt.

**F-09 Ausstehende Lesestände sichern**

1. Die App zählt Lesezeit ohne Netz und offline gelesene Kapitel seit der letzten Sicherung bzw. dem letzten Abgleich.
2. Ist eine eingestellte Schwelle überschritten, fragt sie am Kapitelende, beim Verlassen des Readers oder beim Öffnen der App nach.
3. Bei Zustimmung erzeugt sie eine Datei mit Outbox und offenen Leseständen (ohne Auth Key) und öffnet das Teilen-Menü.
4. Einspielen liest die Datei, führt die Stände pro Kapitel nach Zeitstempel zusammen und stellt die Outbox wieder her.
5. Nach erfolgreichem Abgleich mit Kavita beginnen beide Zähler neu.

### Schnittstelle des Übersetzungsdienstes

| Methode | Pfad | Anfrage | Antwort | Fehler |
| --- | --- | --- | --- | --- |
| GET | `/translate/v1/capabilities` |  | { enabled, provider, model, targetLanguages[], dailyLimit, remainingToday } |  |
| POST | `/translate/v1/page` | { chapterId:int, page:int, targetLang:string, mode:'point'\|'region'\|'page', point?:{x,y} (0..1), region?:{x,y,w,h} (0..1), glossary?:[{source,target}], sourceLang?:string, extractPdf?:bool, force?:bool } | { page:{width,height}, blocks:[{ id, bbox:{x,y,w,h} (0..1, relativ zur Seite), kind:'speech'\|'caption'\|'sfx'\|'other', original, translated, confidence? }], provider, model, cached:bool } | 401 Key ungültig; 404 Seite nicht gefunden; 422 Antwort des Modells nicht verwertbar; 429 Tageslimit erreicht; 503 Anbieter nicht erreichbar |

mode=point: Der Dienst schneidet einen Bereich um den Punkt aus und liefert genau den Block, der den Punkt enthält oder ihm am nächsten liegt. mode=region: alle Blöcke im Bereich. mode=page: alle Blöcke der Seite. Koordinaten der Antwort beziehen sich immer auf die ganze Seite.

### Sicherheit

- Auth Key nur in IndexedDB, nie in URLs, Logs oder Fehlermeldungen.
- Strikte CSP ohne Inline-Skripte; keine Fremd-Hosts.
- EPUB-HTML wird bereinigt und im Shadow DOM dargestellt (D-19).
- Proxy lässt nur die Pfade der Allowlist zu Kavita durch.
- Übersetzungsdienst akzeptiert nur Anfragen mit gültigem Kavita-Key und begrenzt die Anzahl pro Tag.
- Secrets (TRANSLATOR_API_KEY, Registry-Token) nur in Umgebungsvariablen bzw. GitHub-Secrets, nie im Repository.
- OPDS: Der Proxy kennt nur Kavita (OPDS_KAVITA) und die in OPDS_UPSTREAMS eingetragenen Ziele; es gibt keinen Weg, ein frei gewähltes Ziel anzusprechen.
- Kavitas OPDS-Adresse trägt den Auth Key im Pfad: Der Browser sendet ihn nur im Header, Caddy setzt ihn ein, der Client entfernt ihn aus Feed-Links, das Zugriffsprotokoll von Caddy zeichnet ihn nicht auf.
- OPDS-Zugangsdaten werden wie der Auth Key behandelt: nur in IndexedDB, nur im Authorization-Header, nie in URLs oder Logs.
- Texte aus OPDS-Feeds (Titel, Beschreibungen) werden als Text eingesetzt, nie als HTML.

## 7 Anforderungen

### Verbindung

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-101 | Muss | Einrichtung mit Auth Key | Die App fragt beim ersten Start einen Kavita Auth Key ab, prüft ihn und speichert ihn lokal. | Ein gültiger Key führt zur Startseite; ein ungültiger zeigt eine verständliche Fehlermeldung. / Die Einrichtungsseite erklärt in drei Schritten, wo der Key in Kavita erzeugt wird. / Der Key erscheint nach dem Speichern nirgends im Klartext. | T-106 |
| FR-102 | Muss | Server- und Key-Prüfung | Die App prüft Erreichbarkeit, Kavita-Version und Ablaufdatum des Keys. | Bei Kavita &lt; 0.9.1 erscheint ein Hinweis auf die Mindestversion. / 14 Tage vor Ablauf des Keys erscheint ein Hinweis; nach Ablauf führt die App zur Einrichtung. | T-106 |

### Bibliothek

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-103 | Muss | Bibliothek durchsuchen | Bibliotheken, Serien, Bände und Kapitel werden mit Covern angezeigt. | Eine Bibliothek mit 2.000 Serien scrollt flüssig (virtuelle Liste, seitenweises Nachladen). / Kapitel zeigen Fortschritt und Download-Zustand. | T-107 |
| FR-104 | Muss | Startseite | Zeigt Weiterlesen, zuletzt hinzugefügt und heruntergeladene Inhalte. | Offline zeigt die Startseite ausschließlich heruntergeladene Inhalte und den letzten Lesestand. | T-108 |
| FR-105 | Soll | Suche | Online-Suche über Kavita; offline Suche in den lokal bekannten Serien. | Suchergebnisse erscheinen während der Eingabe mit Entprellung. | T-109 |
| FR-106 | Muss | Offline-Navigation | Einmal geladene Metadaten und Cover heruntergeladener Inhalte bleiben offline nutzbar. | Im Flugmodus sind alle heruntergeladenen Kapitel über Bibliothek > Serie > Band erreichbar. / Ein Filter 'nur heruntergeladen' ist offline automatisch aktiv. | T-110 |
| FR-107 | Kann | Sammlungen und Merkliste | Anzeige von Kavita-Sammlungen und 'Want to read'. Leselisten sind eigene Anforderungen (FR-109 bis FR-112). | Jede Liste lässt sich öffnen und führt zu den Serien bzw. Kapiteln. | T-606 |
| FR-109 | Muss | Leselisten anzeigen | Kavita-Leselisten erscheinen als eigener Bereich: Listen mit Cover und Anzahl der Einträge, darin die Einträge in Listenreihenfolge über Serien hinweg. | Eigene und für den Nutzer freigegebene Leselisten erscheinen. / Jeder Eintrag zeigt Serie, Band oder Kapitel, Lesefortschritt und Download-Zustand. / Einmal geladene Leselisten sind offline aufrufbar. | T-114 |
| FR-112 | Kann | Leselisten bearbeiten | Online: Liste anlegen, Kapitel hinzufügen, Einträge verschieben und entfernen. | Änderungen sind danach in Kavita sichtbar. / Offline sind die Bearbeitungsfunktionen ausgeblendet. | T-609 |

### App und Betrieb

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-108 | Muss | Installation auf dem Home-Bildschirm | Manifest, Icons und Apple-Meta-Angaben für eine Vollbild-App; Hinweis zur Installation. | Nach 'Zum Home-Bildschirm' startet die App ohne Browser-Leisten. / Im Browser-Tab erscheint ein ausblendbarer Installationshinweis. | T-003, T-102 |
| FR-620 | Kann | iPhone-Layout | Schmales Layout für das iPhone: Navigation, Bibliothek, Reader und Einstellungen sind auf kleinen Bildschirmen bedienbar. | Alle Hauptabläufe (Einrichtung, Lesen, Herunterladen, Abgleich) funktionieren auf einem iPhone im Hochformat. | T-615 |
| FR-701 | Muss | Update-Hinweis | Liegt eine neue Version vor, fragt die App nach und lädt neu. | Ein Update unterbricht keinen laufenden Download ohne Rückfrage. / Heruntergeladene Inhalte bleiben nach einem Update erhalten. | T-102 |
| FR-702 | Muss | Diagnose | Eine Seite zeigt Version, Service-Worker-Zustand, Speicherstatus, Kontingent, Kavita-Version, Gerätedaten und die letzten Log-Einträge; Export als Datei. | Der Export enthält keinen Auth Key. | T-605 |
| FR-703 | Muss | Abmelden und Zurücksetzen | Key entfernen oder wechseln; auf Wunsch alle lokalen Daten löschen. | Vor dem Löschen warnt die App, falls die Outbox nicht leer ist. | T-106 |

### Bild-Reader

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-110 | Muss | In Listenreihenfolge lesen | Wird ein Eintrag aus einer Leseliste geöffnet, folgen vor und zurück der Reihenfolge der Liste statt der Serie; gilt für Comics, PDF und EPUB. | Am Ende eines Eintrags öffnet Weiterblättern den nächsten Eintrag der Liste, auch wenn er zu einer anderen Serie gehört. / 'Weiterlesen' in einer Liste springt zum ersten nicht fertig gelesenen Eintrag. / Offline wird nur zu heruntergeladenen Einträgen gewechselt; fehlt der nächste, erscheint ein Hinweis. | T-209, T-312 |
| FR-201 | Muss | Seitenweise Anzeige | Einzelseiten werden bildschirmfüllend angezeigt und per Wischen oder Tippen gewechselt. | Der Wechsel zu einer vorgeladenen Seite dauert unter 100 ms. | T-204 |
| FR-202 | Muss | Leserichtungen | Links-nach-rechts, rechts-nach-links, vertikales Blättern und durchgehendes Scrollen (Webtoon). | Bibliotheken vom Typ Manga starten standardmäßig rechts-nach-links. / Die Richtung lässt sich im Reader umstellen und wird pro Serie gemerkt. | T-204, T-205 |
| FR-203 | Muss | Doppelseiten | Im Querformat zwei Seiten nebeneinander; breite Seiten (isWide) stehen allein. | Eine als breit gemeldete Seite wird nie mit einer Nachbarseite kombiniert. / Die Paarbildung berücksichtigt die Leserichtung. | T-201, T-204 |
| FR-204 | Muss | Anpassungsmodi | Einpassen in Höhe, Breite, ganz sichtbar oder Originalgröße. | Der Modus bleibt beim Seitenwechsel und beim Drehen des Geräts erhalten. | T-204 |
| FR-205 | Muss | Gesten | Wischen, konfigurierbare Tippzonen, Pinch-Zoom, Doppeltipp-Zoom, Verschieben im Zoom. | Safari-eigenes Zoomen und Zurück-Wischen stören den Reader nicht. / Im gezoomten Zustand blättert Wischen erst am Seitenrand. | T-203 |
| FR-206 | Muss | Reader-Menü | Tippen in die Mitte blendet Titel, Seitenregler, Kapitelnavigation und Einstellungen ein. | Der Seitenregler springt zu jeder Seite; die Seitenzahl ist sichtbar. | T-206 |
| FR-207 | Muss | Begrenztes Seitenfenster | Nur die aktuelle Seite und wenige Nachbarn sind dekodiert im Speicher; die Fenstergröße passt sich der Seitengröße an. | 500 Seiten am Stück blättern führt auf dem iPad 9 zu keinem Neuladen der App. / Zu keinem Zeitpunkt existieren mehr Objekt-URLs als das Fenster groß ist. | T-202 |
| FR-208 | Muss | Kapitelwechsel | Am Ende eines Kapitels geht es ins nächste, am Anfang ins vorherige; offline anhand lokaler Metadaten. | Offline wird nur in heruntergeladene Kapitel gewechselt; sonst erscheint ein Hinweis. | T-207, T-305 |
| FR-209 | Muss | Fortschritt und Fortsetzen | Der Lesestand wird gespeichert und beim Öffnen wiederhergestellt. | Nach Schließen und erneutem Öffnen steht der Reader auf derselben Seite. / Ein auf dem iPad erreichter Stand ist nach dem Sync in der Kavita-Weboberfläche sichtbar. | T-207 |
| FR-210 | Soll | Tastatur | Pfeiltasten, Leertaste, Pos1/Ende für angeschlossene Tastaturen. | Alle Blätterfunktionen sind ohne Touch bedienbar. | T-206 |

### Offline

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-111 | Muss | Leseliste herunterladen | Eine Leseliste lässt sich als Ganzes oder ab dem aktuellen Eintrag zum Offline-Lesen vormerken. | Ein Tipp reiht alle noch fehlenden Einträge in Listenreihenfolge in die Warteschlange ein. / Vor dem Start zeigt die App die geschätzte Größe und den freien Platz. / Im Flugmodus ist die Liste in Reihenfolge lesbar; der Lesestand jedes Eintrags steht nach dem Abgleich in Kavita. | T-312 |
| FR-301 | Muss | Herunterladen | Kapitel, Bände und ganze Serien lassen sich zum Offline-Lesen vormerken. | Ein Tipp auf das Download-Symbol reiht alle zugehörigen Kapitel ein. | T-303 |
| FR-302 | Muss | Download-Warteschlange | Sichtbare Warteschlange mit Fortschritt, Pause, Fortsetzen, Wiederholen, Abbrechen. | Ein unterbrochener Download setzt bei der ersten fehlenden Seite fort. / Fehler einzelner Seiten werden bis zu fünfmal mit wachsendem Abstand wiederholt. | T-302, T-303 |
| FR-303 | Muss | Downloads überstehen Unterbrechungen | Die Warteschlange bleibt über App-Neustarts erhalten; die App erklärt, dass Downloads nur im Vordergrund laufen. | Nach Beenden und Neustart der App läuft die Warteschlange weiter. / Beim Wechsel in den Hintergrund pausiert die Engine sauber und setzt bei Rückkehr fort. | T-302, T-304 |
| FR-304 | Soll | Display wach halten beim Download | Während aktiver Downloads verhindert die App die Bildschirmsperre, sofern das Gerät es erlaubt. | Die Funktion ist abschaltbar und zeigt an, ob sie aktiv ist. | T-304 |
| FR-305 | Muss | Offline lesen | Heruntergeladene Inhalte sind ohne Netz vollständig lesbar. | Im Flugmodus startet die App vom Home-Bildschirm und öffnet ein heruntergeladenes Kapitel. | T-305 |
| FR-306 | Muss | Speicherverwaltung | Anzeige von Belegung und Kontingent, Status des dauerhaften Speichers, Löschen nach Serie, Band, Kapitel. | Die Belegung pro Serie wird angezeigt. / Löschen entfernt Dateien und Datenbankeinträge gemeinsam. | T-308 |
| FR-307 | Muss | Flug-Check | Eine Prüfung vor der Reise: App-Shell im Cache, Speicher dauerhaft, Downloads vollständig und unversehrt, Outbox leer, Key gültig. | Jeder Prüfpunkt zeigt Bestanden oder einen konkreten Lösungsweg. | T-310 |
| FR-308 | Soll | Größenabschätzung | Vor dem Einreihen zeigt die App die voraussichtliche Größe und den freien Platz. | Übersteigt die Schätzung den freien Platz, warnt die App vor dem Start. | T-303 |
| FR-313 | Muss | Integritätsprüfung | Die App erkennt, wenn gespeicherte Dateien fehlen (z. B. nach Löschung durch das System), und bietet Reparatur an. | Fehlen Dateien eines als vollständig markierten Kapitels, wird es als unvollständig markiert und neu eingereiht. | T-309 |
| FR-314 | Muss | Immer eins voraus | Beim Online-Lesen lädt die App das nächste Element automatisch herunter, sobald etwa 80 % des aktuellen gelesen sind. Gilt überall, wo das nächste Element feststeht: in Serien und in Leselisten. | Standardmäßig eingeschaltet; die Voreinstellung steht in den Einstellungen. / Im Reader-Untermenü lässt es sich für die gerade gelesene Serie oder Leseliste aus- und einschalten, ohne den Reader zu verlassen. / Ohne Netz, bei zu wenig freiem Speicher oder wenn das nächste Element schon vorhanden ist, wird nichts geladen. / Automatisch geladene Elemente sind als solche erkennbar. | T-313 |

### Synchronisation

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-309 | Muss | Fortschritt offline erfassen | Lesestände werden offline lokal gespeichert und zum Senden vorgemerkt. | Pro Kapitel existiert höchstens ein offener Eintrag mit dem jüngsten Stand. | T-306 |
| FR-310 | Muss | Automatischer Abgleich | Abgleich bei Start, bei Rückkehr des Netzes, beim Zurückwechseln in die App, periodisch und auf Knopfdruck. | Nach Rückkehr des Netzes ist die Outbox ohne Zutun innerhalb von 60 Sekunden leer. | T-306 |
| FR-311 | Muss | Konfliktregel | Ein neuerer Serverstand wird nie durch einen älteren lokalen Stand überschrieben. | Testfall: offline bis Seite 10 gelesen, danach auf anderem Gerät bis Seite 50; nach dem Sync steht überall Seite 50. / Testfall: Server Seite 50 (alt), danach offline zurück auf Seite 5; nach dem Sync steht überall Seite 5. | T-306 |
| FR-312 | Soll | Sync-Anzeige | Ein Symbol zeigt offline, ausstehend, läuft, aktuell oder Fehler; ein Protokoll listet die letzten Vorgänge. | Ein Tipp auf das Symbol startet den Abgleich und zeigt das Ergebnis. | T-307 |
| FR-315 | Muss | Sicherung der ausstehenden Lesestände | Noch nicht an Kavita gemeldete Lesestände, Markierungen und Lesezeichen lassen sich als Datei sichern und wieder einspielen. Die App erinnert daran, einstellbar nach Lesezeit ohne Netz in Minuten und nach Zahl der offline gelesenen Kapitel. | Sichern öffnet das Teilen-Menü mit einer Datei, die sich in 'Dateien' oder einer anderen App ablegen lässt; sie enthält keinen Auth Key. / Einspielen führt die Stände zusammen; pro Kapitel gewinnt der jüngere Stand, nichts wird doppelt gesendet. / Beide Schwellen sind einstellbar und einzeln abschaltbar. / Erinnerungen erscheinen nur am Kapitelende, beim Verlassen des Readers und beim Öffnen der App, nie mitten auf einer Seite. / Nach erfolgreichem Abgleich mit Kavita beginnt die Zählung neu. | T-314 |

### PDF

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-401 | Muss | PDF lesen | PDF-Kapitel werden als Seitenbilder gelesen und heruntergeladen (extractPdf). | Ein PDF verhält sich im Reader wie ein Comic, inklusive Offline-Lesen und Fortschritt. | T-401, T-402 |
| FR-402 | Soll | PDF-Voreinstellungen | PDFs starten mit Einpassen in die Breite und Einzelseite. | Die Voreinstellung greift nur, solange für die Serie nichts anderes gespeichert ist. | T-401 |

### EPUB

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-501 | Muss | EPUB lesen | EPUB-Bücher werden über Kavitas Book-API angezeigt. | Text, Bilder, Schriften und Formatierungen des Buchs werden dargestellt. | T-502, T-503 |
| FR-502 | Muss | Inhaltsverzeichnis | Das Inhaltsverzeichnis lässt sich einblenden; Einträge und interne Links springen an die richtige Stelle. | Ein Sprung über das Inhaltsverzeichnis landet am Kapitelanfang. | T-505 |
| FR-503 | Muss | Typografie | Schriftgröße, Schriftart, Zeilenhöhe, Ränder und Farbschema (hell, sepia, dunkel) sind einstellbar. | Änderungen wirken sofort und bleiben gespeichert. | T-504 |
| FR-504 | Muss | Layout | Blättern in Spalten oder durchgehendes Scrollen. | Im Blättermodus wird kein Text abgeschnitten; Drehen des Geräts behält die Lesestelle. | T-503 |
| FR-505 | Muss | EPUB-Fortschritt | Seite und Position innerhalb der Seite werden so gespeichert, dass Kavitas Weboberfläche an derselben Stelle fortsetzt und umgekehrt. | Eine im Reader erreichte Stelle wird in Kavita beim Öffnen des Buchs getroffen (Abweichung höchstens ein Absatz). | T-501, T-506 |
| FR-506 | Muss | EPUB offline | Alle Seiten und Ressourcen eines Buchs werden heruntergeladen. | Im Flugmodus ist das Buch vollständig mit Bildern und Schriften lesbar. | T-507 |
| FR-507 | Muss | Sichere Darstellung | EPUB-Inhalte können keine Skripte ausführen und keine fremden Adressen laden. | Ein Test-EPUB mit Skript, Event-Attribut und externem Bild löst keine Ausführung und keine Fremdanfrage aus. | T-502, T-508 |
| FR-619 | Kann | Markierungen in EPUBs | Textstellen markieren, mit Notiz versehen und mit Kavitas Annotationen abgleichen; offline über die Outbox. | Eine im Reader angelegte Markierung erscheint nach dem Abgleich in Kavita an derselben Stelle und umgekehrt. | T-614 |

### Komfort (QoL)

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-601 | Soll | Einstellungen pro Serie und Bibliothek | Reader-Einstellungen werden global, pro Bibliothek und pro Serie gemerkt; die genaueste Ebene gewinnt. | Eine für eine Serie geänderte Leserichtung gilt beim nächsten Öffnen nur für diese Serie. | T-601 |
| FR-602 | Soll | Download-Regeln | Pro Serie oder Leseliste: die nächsten N ungelesenen Kapitel bzw. Einträge automatisch bereithalten. | Nach dem Auslesen eines Kapitels wird online das nächste fehlende eingereiht. | T-602 |
| FR-603 | Soll | Gelesenes automatisch löschen | Optional werden vollständig gelesene und synchronisierte Kapitel gelöscht, sofern nicht angepinnt. | Ein Kapitel mit offenem Outbox-Eintrag wird nie automatisch gelöscht. | T-602 |
| FR-604 | Soll | Seitenvorschau | Der Seitenregler zeigt ein Vorschaubild der Zielseite. | Offline stammen Vorschaubilder aus den gespeicherten Seiten. | T-603 |
| FR-605 | Kann | Lesezeichen | Seiten lassen sich als Lesezeichen in Kavita speichern; offline über die Outbox. | Ein gesetztes Lesezeichen erscheint nach dem Sync in Kavita. | T-603 |
| FR-606 | Soll | Anzeigefilter | Abdunkeln unter die Systemhelligkeit, Sepia, wählbare Hintergrundfarbe. | Filter wirken ohne spürbare Verzögerung beim Blättern. | T-604 |
| FR-607 | Soll | Display wach halten beim Lesen | Optional bleibt der Bildschirm im Reader an. | Die Sperre wird beim Verlassen des Readers wieder freigegeben. | T-604 |
| FR-608 | Soll | Kapitelende | Am Kapitelende erscheint eine Zwischenseite mit nächstem Kapitel, dessen Verfügbarkeit und Download-Knopf. | Weiterwischen auf der Zwischenseite öffnet das nächste Kapitel. | T-604 |
| FR-609 | Soll | Doppelseiten-Feinheiten | Titelseite einzeln, Versatz der Paarbildung umschaltbar, breite Seiten im Hochformat wahlweise teilen. | Der Versatz lässt sich mit einem Tipp umschalten und wird pro Serie gemerkt. | T-201, T-604 |
| FR-610 | Muss | Erscheinungsbild und Sprache | Helles und dunkles Design nach Systemeinstellung oder Wahl; Oberfläche auf Deutsch und Englisch. | Kein Text der Oberfläche ist fest im Markup verdrahtet. | T-101, T-608 |
| FR-611 | Soll | Gelesen-Status ändern | Kapitel, Bände und Serien als gelesen oder ungelesen markieren; offline über die Outbox. | Die Markierung ist nach dem Sync in Kavita sichtbar. | T-606 |
| FR-612 | Kann | Ränder automatisch beschneiden | Weiße oder schwarze Seitenränder werden erkannt und ausgeblendet. | Die Erkennung läuft außerhalb des Hauptthreads und verzögert das Blättern nicht. | T-607 |
| FR-613 | Kann | Kavita-Leseprofile übernehmen | Voreinstellungen aus Kavitas Reading Profiles als Startwerte übernehmen. | Leserichtung und Layout einer Serie entsprechen beim ersten Öffnen dem Kavita-Profil. | T-607 |
| FR-614 | Kann | Einstellungen sichern | Einstellungen und Regeln als Datei exportieren und importieren (ohne Auth Key). | Ein Export lässt sich auf einem frisch eingerichteten Gerät einspielen. | T-607 |
| FR-615 | Soll | Reisemodus | Der Nutzer gibt die Dauer der Reise an; die App schlägt aus 'Weiterlesen' und den Leselisten vor, was sie herunterlädt, passend zum freien Speicher, und bereitet alles mit einem Tipp vor. | Der Vorschlag nennt je Eintrag die geschätzte Größe und die Summe gegenüber dem freien Platz. / Einträge lassen sich vor dem Start ab- und hinzuwählen. / Nach dem Herunterladen läuft der Flug-Check automatisch. | T-610 |
| FR-616 | Soll | Speicherbudget | Der Nutzer legt eine Obergrenze für heruntergeladene Inhalte fest; wird sie überschritten, räumt die App selbst auf. | Zuerst werden automatisch geladene, gelesene und synchronisierte Inhalte entfernt, die am längsten nicht geöffnet wurden. / Angepinnte Inhalte und Inhalte mit ausstehendem Lesestand werden nie automatisch entfernt. / Reicht das Aufräumen nicht, hält die Warteschlange an und meldet es. | T-611 |
| FR-617 | Soll | Zähler am App-Symbol | Das App-Symbol zeigt die Zahl der Lesestände, die noch auf den Abgleich warten. | Die App fragt die dafür nötige Mitteilungs-Erlaubnis erst nach einer Erklärung und nur auf Wunsch an. / Ohne Erlaubnis oder ohne Unterstützung des Geräts funktioniert alles andere unverändert. / Nach vollständigem Abgleich verschwindet der Zähler. | T-612 |
| FR-618 | Kann | Bewerten am Ende | Nach dem letzten Kapitel einer Serie oder dem letzten Eintrag einer Leseliste bietet die App eine Bewertung an und meldet sie an Kavita, offline über die Outbox. | Die Abfrage lässt sich mit einem Tipp überspringen und in den Einstellungen ganz abschalten. / Eine abgegebene Bewertung ist nach dem Abgleich in Kavita sichtbar. | T-613 |

### Übersetzung

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-801 | Soll | Einzelne Sprechblase per Antippen übersetzen | Hauptweg der Übersetzung (online): Im Übersetzungsmodus übersetzt ein Tipp auf eine Sprechblase genau diese Blase. Der Modus wird über einen Knopf im Reader ein- und ausgeschaltet; langes Drücken auf eine Blase übersetzt sie auch außerhalb des Modus. | Der Knopf erscheint nur, wenn der Übersetzungsdienst erreichbar und aktiviert ist. / Übersetzt wird nur die angetippte Blase, nicht die ganze Seite. / Die angetippte Stelle zeigt sofort einen Ladezustand; Blättern bricht die Anfrage ab. / Im Übersetzungsmodus bleibt Blättern per Wischen möglich. | T-701, T-702, T-703, T-704 |
| FR-802 | Soll | Übersetzungs-Overlay | Übersetzte Texte liegen als Felder über den Sprechblasen und folgen Zoom und Verschieben. | Tippen auf ein Feld wechselt zwischen Übersetzung und Original. / Ein Knopf blendet alle Felder aus und wieder ein. | T-704 |
| FR-803 | Soll | Übersetzungen zwischenspeichern | Einmal übersetzte Blasen, Bereiche und Seiten werden lokal und im Dienst gespeichert. | Einzeln übersetzte Blasen einer Seite sammeln sich; ein erneuter Tipp auf dieselbe Blase löst keine neue Anfrage aus. / Eine bereits übersetzte Seite zeigt die Übersetzung auch offline sofort. | T-703, T-705 |
| FR-804 | Soll | Listenansicht | Alternativ zum Overlay eine Liste Original/Übersetzung in Lesereihenfolge; automatisch, wenn Positionen fehlen oder unzuverlässig sind. | Die Liste lässt sich als Blatt von unten einblenden, ohne die Seite zu verdecken. | T-704 |
| FR-805 | Soll | Übersetzungs-Einstellungen | Zielsprache, optionale Quellsprache, Anzeigeart; Hinweis, wohin Seitenbilder gesendet werden. | Die Einstellungen zeigen Anbieter und Modell laut Dienst sowie das verbleibende Tageskontingent. | T-702, T-704 |
| FR-806 | Kann | Kapitel vorab übersetzen | Ein heruntergeladenes Kapitel online vollständig übersetzen lassen, um es offline übersetzt zu lesen. | Vor dem Start nennt die App die Seitenzahl und das dafür nötige Kontingent. | T-708 |
| FR-807 | Soll | Ganze Seite übersetzen | Über das Übersetzungsmenü lässt sich die ganze sichtbare Seite übersetzen. | Im Doppelseitenmodus werden beide sichtbaren Seiten übersetzt. / Bereits einzeln übersetzte Blasen werden nicht erneut berechnet. | T-701, T-703, T-704 |
| FR-808 | Soll | Bereich markieren und übersetzen | Über das Übersetzungsmenü lässt sich ein Rechteck aufziehen; alle Texte darin werden übersetzt. | Das Rechteck lässt sich vor dem Absenden an den Ecken anpassen und abbrechen. / Der Weg funktioniert auch für Text außerhalb von Sprechblasen (Kästen, Lautmalerei). | T-703, T-704 |
| FR-809 | Soll | Namensliste pro Serie | Pro Serie und Zielsprache eine kleine Liste fester Übersetzungen (Figuren, Orte, Begriffe), die bei jeder Übersetzung mitgegeben wird. | Ein Eintrag der Liste wird in allen folgenden Übersetzungen der Serie einheitlich verwendet. / Aus einer angezeigten Übersetzung lässt sich ein Begriff mit zwei Tipps in die Liste übernehmen. | T-709 |

### OPDS-Quellen

| ID | Priorität | Anforderung | Beschreibung | Abnahmekriterien | Aufgaben |
| --- | --- | --- | --- | --- | --- |
| FR-901 | Soll | OPDS-Quellen verwalten | Vom Betreiber freigegebene OPDS-Server lassen sich in der App aktivieren, mit Zugangsdaten versehen und wieder entfernen; mehrere Quellen nebeneinander. | Die App bietet genau die vom Betreiber freigegebenen Quellen an (OPDS_KAVITA, OPDS_UPSTREAMS). / Für Kavitas OPDS-Server sind keine zusätzlichen Zugangsdaten nötig. / Zugangsdaten erscheinen nach dem Speichern nirgends im Klartext. / Beim Entfernen einer Quelle fragt die App, ob deren heruntergeladene Inhalte gelöscht werden. | T-902, T-904, T-912 |
| FR-902 | Soll | OPDS-Katalog durchsuchen | Navigations- und Akquisitions-Feeds werden als Katalog mit Covern angezeigt; lange Feeds laden nach. | Der Katalog von Kavitas OPDS-Server lässt sich bis zum einzelnen Eintrag durchsuchen. / Bereits besuchte Katalogseiten sind offline weiter aufrufbar. | T-901, T-903, T-905 |
| FR-903 | Soll | Suche in OPDS-Quellen | Bietet der Server eine OpenSearch-Beschreibung, sucht die App darüber. | Ohne Suchangebot des Servers ist das Suchfeld für diese Quelle ausgeblendet. | T-905 |
| FR-904 | Soll | Seitenweise lesen über Page Streaming | Einträge mit PSE-Link öffnen im Bild-Reader. | Alle Leserichtungen, Layouts und Gesten des Bild-Readers stehen zur Verfügung. / Unterstützt der Server maxWidth, fordert die App Seiten in einer zur Bildschirmauflösung passenden Breite an. / Einträge ohne PSE-Link sind als nicht lesbar gekennzeichnet, solange FR-908 nicht umgesetzt ist. | T-901, T-906 |
| FR-905 | Soll | OPDS-Inhalte offline | Einträge mit PSE-Link lassen sich über die vorhandene Warteschlange herunterladen. | Ein heruntergeladener Eintrag ist im Flugmodus lesbar. / Er erscheint in Speicherverwaltung, Integritätsprüfung und Flug-Check wie ein Kavita-Kapitel. | T-906 |
| FR-906 | Soll | Lesestand bei OPDS-Quellen | Der Lesestand wird lokal gespeichert. Für Kavitas OPDS-Quelle wird er wie bei der nativen Anbindung über die Outbox an Kavita zurückgemeldet, sobald die App online ist. Bei anderen OPDS-Servern bleibt er lokal; meldet der Server pse:lastRead, dient das als Startwert. | Ein offline über Kavitas OPDS-Quelle erreichter Lesestand steht nach dem Abgleich in Kavita. / Der Stand wird beim erneuten Öffnen wiederhergestellt. / Die Oberfläche zeigt bei Quellen ohne Abgleich, dass der Stand nur auf diesem Gerät liegt. / Herunterladen und Vorladen von Seiten verändern den Lesestand auf dem Server nicht. | T-907 |
| FR-907 | Kann | OPDS 2.0 und Fortschritts-Abgleich | JSON-Kataloge nach OPDS 2.0 und Abgleich des Lesestands über OPDS Progression, wo der Server es anbietet. | Mit einem Server, der OPDS Progression anbietet, erscheint ein auf dem iPad erreichter Stand auf dem Server. | T-908 |
| FR-908 | Kann | Ganze Dateien aus OPDS lesen | Einträge ohne PSE-Link als Datei herunterladen und lesen: CBZ, EPUB, PDF. | Ein CBZ wird beim Download in Einzelseiten zerlegt, ohne die Datei vollständig im Arbeitsspeicher zu halten. / Nicht unterstützte Formate (z. B. CBR) werden vor dem Download als solche angezeigt. | T-909, T-910, T-912 |

### Nicht-funktionale Anforderungen

| ID | Anforderung | Beschreibung | Nachweis | Aufgaben |
| --- | --- | --- | --- | --- |
| NFR-01 | Zielplattform | iPad 9. Generation mit aktuellem iPadOS, Safari/WebKit, als Home-Screen-Web-App. Mindestens iPadOS 17 (Speicherregeln ab Safari 17). | Gerätetest-Checkliste vollständig bestanden (T-806). | T-006, T-806 |
| NFR-02 | Speicherbudget | Die App darf vom System nicht wegen Speicherdrucks neu geladen werden. | 500 Seiten blättern und 2 GB herunterladen ohne Neuladen der App (T-208, T-805). | T-007, T-202, T-208, T-805, T-909 |
| NFR-03 | Reaktionszeiten | Blättern unter 100 ms bei vorgeladener Seite; Kaltstart offline bis zur Startseite unter 2 s. | Messung auf dem Zielgerät (T-805). | T-208, T-805 |
| NFR-04 | Sicherheit im Client | Strikte Content Security Policy, kein Auth Key in URLs oder Logs, keine Fremd-Hosts. | CSP-Verstöße im Test gleich null; automatischer Test sucht den Key in Logs und Exporten (T-804). | T-103, T-605, T-804, T-902 |
| NFR-05 | Transportverschlüsselung | Auslieferung ausschließlich über HTTPS mit einem vom iPad ohne Eingriff akzeptierten Zertifikat. | Service Worker registriert sich auf dem Zielgerät (T-006). | T-003, T-006, T-009, T-103, T-804 |
| NFR-06 | Schutz vor Datenverlust | Dauerhafter Speicher wird angefordert, Löschungen durch das System werden erkannt, Lesestände gehen nicht verloren. | Integritätsprüfung und Outbox-Tests bestanden (T-309, T-306). | T-006, T-007, T-105, T-301, T-306, T-309, T-311, T-314, T-806 |
| NFR-07 | Testbarkeit | Kernlogik (Seitenplan, Gesten, Outbox, Konfliktregel, Download-Engine, Sanitizer) ist ohne Browser testbar; E2E läuft mit WebKit gegen einen Mock-Server. | CI ist Pflichtprüfung für jeden Pull Request. | T-001, T-004, T-005, T-010, T-105, T-112, T-311, T-402, T-508, T-707, T-903, T-911 |
| NFR-08 | Wartbarkeit | Abhängigkeiten und Kavita-API-Änderungen werden automatisch überwacht. | Dependabot aktiv, wöchentlicher API-Drift-Workflow grün oder mit offenem Pull Request. | T-002, T-104, T-803 |
| NFR-09 | Datenschutz bei der Übersetzung | Die Übersetzung ist standardmäßig aus; die App nennt den Anbieter; ein lokaler Anbieter ist möglich. | Ohne gesetzte TRANSLATOR_*-Variablen findet keine Übertragung an Dritte statt. | T-701, T-702, T-706, T-707, T-804 |
| NFR-10 | Bedienbarkeit | Touch-Ziele mindestens 44 x 44 pt, ausreichende Kontraste, Bedienelemente mit zugänglichen Namen. | Automatische Prüfung der Hauptseiten mit axe im E2E-Lauf ohne schwere Befunde. | T-101, T-112, T-608 |
| NFR-11 | Portables Hosting | Dieselben Build-Artefakte laufen unter Linux und Windows, im Container und nativ. | Alle vier Varianten sind dokumentiert und einmal durchgespielt (T-103, T-801, T-802). | T-103, T-111, T-706, T-801, T-802, T-803, T-807, T-902 |
| NFR-12 | Kavita-Kompatibilität | Unterstützt wird Kavita ab 0.9.1; genutzt werden nur Endpunkte aus architecture.api_contract. | Contract-Tests gegen die eingecheckte openapi.json (T-104). | T-008, T-104 |
| NFR-13 | Unabhängigkeit von der Quelle | Reader, Download-Engine, Speicherverwaltung und Flug-Check greifen nur über die Quellen-Schnittstelle auf Inhalte zu. | Eine Lint-Regel verbietet Importe des Kavita-Clients außerhalb von lib/sources/ (T-113). | T-113, T-904, T-911 |

## 8 Phasen und Aufgaben

| Phase | Titel | Stufe | Version | Aufgaben | Pflicht (h) | Optional (h) | Ziel |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | Grundlagen und Verifikation | erste Zielversion | - | 11 | 52 | 0 | Repository, CI und HTTPS-Testumgebung stehen; alle vorläufigen Entscheidungen sind auf dem Zielgerät bestätigt oder ersetzt. |
| P1 | App-Shell und Kavita-Anbindung | erste Zielversion | v0.1.0 | 14 | 105 | 0 | Installierbare App mit Einrichtung per Auth Key und Durchsuchen der Bibliothek (online). |
| P2 | Bild-Reader (online) | erste Zielversion | v0.2.0 | 9 | 79 | 0 | Comics und Manga lassen sich online komfortabel lesen; Fortschritt landet in Kavita. |
| P3 | Offline-Kern | erste Zielversion | v0.3.0 | 14 | 106 | 0 | Erste Zielversion: herunterladen, offline lesen, automatisch vorausladen, Fortschritt nachträglich synchronisieren und sichern, Flug-Check. |
| P4 | PDF | Ausbau | v0.4.0 | 2 | 9 | 0 | PDFs laufen durch dieselbe Pipeline wie Comics. |
| P5 | EPUB | Ausbau | v0.5.0 | 8 | 74 | 0 | EPUB-Bücher online und offline lesen, Fortschritt kompatibel zu Kavita. |
| P6 | Komfortfunktionen | Ausbau | v0.6.0 | 15 | 77 | 57 | QoL-Paket: Profile, Download-Regeln, Vorschau, Anzeigefilter, Diagnose. |
| P7 | Sprechblasen-Übersetzung | Ausbau | v0.7.0 | 9 | 76 | 6 | Seiten auf Knopfdruck übersetzen, Ergebnis als Overlay, zwischengespeichert. |
| P8 | Härtung und Version 1.0 | Ausbau | v1.0.0 | 8 | 47 | 0 | Alle vier Hosting-Varianten dokumentiert und erprobt, Sicherheit und Leistung geprüft. |
| P9 | OPDS-Quellen | Ausbau | v1.1.0 | 12 | 63 | 62 | Weitere Server über OPDS durchsuchen, per Page Streaming lesen und herunterladen. |

Erste Zielversion: 342 h Pflichtaufwand in 48 Aufgaben; Ausbau: 346 h Pflicht, 125 h optional.

```mermaid
flowchart LR
  P0["P0 Grundlagen und Verifikation"]
  P1["P1 App-Shell und Kavita-Anbindung"]
  P2["P2 Bild-Reader (online)"]
  P3["P3 Offline-Kern"]
  P4["P4 PDF"]
  P5["P5 EPUB"]
  P6["P6 Komfortfunktionen"]
  P7["P7 Sprechblasen-Übersetzung"]
  P8["P8 Härtung und Version 1.0"]
  P9["P9 OPDS-Quellen"]
  P0 --> P1
  P1 --> P2
  P1 --> P3
  P2 --> P3
  P3 --> P4
  P0 --> P5
  P3 --> P5
  P2 --> P5
  P2 --> P6
  P3 --> P6
  P1 --> P6
  P0 --> P6
  P5 --> P6
  P0 --> P7
  P1 --> P7
  P2 --> P7
  P1 --> P8
  P5 --> P8
  P7 --> P8
  P6 --> P8
  P4 --> P8
  P1 --> P9
  P3 --> P9
  P8 --> P9
```

Längste Abhängigkeitskette (171 h): T-001 → T-009 → T-003 → T-007 → T-011 → T-104 → T-113 → T-202 → T-204 → T-207 → T-305 → T-312 → T-313 → T-311 → T-501 → T-502 → T-503 → T-506 → T-508 → T-804 → T-806 → T-808 → T-911

Die Stundenwerte sind grobe Schätzungen zur Priorisierung, keine Zusagen.

### P0 Grundlagen und Verifikation

**Ziel:** Repository, CI und HTTPS-Testumgebung stehen; alle vorläufigen Entscheidungen sind auf dem Zielgerät bestätigt oder ersetzt.

**Abschlusskriterien:**

- Eine leere App-Shell startet auf dem iPad vom Home-Bildschirm im Flugmodus.
- Spike-Protokolle T-003, T-006, T-007, T-008 liegen in docs/ vor.
- Alle Entscheidungen mit Status provisional sind in T-011 bestätigt oder geändert; plan.yaml ist aktualisiert.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-001 | Repository und Monorepo-Gerüst anlegen | setup | 2 |  | NFR-07 |
| T-002 | Plan ins Repository übernehmen und automatisieren | setup | 4 | T-001 | NFR-08 |
| T-003 | Spike: SvelteKit 3 als offline startende SPA auf dem iPad | spike | 8 | T-001, T-009 | FR-108, NFR-05 |
| T-004 | AGENTS.md, Svelte-MCP und Code-Konventionen | setup | 3 | T-001 | NFR-07 |
| T-005 | CI-Grundgerüst | infra | 4 | T-001, T-004 | NFR-07 |
| T-006 | Spike: Installation, Speicher und Standalone-Verhalten auf dem Zielgerät | spike | 4 | T-003 | NFR-01, NFR-05, NFR-06 |
| T-007 | Spike: OPFS auf dem iPad messen | spike | 6 | T-003 | NFR-02, NFR-06 |
| T-008 | Spike: Kavita-API-Verträge am eigenen Server prüfen | spike | 6 | T-001 | NFR-12 |
| T-009 | Testumgebung mit HTTPS bereitstellen | infra | 4 | T-001 | NFR-05 |
| T-010 | Mock-Kavita-Server mit Testdaten | test | 8 | T-008 | NFR-07 |
| T-011 | Entscheidungs-Gate: Spikes auswerten, Plan aktualisieren | gate | 3 | T-003, T-006, T-007, T-008 |  |

#### T-001 Repository und Monorepo-Gerüst anlegen

GitHub-Repository anlegen (Sichtbarkeit laut Q-06), pnpm-Workspace mit den Verzeichnissen aus stack.repository_layout, .editorconfig, .gitignore, .nvmrc, Lizenzdatei, README mit Kurzbeschreibung. Standard-Branch main, Rulesets laut github.rulesets.

Ergebnisse: `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `README.md`, `LICENSE`

Abnahme:

- pnpm install läuft im leeren Workspace fehlerfrei.
- main ist geschützt: Änderungen nur per Pull Request mit grünen Pflichtprüfungen.

#### T-002 Plan ins Repository übernehmen und automatisieren

plan.yaml, plan.schema.json, PLAN.md und tools/ nach plan/ legen. Workflow plan.yml validiert bei jeder Änderung und prüft, dass PLAN.md zum YAML passt. Ein manuell startbarer Job legt aus den Aufgaben GitHub-Issues, Labels und Meilensteine an (node plan.mjs issues | gh issue create ...), idempotent über die Aufgaben-ID im Titel.

Ergebnisse: `plan/`, `.github/workflows/plan.yml`

Abnahme:

- Ein absichtlich fehlerhaftes plan.yaml lässt den Workflow fehlschlagen.
- Zweimaliges Ausführen des Issue-Jobs erzeugt keine Duplikate.

#### T-003 Spike: SvelteKit 3 als offline startende SPA auf dem iPad

Minimale App mit sv create (SvelteKit 3, Svelte 5, TypeScript), adapter-static im SPA-Modus, Service Worker unter src/service-worker/index.ts, der die Build-Dateien aus $app/manifest vorab cacht und Navigationen offline mit der Fallback-Seite beantwortet. Zwei Routen, eine davon dynamisch. Auf der Testumgebung bereitstellen, auf dem iPad installieren, im Flugmodus kalt starten und beide Routen direkt aufrufen. Aktuelle Kit-3-Dokumentation über den Svelte-MCP-Server heranziehen. Scheitert der Spike, denselben Test mit SvelteKit 2.70 und @vite-pwa/sveltekit wiederholen.

Ergebnisse: `docs/spikes/T-003-sveltekit3-pwa.md`, `apps/web/ (Gerüst)`

Abnahme:

- Kaltstart vom Home-Bildschirm im Flugmodus zeigt die App.
- Ein neuer Build wird nach erneutem Öffnen erkannt und nach Bestätigung aktiv.
- Protokoll nennt verwendete Versionen, Konfiguration und das Ergebnis je Prüfpunkt.

#### T-004 AGENTS.md, Svelte-MCP und Code-Konventionen

AGENTS.md mit verbindlichen Regeln für KI-Agenten: nur Svelte-5-Runes ($state, $derived, $effect, $props), SvelteKit-3-Konventionen (Konfiguration in vite.config.ts, #lib, $app/state, $app/env, src/service-worker/), TypeScript strict, keine festen UI-Texte, keine neuen Abhängigkeiten ohne Begründung, Auth Key nie loggen. Svelte-MCP-Server (https://mcp.svelte.dev/mcp) als Projekt-MCP eintragen; Regel: vor Svelte- oder Kit-Code get-documentation nutzen und erzeugte Komponenten durch svelte-autofixer prüfen. ESLint, Prettier und svelte-check einrichten.

Ergebnisse: `AGENTS.md`, `.mcp.json`, `eslint.config.js`, `.prettierrc`

Abnahme:

- pnpm lint und pnpm check laufen im Gerüst fehlerfrei.
- AGENTS.md verweist auf plan/plan.yaml als Quelle für Aufgaben und Entscheidungen.

#### T-005 CI-Grundgerüst

Workflow ci.yml für Pull Requests und main: Installieren mit Cache, Lint, Typprüfung, Unit-Tests, Build. Aktionen auf Commit-SHA festschreiben, Berechtigungen minimal (contents: read). Dependabot für npm, GitHub Actions und Docker. CodeQL für JavaScript/TypeScript.

Ergebnisse: `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`

Abnahme:

- Ein Pull Request mit Lint-Fehler wird blockiert.
- Der CI-Lauf im Gerüst dauert unter fünf Minuten.

#### T-006 Spike: Installation, Speicher und Standalone-Verhalten auf dem Zielgerät

Mit der Spike-App auf dem iPad messen und protokollieren: iPadOS-Version; Start im Standalone-Modus (auch in der EU); Ergebnis von navigator.storage.persist() und persisted(); Werte von navigator.storage.estimate(); Verfügbarkeit von Screen Wake Lock im Standalone-Modus; Verhalten nach sieben Tagen ohne Öffnen (Langzeitprüfung parallel zu den folgenden Phasen); Verhalten beim Löschen der Safari-Websitedaten.

Ergebnisse: `docs/spikes/T-006-ipad-plattform.md`

Abnahme:

- Jeder Prüfpunkt hat einen Messwert oder eine dokumentierte Beobachtung.
- Abweichungen von den Annahmen in review und decisions sind benannt.

#### T-007 Spike: OPFS auf dem iPad messen

Testseite, die in einem Dedicated Worker mit createSyncAccessHandle 2.000 Dateien zu je 1 MB schreibt, liest und löscht; Durchsatz, Hauptthread-Blockaden und Speicherverbrauch messen. Danach App beenden, neu starten, Dateien prüfen. Zusätzlich prüfen, ob navigator.storage.getDirectory() im Service Worker verfügbar ist (Option aus D-10). Vergleichsmessung mit Blobs in IndexedDB.

Ergebnisse: `docs/spikes/T-007-opfs.md`

Abnahme:

- Schreibdurchsatz und Lesedauer pro Datei sind dokumentiert.
- Empfehlung: OPFS als Primärspeicher ja/nein, Service-Worker-Zugriff ja/nein.

#### T-008 Spike: Kavita-API-Verträge am eigenen Server prüfen

Mit einem Auth Key gegen den eigenen Kavita-Server alle Punkte aus architecture.api_contract.to_confirm_in_spike klären und Beispielantworten (ohne persönliche Daten) als Testdaten ablegen: chapter-info mit includeDimensions, Bildformate, extractPdf für ein PDF, book-info, chapters und book-page für ein EPUB samt Ressourcen-URLs, Semantik von pageNum und lastModifiedUtc bei progress, Format von bookScrollId (dazu den Quelltext des Kavita-Web-Readers heranziehen).

Ergebnisse: `docs/spikes/T-008-kavita-api.md`, `packages/mock-kavita/fixtures/`

Abnahme:

- Zu jedem Punkt der Liste steht ein Ergebnis mit Beispiel.
- Abweichungen von api_contract sind in plan.yaml korrigiert.

#### T-009 Testumgebung mit HTTPS bereitstellen

Einfachste lauffähige Bereitstellung, damit das iPad die App über HTTPS erreicht: Caddy (Container oder nativ, je nach vorhandenem Host) mit Hostname laut Q-03, Zertifikat laut TLS_MODE, statisches Verzeichnis und Durchleitung von /api/ an Kavita. Läuft bereits ein Reverse Proxy vor Kavita (Q-02), wird der Reader dahinter eingehängt und TLS_MODE=off gesetzt. Nach T-008 gehört dazu: Caddy setzt für /api/Reader/image und /api/Reader/thumbnail den Query-Parameter apiKey aus dem Header x-api-key ein (ohne Protokollierung), und das Zeitlimit für Antworten beträgt mindestens 180 s.

Ergebnisse: `deploy/docker/compose.staging.yaml`, `deploy/docker/Caddyfile.staging`

Abnahme:

- https://&lt;Hostname>/ lädt auf dem iPad ohne Zertifikatswarnung.
- https://&lt;Hostname>/api/Health liefert die Antwort von Kavita.

#### T-010 Mock-Kavita-Server mit Testdaten

Kleiner Node-Server in packages/mock-kavita, der die Endpunkte aus api_contract mit den Testdaten aus T-008 beantwortet: zwei Bibliotheken, ein Comic mit 30 Seiten inklusive breiter Seite, ein Manga, ein PDF, ein EPUB, eine Leseliste über zwei Serien; künstlich erzeugte Seitenbilder. Prüft den Header x-api-key, speichert Fortschritt im Speicher, kann Fehler und Verzögerungen einstreuen.

Ergebnisse: `packages/mock-kavita/`

Abnahme:

- pnpm --filter mock-kavita start liefert alle Endpunkte aus api_contract.
- Die Testdaten enthalten kein urheberrechtlich geschütztes Material.

#### T-011 Entscheidungs-Gate: Spikes auswerten, Plan aktualisieren

Ergebnisse der Spikes gegen die Entscheidungen D-03, D-04, D-08, D-09, D-10 halten. Jede vorläufige Entscheidung auf accepted setzen oder durch ihre Alternative ersetzen, betroffene Aufgaben anpassen, offene Fragen schließen. Ergebnis als ADR-Dateien ablegen.

Ergebnisse: `docs/adr/`, `plan/plan.yaml (aktualisiert)`

Abnahme:

- Keine Entscheidung, die P1 bis P3 betrifft, hat noch den Status provisional.
- node plan.mjs validate läuft fehlerfrei.

### P1 App-Shell und Kavita-Anbindung

**Ziel:** Installierbare App mit Einrichtung per Auth Key und Durchsuchen der Bibliothek (online).

**Abschlusskriterien:**

- Einrichtung, Bibliothek, Seriendetails, Leselisten und Suche funktionieren auf dem iPad.
- Ein Release erzeugt Container-Image und statisches Archiv.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-101 | App-Gerüst: Routing, Layout, Design, Sprachen | feature | 10 | T-011 | FR-610, NFR-10 |
| T-102 | Manifest, Icons, Service Worker und Update-Ablauf | feature | 8 | T-101 | FR-108, FR-701 |
| T-103 | Caddy-Konfiguration und Container-Variante (Linux und Windows) | infra | 8 | T-009, T-102 | NFR-04, NFR-05, NFR-11 |
| T-104 | Paket kavita-api: Typen und Client | feature | 8 | T-011 | NFR-08, NFR-12 |
| T-105 | Dexie-Schema und Repository-Schicht | feature | 6 | T-011 | NFR-06, NFR-07 |
| T-106 | Einrichtung, Key-Prüfung, Abmelden | feature | 6 | T-101, T-104, T-105 | FR-101, FR-102, FR-703 |
| T-107 | Bibliothek, Serien, Bände, Kapitel | feature | 14 | T-106, T-113 | FR-103 |
| T-108 | Startseite | feature | 5 | T-107 | FR-104 |
| T-109 | Suche | feature | 4 | T-107 | FR-105 |
| T-110 | Metadaten-Cache für die Offline-Navigation | feature | 6 | T-107 | FR-106 |
| T-111 | Release-Workflow | infra | 6 | T-103, T-005 | NFR-11 |
| T-112 | E2E-Gerüst mit Playwright und WebKit | test | 8 | T-010, T-106 | NFR-07, NFR-10 |
| T-113 | Quellen-Schnittstelle und Schlüsselkonvention | feature | 8 | T-104, T-105 | NFR-13 |
| T-114 | Leselisten anzeigen | feature | 8 | T-107, T-110, T-113 | FR-109 |

#### T-101 App-Gerüst: Routing, Layout, Design, Sprachen

Routen anlegen (Einrichtung, Start, Bibliothek, Serie, Reader, Downloads, Einstellungen, Diagnose), Grundlayout mit Navigationsleiste, Tailwind CSS 4, Komponenten aus Bits UI / shadcn-svelte, helles und dunkles Design, Paraglide mit de und en, Safe-Area-Abstände für den Standalone-Modus.

Ergebnisse: `apps/web/src/routes/`, `apps/web/src/lib/ui/`, `apps/web/messages/`

Abnahme:

- Alle Routen sind erreichbar und überstehen ein Neuladen (SPA-Fallback).
- Umschalten von Design und Sprache wirkt sofort und bleibt gespeichert.

#### T-102 Manifest, Icons, Service Worker und Update-Ablauf

Web-App-Manifest (display standalone, Farben, Icons inklusive maskierbarer Variante), apple-touch-icon und Apple-Meta-Angaben, Installationshinweis im Browser-Tab. Service Worker aus dem Spike produktionsreif machen: versionierter Cache, Aufräumen alter Caches, Fallback für Navigationen, keine Behandlung von /api/ und /translate/. Update-Ablauf laut Flow F-05.

Ergebnisse: `apps/web/static/manifest.webmanifest`, `apps/web/static/icons/`, `apps/web/src/service-worker/index.ts`, `apps/web/src/lib/app/update.svelte.ts`

Abnahme:

- Offline-Kaltstart funktioniert für jede Route.
- Nach einem neuen Build erscheint der Update-Hinweis; nach Bestätigung läuft die neue Version.
- Anfragen an /api/ gehen nie durch den Cache.

#### T-103 Caddy-Konfiguration und Container-Variante (Linux und Windows)

Produktionsreifes Caddyfile laut architecture.proxy: Allowlist für /api/, Cache-Regeln, Sicherheits-Header (Aufteilung der CSP zwischen SvelteKit und Caddy laut security_headers_note), SPA-Fallback, optionale Route /translate/. Mehrstufiges Dockerfile (Build mit Node, Auslieferung mit Caddy), compose.yaml mit Variablen aus architecture.config und Profil translate. Dieselbe compose.yaml läuft unter Linux und unter Windows mit Docker Desktop (WSL 2); Windows-Besonderheiten dokumentieren (Autostart, Firewall für 80/443, Pfadangaben). Aus T-008 übernehmen: Einsetzen von apiKey für /api/Reader/image und /api/Reader/thumbnail aus dem Header (log_skip), Antwort-Zeitlimit mindestens 180 s, Hinweis an den Betreiber auf proxy_read_timeout >= 180 s eines vorgeschalteten nginx für /api/Reader/ und darauf, dass dieser den Query nicht protokolliert.

Ergebnisse: `deploy/docker/Dockerfile`, `deploy/docker/Caddyfile`, `deploy/docker/compose.yaml`, `deploy/docker/.env.example`, `docs/deploy/docker.md`

Abnahme:

- docker compose up -d liefert die App unter HTTPS aus, unter Linux und unter Windows.
- Ein nicht freigegebener Pfad wie /api/Admin/ liefert 404.
- Die wirksame CSP entspricht architecture.proxy.security_headers; die App startet ohne CSP-Verstoß.

#### T-104 Paket kavita-api: Typen und Client

Kavitas openapi.json in packages/kavita-api einchecken, Typen mit openapi-typescript erzeugen (Paket mit eigener TypeScript-5-Abhängigkeit), Client auf openapi-fetch mit Header x-api-key, Zeitlimit, Abbruch per AbortSignal, einheitlichen Fehlerklassen (Offline, Unauthorized, NotFound, Server). Contract-Test: Jeder Endpunkt aus api_contract muss in der eingecheckten Spezifikation existieren. Workflow kavita-api-drift.yml laut D-14.

Ergebnisse: `packages/kavita-api/openapi.json`, `packages/kavita-api/src/`, `.github/workflows/kavita-api-drift.yml`

Abnahme:

- Der Contract-Test schlägt fehl, wenn ein genutzter Endpunkt aus der Spezifikation entfernt wird.
- Der Client sendet den Key ausschließlich im Header.

#### T-105 Dexie-Schema und Repository-Schicht

Datenbank laut architecture.data_model anlegen, Migrationsrahmen, typisierte Zugriffsfunktionen pro Tabelle, Live-Abfragen als Svelte-kompatible Stores. Unit-Tests mit fake-indexeddb.

Ergebnisse: `apps/web/src/lib/storage/db.ts`, `apps/web/src/lib/storage/repos/`

Abnahme:

- Eine Migration von Schema 1 auf ein Test-Schema 2 erhält vorhandene Daten.
- Alle Tabellen aus data_model existieren mit den genannten Schlüsseln und Indizes.

#### T-106 Einrichtung, Key-Prüfung, Abmelden

Einrichtungsseite laut Flow F-01 mit Anleitung, Eingabefeld (Einfügen aus der Zwischenablage), Prüfung über A-02 und A-03, Versionsprüfung, Speicherung. Wächter, der ohne gültigen Key zur Einrichtung leitet. Abmelden mit optionalem Löschen aller Daten.

Ergebnisse: `apps/web/src/routes/setup/`, `apps/web/src/lib/auth/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-101, FR-102 und FR-703.
- Offline mit gespeichertem Key startet die App ohne Prüfung gegen den Server.

#### T-107 Bibliothek, Serien, Bände, Kapitel

Bibliotheksliste, Serienraster mit virtueller Liste und seitenweisem Nachladen (A-06), Serien-Detailseite mit Bänden und Kapiteln (A-10, A-11), Cover über fetch mit Header und lokalem Cover-Cache. Fortschrittsanzeige pro Kapitel.

Ergebnisse: `apps/web/src/routes/library/`, `apps/web/src/routes/series/`, `apps/web/src/lib/covers/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-103.
- Cover werden höchstens einmal geladen und danach lokal bedient.

#### T-108 Startseite

Abschnitte Weiterlesen (A-07), zuletzt hinzugefügt (A-08) und heruntergeladen (lokal); Offline-Variante nur mit lokalen Daten.

Ergebnisse: `apps/web/src/routes/+page.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-104.

#### T-109 Suche

Suchfeld mit Entprellung gegen A-12; offline Suche über die lokale series-Tabelle.

Ergebnisse: `apps/web/src/routes/search/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-105.

#### T-110 Metadaten-Cache für die Offline-Navigation

Jede geladene Bibliothek, Serie, jeder Band und jedes Kapitel wird in Dexie gespiegelt (stale-while-revalidate: erst lokal anzeigen, dann aktualisieren). Offline-Erkennung über navigator.onLine plus fehlgeschlagene Anfragen; Filter 'nur heruntergeladen'.

Ergebnisse: `apps/web/src/lib/library/cache.ts`, `apps/web/src/lib/app/online.svelte.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-106 für bereits besuchte Serien.

#### T-111 Release-Workflow

Workflow release.yml laut D-17: Versionierung und Changelog über release-please (Conventional Commits), beim Release Bau des statischen Archivs (zip, tar.gz) und der Container-Images für amd64 und arm64 nach ghcr.io, Herkunftsnachweise (Artifact Attestations), Anhängen der Archive an das GitHub-Release.

Ergebnisse: `.github/workflows/release.yml`, `release-please-config.json`

Abnahme:

- Ein Merge des Release-Pull-Requests erzeugt Release v0.1.0 mit Archiven und Image-Tags.
- docker compose pull auf dem Server holt die neue Version.

#### T-112 E2E-Gerüst mit Playwright und WebKit

Playwright-Projekt mit WebKit und iPad-Bildschirmgröße (Hoch- und Querformat), startet den Mock-Kavita-Server und die gebaute App hinter einem lokalen Proxy mit denselben Regeln wie Caddy. Erste Abläufe: Einrichtung, Bibliothek öffnen, Suche. axe-Prüfung der Hauptseiten. Als Job in ci.yml aufnehmen, Berichte als Artefakt hochladen.

Ergebnisse: `apps/web/e2e/`, `apps/web/playwright.config.ts`

Abnahme:

- Die E2E-Tests laufen im CI und sind Pflichtprüfung.
- Ein fehlgeschlagener Test liefert Trace und Bildschirmfoto als Artefakt.

#### T-113 Quellen-Schnittstelle und Schlüsselkonvention

Schnittstelle ContentSource laut D-20 festlegen: Katalog und Suche, Beschreibung einer lesbaren Einheit (Seitenzahl, Maße falls bekannt, Inhaltsart), Seite holen, Fortschritt lesen und schreiben, Fähigkeits-Angaben. Kavita als erste Implementierung über das Paket kavita-api. Tabelle sources anlegen, Schlüsselkonvention aus data_model.key_convention umsetzen. Lint-Regel, die Importe von kavita-api außerhalb von lib/sources/ verbietet.

Ergebnisse: `apps/web/src/lib/sources/types.ts`, `apps/web/src/lib/sources/kavita.ts`, `apps/web/src/lib/sources/registry.ts`

Abnahme:

- Bibliothek, Reader und alle späteren Module beziehen Inhalte nur über die Schnittstelle.
- Ein Test mit einer zweiten, künstlichen Quelle belegt, dass Schlüssel verschiedener Quellen nicht kollidieren.

#### T-114 Leselisten anzeigen

Bereich 'Leselisten' in der Navigation: Übersicht (A-36) mit Cover (A-41) und Anzahl der Einträge, Detailansicht mit den Einträgen in Listenreihenfolge (A-37, A-38), jeweils mit Fortschritt und Download-Zustand. Listen und Einträge werden in readingLists und readingListItems gespiegelt, damit sie offline aufrufbar sind. Die Quellen-Schnittstelle erhält dafür die Fähigkeit readingLists.

Ergebnisse: `apps/web/src/routes/lists/`, `apps/web/src/lib/library/reading-lists.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-109.

### P2 Bild-Reader (online)

**Ziel:** Comics und Manga lassen sich online komfortabel lesen; Fortschritt landet in Kavita.

**Abschlusskriterien:**

- Einzel- und Doppelseite, alle Leserichtungen, Gesten und Fortschritt funktionieren auf dem iPad.
- Speichertest T-208 bestanden.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-201 | Seitenplan berechnen | feature | 5 | T-104 | FR-203, FR-609 |
| T-202 | Seitenlader mit begrenztem Fenster | feature | 8 | T-104, T-113 | FR-207, NFR-02 |
| T-203 | Gestenschicht auf Pointer Events | feature | 12 | T-101 | FR-205 |
| T-204 | Blätter-Viewer: Einzel- und Doppelseite | feature | 16 | T-201, T-202, T-203 | FR-201, FR-202, FR-203, FR-204 |
| T-205 | Scroll-Viewer (Webtoon) | feature | 10 | T-202 | FR-202 |
| T-206 | Reader-Menü, Seitenregler, Einstellungen, Tastatur | feature | 10 | T-204 | FR-206, FR-210 |
| T-207 | Fortschritt online, Fortsetzen, Kapitelwechsel | feature | 8 | T-204, T-105 | FR-208, FR-209 |
| T-208 | Speicher- und Bedientest des Readers auf dem iPad | test | 4 | T-205, T-206, T-207, T-209 | NFR-02, NFR-03 |
| T-209 | Lesen in Listenreihenfolge | feature | 6 | T-207, T-114 | FR-110 |

#### T-201 Seitenplan berechnen

Reine Funktion, die aus Seitenliste (Maße, isWide), Leserichtung, Layout (einzeln, doppelt), Versatz und Option 'Titelseite einzeln' die Folge der Ansichten (Spreads) berechnet und zwischen Seitennummer und Ansichtsindex umrechnet. Vollständig mit Unit-Tests abgedeckt.

Ergebnisse: `apps/web/src/lib/reader/spreads.ts`, `apps/web/src/lib/reader/spreads.test.ts`

Abnahme:

- Breite Seiten stehen immer allein; jede Seite kommt genau einmal vor.
- Tests decken LTR, RTL, Versatz, ungerade Seitenzahl und mehrere breite Seiten in Folge ab.

#### T-202 Seitenlader mit begrenztem Fenster

Dienst, der für (Kapitel, Seite) ein Blob liefert, zunächst nur aus dem Netz (A-17), später zusätzlich aus OPFS. Verwaltet Objekt-URLs in einem Fenster um die aktuelle Seite, lädt Nachbarn vor, bricht überholte Anfragen ab, widerruft URLs außerhalb des Fensters. Die Fenstergröße richtet sich nach der Pixelzahl der Seiten (Standard ±2, bei sehr großen Seiten ±1).

Ergebnisse: `apps/web/src/lib/reader/page-loader.ts`, `apps/web/src/lib/reader/page-loader.test.ts`

Abnahme:

- Test belegt: Die Zahl lebender Objekt-URLs überschreitet nie die Fenstergröße.
- Schnelles Durchblättern führt zu keinen Anfragen für längst verlassene Seiten.

#### T-203 Gestenschicht auf Pointer Events

Zustandsautomat für Tippen (mit Zonen), Doppeltipp, Wischen, Pinch und Verschieben auf Basis von Pointer Events; touch-action: none, Unterdrückung von gesturestart und Doppeltipp-Zoom in Safari. Ausgabe sind abstrakte Ereignisse (next, prev, toggleMenu, zoom, pan), die der Viewer verarbeitet. Unit-Tests mit synthetischen Pointer-Folgen.

Ergebnisse: `apps/web/src/lib/reader/gestures.ts`, `apps/web/src/lib/reader/gestures.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-205 auf dem iPad.
- Tests decken jede Geste und die Abgrenzung Tippen/Wischen/Doppeltipp ab.

#### T-204 Blätter-Viewer: Einzel- und Doppelseite

Komponente, die die aktuelle Ansicht und ihre Nachbarn als &lt;img> rendert, per CSS-Transform blättert, zoomt und verschiebt, Anpassungsmodi umsetzt und auf Drehen des Geräts reagiert. Leserichtungen LTR, RTL und vertikales Blättern. Bilddekodierung über img.decode() vor dem Einblenden.

Ergebnisse: `apps/web/src/lib/reader/PagedViewer.svelte`, `apps/web/src/routes/read/[chapterId]/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-201 bis FR-204.

#### T-205 Scroll-Viewer (Webtoon)

Durchgehendes vertikales Scrollen mit Platzhaltern in Seitengröße (aus den Maßen), Laden und Entladen per IntersectionObserver, Ermittlung der aktuellen Seite für den Fortschritt.

Ergebnisse: `apps/web/src/lib/reader/ScrollViewer.svelte`

Abnahme:

- Kein Springen des Inhalts beim Nachladen.
- Höchstens so viele Bilder im Speicher wie das Fenster erlaubt.

#### T-206 Reader-Menü, Seitenregler, Einstellungen, Tastatur

Einblendbare Leisten mit Titel, Zurück, Seitenregler, Kapitelnavigation und einem Einstellungsblatt (Richtung, Layout, Anpassung, Tippzonen). Tastenkürzel für Hardware-Tastaturen.

Ergebnisse: `apps/web/src/lib/reader/ReaderChrome.svelte`, `apps/web/src/lib/reader/ReaderSettings.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-206 und FR-210.

#### T-207 Fortschritt online, Fortsetzen, Kapitelwechsel

Beim Öffnen Serverstand lesen (A-19) und mit dem lokalen Stand abgleichen; beim Blättern lokal speichern und entprellt senden (A-20). Schnittstelle so schneiden, dass in P3 die Outbox dahinter tritt. Kapitelwechsel über A-22/A-23, Einstieg über A-21.

Ergebnisse: `apps/web/src/lib/sync/progress.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-209.
- Am Kapitelende öffnet Weiterblättern das nächste Kapitel.

#### T-208 Speicher- und Bedientest des Readers auf dem iPad

Gerätetest laut Checkliste: 500 Seiten in jedem Layout blättern, Zoom auf großen Seiten, Drehen, App-Wechsel und Rückkehr. Beobachtungen und Messwerte protokollieren, Fenstergröße bei Bedarf anpassen.

Ergebnisse: `docs/device-tests/P2-reader.md`

Abnahme:

- Kein Neuladen der App während des Tests.
- Blättern zu vorgeladenen Seiten wirkt verzögerungsfrei.

#### T-209 Lesen in Listenreihenfolge

Lesekontext einführen: Der Reader erhält beim Öffnen entweder 'Serie' oder 'Leseliste' samt Kennung. Eine kleine Schnittstelle liefert zum aktuellen Kapitel das nächste und vorherige; für Leselisten online über A-39 und A-40, sonst aus readingListItems. Kapitelwechsel, 'Weiterlesen' in der Liste und die Anzeige 'Eintrag n von m' im Reader-Menü nutzen den Kontext. Der Kontext bleibt beim Wechsel zwischen Bild-, PDF- und EPUB-Reader erhalten.

Ergebnisse: `apps/web/src/lib/reader/context.ts`, `apps/web/src/lib/reader/context.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-110 für den Online-Fall.
- Tests decken Wechsel über Seriengrenzen, Listenanfang und Listenende ab.

### P3 Offline-Kern

**Ziel:** Erste Zielversion: herunterladen, offline lesen, automatisch vorausladen, Fortschritt nachträglich synchronisieren und sichern, Flug-Check.

**Abschlusskriterien:**

- Flug-Szenario bestanden: herunterladen, Flugmodus, App-Neustart, lesen, Netz an, Stand in Kavita sichtbar.
- Eine Leseliste lässt sich vollständig herunterladen und im Flugmodus in Listenreihenfolge lesen.
- Beim Online-Lesen liegt das nächste Element einer Serie oder Leseliste ohne Zutun bereit.
- Ausstehende Lesestände lassen sich sichern und auf einem geleerten Gerät wieder einspielen.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-301 | Storage-Worker für OPFS mit IndexedDB-Fallback | feature | 12 | T-105 | NFR-06 |
| T-302 | Download-Engine | feature | 14 | T-301, T-202 | FR-302, FR-303 |
| T-303 | Download-Bedienung und Größenabschätzung | feature | 8 | T-302, T-107 | FR-301, FR-302, FR-308 |
| T-304 | Vordergrund-Steuerung und Wake Lock | feature | 4 | T-302 | FR-303, FR-304 |
| T-305 | Offline lesen | feature | 6 | T-302, T-207, T-110 | FR-305, FR-208 |
| T-306 | Outbox, Sync-Engine, Konfliktregel | feature | 12 | T-207 | FR-309, FR-310, FR-311, NFR-06 |
| T-307 | Sync-Anzeige und Protokoll | feature | 4 | T-306 | FR-312 |
| T-308 | Speicherverwaltung | feature | 6 | T-303 | FR-306 |
| T-309 | Integritätsprüfung und Reparatur | feature | 5 | T-302 | FR-313, NFR-06 |
| T-310 | Flug-Check | feature | 5 | T-306, T-308, T-309 | FR-307 |
| T-311 | Offline-Tests und Flug-Szenario auf dem iPad | test | 8 | T-305, T-307, T-310, T-304, T-312, T-313, T-314 | NFR-06, NFR-07 |
| T-312 | Leselisten herunterladen und offline lesen | feature | 8 | T-303, T-305, T-209 | FR-111, FR-110 |
| T-313 | Immer eins voraus | feature | 6 | T-302, T-312 | FR-314 |
| T-314 | Sicherung der ausstehenden Lesestände | feature | 8 | T-306 | FR-315, NFR-06 |

#### T-301 Storage-Worker für OPFS mit IndexedDB-Fallback

Dedicated Worker mit typisierter Nachrichtenschnittstelle: write(path, Blob), read(path), remove(pfad oder Präfix), list(Präfix), usage(Präfix). Schreibt über createSyncAccessHandle in Dateien laut data_model.opfs_layout, atomar über temporäre Datei und Umbenennen bzw. Zustandsmarke. Fällt bei fehlendem OPFS auf eine IndexedDB-Tabelle mit Blobs zurück. Fehler QuotaExceeded wird als eigener Fehlertyp gemeldet.

Ergebnisse: `apps/web/src/lib/storage/worker.ts`, `apps/web/src/lib/storage/client.ts`

Abnahme:

- Ein abgebrochener Schreibvorgang hinterlässt keine als gültig geltende Datei.
- Dieselben Tests laufen gegen OPFS und gegen den Fallback.

#### T-302 Download-Engine

Engine laut Flow F-02: persistente Warteschlange in der Tabelle downloads, bis zu drei parallele Seitenabrufe, seitengenaue Wiederaufnahme, Wiederholung mit wachsendem Abstand, Pause/Fortsetzen/Abbrechen, Reaktion auf offline und auf QuotaExceeded (anhalten und melden). Ein Kapitel ist eine Einheit mit Handlern je Inhaltsart (Bild jetzt, PDF und EPUB später). Kernlogik ohne Browser testbar.

Ergebnisse: `apps/web/src/lib/downloads/engine.ts`, `apps/web/src/lib/downloads/engine.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-302.
- Test: Abbruch nach 16 von 30 Seiten, Neustart, es werden genau die fehlenden 14 Seiten geladen.

#### T-303 Download-Bedienung und Größenabschätzung

Download-Symbole an Kapitel, Band und Serie mit Zustand, Seite 'Downloads' mit Warteschlange und Fortschritt, Größenabschätzung über A-32 bis A-34 gegen navigator.storage.estimate().

Ergebnisse: `apps/web/src/routes/downloads/`, `apps/web/src/lib/downloads/DownloadButton.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-301 und FR-308.

#### T-304 Vordergrund-Steuerung und Wake Lock

Engine pausiert bei visibilitychange auf verborgen und setzt bei sichtbar fort. Screen Wake Lock während aktiver Downloads (falls laut T-006 verfügbar), erneutes Anfordern nach Rückkehr. Deutlicher Hinweis in der Download-Ansicht, dass die App geöffnet bleiben muss.

Ergebnisse: `apps/web/src/lib/app/wake-lock.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-303 und FR-304.

#### T-305 Offline lesen

Seitenlader liest zuerst aus OPFS, dann aus dem Netz. Kapitel-Info und Seitenmaße kommen offline aus Dexie. Kapitelwechsel offline anhand der lokalen Reihenfolge, nur zu heruntergeladenen Kapiteln.

Ergebnisse: `apps/web/src/lib/reader/page-loader.ts (erweitert)`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-305 und FR-208.

#### T-306 Outbox, Sync-Engine, Konfliktregel

Umsetzung von D-11 und Flow F-03: Outbox mit Zusammenfassen pro Kapitel, Auslöser, Konfliktregel mit lastModifiedUtc, Abgleich der Geräteuhr mit dem Date-Header, Backoff, Abbruch bei 401. Die Engine erhält Uhr und Client als Abhängigkeiten, damit die Konfliktfälle als Unit-Tests laufen.

Ergebnisse: `apps/web/src/lib/sync/outbox.ts`, `apps/web/src/lib/sync/engine.ts`, `apps/web/src/lib/sync/engine.test.ts`

Abnahme:

- Die beiden Testfälle aus FR-311 sind als automatisierte Tests vorhanden und grün.
- Erfüllt die Abnahmekriterien von FR-309 und FR-310.

#### T-307 Sync-Anzeige und Protokoll

Statussymbol in der Navigationsleiste, Blatt mit den letzten Vorgängen und Knopf 'Jetzt abgleichen'.

Ergebnisse: `apps/web/src/lib/sync/SyncIndicator.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-312.

#### T-308 Speicherverwaltung

Seite mit Kontingent und Belegung (gesamt, pro Serie), Status von persisted() mit erneutem Anfordern, Löschen nach Serie, Band, Kapitel. Löschen läuft über eine Funktion, die Dateien und Datenbankeinträge gemeinsam entfernt.

Ergebnisse: `apps/web/src/routes/settings/storage/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-306.

#### T-309 Integritätsprüfung und Reparatur

Abgleich der Tabellen pages und epubResources mit den tatsächlich vorhandenen Dateien; läuft beim Start im Hintergrund und im Flug-Check. Unvollständige Kapitel werden markiert und auf Wunsch neu eingereiht; verwaiste Dateien werden entfernt.

Ergebnisse: `apps/web/src/lib/storage/integrity.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-313.
- Test: nach Löschen des OPFS-Wurzelverzeichnisses sind alle Downloads als unvollständig markiert.

#### T-310 Flug-Check

Seite mit den Prüfpunkten aus FR-307, jeweils mit Ergebnis und Lösungsweg; erreichbar von der Startseite.

Ergebnisse: `apps/web/src/routes/flight-check/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-307.

#### T-311 Offline-Tests und Flug-Szenario auf dem iPad

E2E-Tests mit abgeschaltetem Netz: herunterladen, offline neu laden, lesen, Netz an, Stand beim Mock-Server prüfen; dasselbe für eine Leseliste über zwei Serien. Gerätetest des vollständigen Flug-Szenarios mit dem echten Kavita-Server inklusive App-Neustart im Flugmodus.

Ergebnisse: `apps/web/e2e/offline.spec.ts`, `docs/device-tests/P3-offline.md`

Abnahme:

- Der E2E-Ablauf ist Teil der Pflichtprüfung.
- Das Flug-Szenario ist auf dem iPad bestanden und protokolliert.

#### T-312 Leselisten herunterladen und offline lesen

Laut Flow F-07: Aktionen 'Liste herunterladen' und 'ab hier herunterladen' mit Größenabschätzung (A-42), Einreihen in Listenreihenfolge mit Herkunft 'list'. Der Lesekontext bestimmt offline den nächsten Eintrag aus readingListItems und wechselt nur zu heruntergeladenen Einträgen. Löschen einer heruntergeladenen Liste entfernt nur Einträge, die nicht auch einzeln oder über eine andere Liste vorgemerkt sind.

Ergebnisse: `apps/web/src/lib/downloads/reading-list.ts`, `apps/web/src/lib/downloads/reading-list.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-111 und den Offline-Fall von FR-110.
- Test: Ein Kapitel in zwei heruntergeladenen Listen bleibt erhalten, wenn eine der Listen gelöscht wird.

#### T-313 Immer eins voraus

Laut Flow F-08. Auslöser im Reader bei etwa 80 % des aktuellen Elements (Schwelle als Einstellung), nächstes Element über den Lesekontext (Serie oder Leseliste), Einreihen mit Herkunft 'ahead' nur bei Netz und ausreichend freiem Speicher. Voreinstellung in den Einstellungen (Standard: an), Schalter im Reader-Untermenü für die gerade gelesene Serie oder Leseliste, gespeichert in readerPrefs. Entscheidungslogik als reine Funktion mit Tests.

Ergebnisse: `apps/web/src/lib/downloads/read-ahead.ts`, `apps/web/src/lib/downloads/read-ahead.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-314.
- Tests decken Serie, Leseliste, letztes Element, kein Netz, zu wenig Speicher und abgeschalteten Zustand ab.

#### T-314 Sicherung der ausstehenden Lesestände

Laut D-22 und Flow F-09. Export von Outbox und offenen Leseständen als versionierte JSON-Datei über das Teilen-Menü (navigator.share mit Datei, Rückfall Download-Link), ohne Auth Key. Import mit Prüfung von Format und Version, Zusammenführen pro Kapitel nach Zeitstempel, Wiederherstellen der Outbox ohne Doppelte. Zähler für Lesezeit ohne Netz und offline gelesene Kapitel; Erinnerung an den drei erlaubten Stellen; Einstellungen für beide Schwellen. Zusammenführen und Schwellenlogik als reine Funktionen mit Tests.

Ergebnisse: `apps/web/src/lib/sync/backup.ts`, `apps/web/src/lib/sync/backup.test.ts`, `apps/web/src/lib/sync/BackupReminder.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-315.
- Testfall: sichern, alle lokalen Daten löschen, einspielen, Netz an; alle Stände stehen in Kavita.
- Automatischer Test: Die Sicherungsdatei enthält den Test-Key nicht.

### P4 PDF

**Ziel:** PDFs laufen durch dieselbe Pipeline wie Comics.

**Abschlusskriterien:**

- Ein PDF ist online und offline lesbar; Fortschritt synchronisiert.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-401 | PDF in Reader und Download-Pipeline | feature | 6 | T-305 | FR-401, FR-402 |
| T-402 | PDF-Tests und Bewertung der Bildqualität | test | 3 | T-401 | FR-401, NFR-07 |

#### T-401 PDF in Reader und Download-Pipeline

Kapitel mit Format Pdf werden mit extractPdf=true über A-16 und A-17 geladen. Inhaltsart pdf in der Download-Engine, Voreinstellungen laut FR-402, Kennzeichnung in der Bibliothek. Die erste Anfrage kann länger dauern, weil Kavita das PDF serverseitig zerlegt: Ladeanzeige und großzügigeres Zeitlimit vorsehen.

Ergebnisse: `apps/web/src/lib/reader/formats.ts`, `apps/web/src/lib/downloads/handlers/pdf.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-401 und FR-402.

#### T-402 PDF-Tests und Bewertung der Bildqualität

E2E-Test mit dem PDF aus den Testdaten. Auf dem iPad drei eigene PDFs prüfen (Comic-Scan, Textdokument, großformatiges Dokument): Lesbarkeit bei Zoom, Seitengröße in Bytes, Dauer der ersten Anfrage. Ergebnis und Empfehlung zur späteren pdf.js-Option als ADR-Nachtrag.

Ergebnisse: `apps/web/e2e/pdf.spec.ts`, `docs/device-tests/P4-pdf.md`

Abnahme:

- Dokumentiert, ob die Qualität für Textdokumente ausreicht.

### P5 EPUB

**Ziel:** EPUB-Bücher online und offline lesen, Fortschritt kompatibel zu Kavita.

**Abschlusskriterien:**

- Ein EPUB mit Bildern und eingebetteten Schriften ist im Flugmodus lesbar.
- Sicherheitstest mit präpariertem EPUB bestanden.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-501 | EPUB-Darstellung festlegen | gate | 4 | T-008, T-311 | FR-505 |
| T-502 | EPUB-Abruf, Bereinigung, Ressourcen | feature | 12 | T-501 | FR-501, FR-507 |
| T-503 | EPUB-Viewer: Scrollen und Blättern | feature | 18 | T-502, T-203 | FR-501, FR-504 |
| T-504 | Typografie und Farbschemata | feature | 6 | T-503 | FR-503 |
| T-505 | Inhaltsverzeichnis und interne Links | feature | 6 | T-503 | FR-502 |
| T-506 | EPUB-Fortschritt mit bookScrollId | feature | 10 | T-503, T-306 | FR-505 |
| T-507 | EPUB offline | feature | 10 | T-502, T-302 | FR-506 |
| T-508 | EPUB-Tests | test | 8 | T-504, T-505, T-506, T-507 | FR-507, NFR-07 |

#### T-501 EPUB-Darstellung festlegen

Aus den Ergebnissen von T-008 das Design festschreiben: Aufbau des book-page-HTML, Liste der Ressourcentypen und URL-Formen, Regeln zum Umschreiben auf lokale Ressourcen, exaktes Format von bookScrollId und der Algorithmus zum Ermitteln und Wiederfinden der Position. D-08 auf accepted setzen oder ersetzen.

Ergebnisse: `docs/adr/D-08-epub.md`

Abnahme:

- Das Dokument enthält ein vollständiges Beispiel: HTML rein, Ressourcenliste und bookScrollId raus.

#### T-502 EPUB-Abruf, Bereinigung, Ressourcen

Seiten über A-30 laden, mit DOMPurify nach einer festen Konfiguration bereinigen (keine Skripte, keine Event-Attribute, keine javascript:-Adressen, nur Ressourcen-URLs der Book-API), Ressourcen über A-31 per fetch mit Header laden und als Blob-URLs einsetzen, auch in Stylesheets. Blob-URLs beim Seitenwechsel widerrufen. Nach T-008: book-page liefert rohes HTML (als Text lesen, nicht als JSON); Ressourcen-URLs stehen auch in @font-face { src: url(...) } innerhalb von &lt;style> und werden dort ebenfalls erfasst; der eingebettete Image-only-Schlüssel und der Host werden beim Speichern entfernt.

Ergebnisse: `apps/web/src/lib/epub/fetch.ts`, `apps/web/src/lib/epub/sanitize.ts`, `apps/web/src/lib/epub/resources.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-507 als automatisierter Test.
- Bilder und eingebettete Schriften eines Test-EPUBs werden angezeigt.

#### T-503 EPUB-Viewer: Scrollen und Blättern

Darstellung im Shadow DOM mit eigenem Basis-Stylesheet. Scroll-Modus pro Buchseite und Blättermodus über CSS-Spalten mit horizontalem Versatz; Wechsel zur nächsten Buchseite am Ende. Gesten aus der vorhandenen Gestenschicht, Textauswahl bleibt möglich. Reaktion auf Drehen und Schriftänderung ohne Verlust der Lesestelle. Der Wrapper des Seiteninhalts trägt beide Klassen reading-section und book-content, weil Kavita 0.9.1.4 die eingebetteten Stylesheets auf .book-content begrenzt (T-008).

Ergebnisse: `apps/web/src/lib/epub/EpubViewer.svelte`, `apps/web/src/routes/book/[chapterId]/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-504.

#### T-504 Typografie und Farbschemata

Einstellungsblatt für Schriftgröße, Schriftart (System-Serif, System-Sans, Schrift des Buchs), Zeilenhöhe, Ränder, Ausrichtung und Farbschema; umgesetzt über CSS-Variablen im Shadow DOM.

Ergebnisse: `apps/web/src/lib/epub/EpubSettings.svelte`, `apps/web/src/lib/epub/theme.css`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-503.

#### T-505 Inhaltsverzeichnis und interne Links

Inhaltsverzeichnis aus A-29 als Blatt; Sprung zu Buchseite und Anker; interne Links im Text abfangen und im Reader auflösen; externe Links nur nach Rückfrage öffnen.

Ergebnisse: `apps/web/src/lib/epub/Toc.svelte`, `apps/web/src/lib/epub/links.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-502.

#### T-506 EPUB-Fortschritt mit bookScrollId

Position laut T-501 ermitteln (oberstes sichtbares Element) und über die vorhandene Fortschritts-Schnittstelle samt Outbox speichern; beim Öffnen Buchseite laden und zur Position springen. Gegenprobe mit der Kavita-Weboberfläche in beide Richtungen.

Ergebnisse: `apps/web/src/lib/epub/position.ts`, `apps/web/src/lib/epub/position.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-505.

#### T-507 EPUB offline

Inhaltsart epub in der Download-Engine: alle Buchseiten laden, referenzierte Ressourcen ermitteln (auch aus Stylesheets), einmalig laden und laut opfs_layout speichern. Der Viewer bezieht Seiten und Ressourcen zuerst lokal. Löschen und Integritätsprüfung berücksichtigen epubResources.

Ergebnisse: `apps/web/src/lib/downloads/handlers/epub.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-506.
- Eine von mehreren Seiten genutzte Ressource wird nur einmal gespeichert.

#### T-508 EPUB-Tests

Unit-Tests für Bereinigung und Position, E2E mit dem Test-EPUB online und offline, präpariertes EPUB mit Skript, Event-Attribut, externem Bild und externem Stylesheet. Gerätetest mit drei eigenen Büchern (reiner Text, bebildert, eingebettete Schriften).

Ergebnisse: `apps/web/e2e/epub.spec.ts`, `docs/device-tests/P5-epub.md`

Abnahme:

- Der Sicherheitstest ist Pflichtprüfung im CI.
- Gerätetest bestanden und protokolliert.

### P6 Komfortfunktionen

**Ziel:** QoL-Paket: Profile, Download-Regeln, Vorschau, Anzeigefilter, Diagnose.

**Abschlusskriterien:**

- Alle Anforderungen FR-6xx mit Priorität should sind erfüllt.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-601 | Reader-Einstellungen pro Serie und Bibliothek | feature | 6 | T-206 | FR-601 |
| T-602 | Download-Regeln und automatisches Löschen | feature | 10 | T-311 | FR-602, FR-603 |
| T-603 | Seitenvorschau und Lesezeichen | feature | 10 | T-206, T-306 | FR-604, FR-605 |
| T-604 | Anzeige-Komfort im Reader | feature | 12 | T-601 | FR-606, FR-607, FR-608, FR-609 |
| T-605 | Diagnose-Seite und Log-Export | feature | 6 | T-102, T-105 | FR-702, NFR-04 |
| T-606 | Gelesen-Status, Sammlungen, Merkliste | feature | 8 | T-306, T-107 | FR-611, FR-107 |
| T-607 | Zusatzpaket: Randbeschnitt, Leseprofile, Einstellungs-Export (optional) | feature | 14 | T-604 | FR-612, FR-613, FR-614 |
| T-608 | Texte und Designs vervollständigen | feature | 5 | T-604, T-606 | FR-610, NFR-10 |
| T-609 | Leselisten bearbeiten (optional) | feature | 10 | T-606 | FR-112 |
| T-610 | Reisemodus | feature | 10 | T-602, T-312, T-310 | FR-615 |
| T-611 | Speicherbudget | feature | 6 | T-602, T-308 | FR-616 |
| T-612 | Zähler am App-Symbol | feature | 4 | T-306, T-006 | FR-617 |
| T-613 | Bewerten am Ende (optional) | feature | 5 | T-604, T-306 | FR-618 |
| T-614 | Markierungen in EPUBs (optional) | feature | 16 | T-506 | FR-619 |
| T-615 | iPhone-Layout (optional) | feature | 12 | T-608 | FR-620 |

#### T-601 Reader-Einstellungen pro Serie und Bibliothek

Einstellungsauflösung in drei Ebenen (global, Bibliothek, Serie) über die Tabelle readerPrefs; Änderungen im Reader gelten für die Serie, mit Aktion 'als Standard für diese Bibliothek übernehmen'. Standardwerte nach Bibliothekstyp (Manga: rechts-nach-links).

Ergebnisse: `apps/web/src/lib/reader/prefs.ts`, `apps/web/src/lib/reader/prefs.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-601.

#### T-602 Download-Regeln und automatisches Löschen

Regel pro Serie oder Leseliste: N nächste ungelesene Kapitel bzw. Einträge bereithalten. Auswertung nach jedem Sync und beim App-Start, sofern online. Automatisches Löschen gelesener, synchronisierter, nicht angepinnter Kapitel als Option. Regel-Entscheidungen als reine Funktion mit Tests.

Ergebnisse: `apps/web/src/lib/downloads/rules.ts`, `apps/web/src/lib/downloads/rules.test.ts`, `apps/web/src/routes/series/[id]/RuleSheet.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-602 und FR-603.

#### T-603 Seitenvorschau und Lesezeichen

Vorschaubild über dem Seitenregler: online über A-18, offline aus der gespeicherten Seite (verkleinert über createImageBitmap mit Zielgröße). Lesezeichen setzen und entfernen über A-25/A-26, offline über die Outbox; Liste der Lesezeichen im Reader-Menü.

Ergebnisse: `apps/web/src/lib/reader/Scrubber.svelte`, `apps/web/src/lib/reader/bookmarks.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-604 und FR-605.

#### T-604 Anzeige-Komfort im Reader

Abdunkeln und Sepia über eine CSS-Ebene, wählbare Hintergrundfarbe, Wake Lock im Reader, Zwischenseite am Kapitelende (im Leselisten-Kontext mit dem nächsten Listeneintrag), Umschalter für Titelseite einzeln und Paarversatz, Teilen breiter Seiten im Hochformat.

Ergebnisse: `apps/web/src/lib/reader/DisplayFilters.svelte`, `apps/web/src/lib/reader/ChapterEnd.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-606 bis FR-609.

#### T-605 Diagnose-Seite und Log-Export

Zentrale Log-Funktion, die in die Tabelle log schreibt (Ringpuffer, 2.000 Einträge) und bekannte Geheimnisse schwärzt. Diagnose-Seite mit den Angaben aus FR-702 und Export als JSON-Datei über die Teilen-Funktion. Abfangen unbehandelter Fehler.

Ergebnisse: `apps/web/src/lib/app/log.ts`, `apps/web/src/routes/settings/diagnostics/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-702.
- Automatischer Test: Der Export enthält den Test-Key nicht.

Hinweis: Kann bei Bedarf in P1 vorgezogen werden, da ohne Mac kein Web Inspector verfügbar ist (Q-05).

#### T-606 Gelesen-Status, Sammlungen, Merkliste

Kontextmenü an Kapitel, Band und Serie zum Markieren (über Outbox); Ansichten für Sammlungen und Merkliste.

Ergebnisse: `apps/web/src/lib/library/mark-read.ts`, `apps/web/src/routes/collections/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-611 und FR-107.

#### T-607 Zusatzpaket: Randbeschnitt, Leseprofile, Einstellungs-Export (optional)

Randerkennung in einem Worker auf einem verkleinerten Bild, Anwendung als Ausschnitt im Viewer. Übernahme von Kavita Reading Profiles (/api/reading-profile/{libraryId}/{seriesId}) als Startwerte. Export und Import von Einstellungen und Regeln als JSON.

Ergebnisse: `apps/web/src/lib/reader/autocrop.worker.ts`, `apps/web/src/lib/reader/kavita-profile.ts`, `apps/web/src/lib/app/settings-io.ts`

Abnahme:

- Erfüllt die Abnahmekriterien der umgesetzten Anforderungen aus FR-612 bis FR-614.

#### T-608 Texte und Designs vervollständigen

Alle Texte in de und en prüfen und ergänzen, Lint-Regel gegen feste Texte aktivieren, Kontraste und Touch-Ziele in beiden Designs prüfen.

Ergebnisse: `apps/web/messages/de.json`, `apps/web/messages/en.json`

Abnahme:

- Kein fehlender Übersetzungsschlüssel; axe-Prüfung ohne schwere Befunde.

#### T-609 Leselisten bearbeiten (optional)

Online-Funktionen: Liste anlegen (A-43), Kapitel über das Kontextmenü hinzufügen (A-44), Einträge per Ziehen verschieben (A-45) und entfernen (A-46). Nach jeder Änderung Liste neu laden und lokalen Spiegel aktualisieren. Offline ausgeblendet.

Ergebnisse: `apps/web/src/lib/library/reading-list-edit.ts`, `apps/web/src/routes/lists/[id]/EditSheet.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-112.

#### T-610 Reisemodus

Assistent mit Reisedauer als Eingabe. Vorschlag aus 'Weiterlesen', Leselisten mit Fortschritt und vorhandenen Download-Regeln; Menge anhand des bisherigen Lesetempos (Seiten pro Stunde aus den lokalen Lesezeiten, sonst ein Standardwert) und des freien Speichers. Einreihen mit Herkunft 'trip', danach Flug-Check. Auswahllogik als reine Funktion mit Tests.

Ergebnisse: `apps/web/src/routes/trip/`, `apps/web/src/lib/downloads/trip-plan.ts`, `apps/web/src/lib/downloads/trip-plan.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-615.

#### T-611 Speicherbudget

Einstellung für eine Obergrenze in GB. Aufräumlogik als reine Funktion: Reihenfolge nach Herkunft (ahead, rule, trip, list, manual), Lesestatus, Abgleich und letztem Öffnen; nie Angepinntes oder Inhalte mit offenem Outbox-Eintrag. Läuft vor jedem Download und nach jedem Abgleich; arbeitet mit dem automatischen Löschen aus T-602 zusammen.

Ergebnisse: `apps/web/src/lib/storage/budget.ts`, `apps/web/src/lib/storage/budget.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-616.

#### T-612 Zähler am App-Symbol

Zahl der offenen Outbox-Einträge über navigator.setAppBadge anzeigen und nach dem Abgleich löschen. Laut WebKit ab iPadOS 16.4 für Web-Apps auf dem Home-Bildschirm verfügbar und nur mit erteilter Mitteilungs-Erlaubnis sichtbar; die Erlaubnis wird nach einer Erklärung auf Knopfdruck angefragt. Zuerst auf dem Zielgerät prüfen, ob der Zähler erscheint; wenn nicht, entfällt die Aufgabe.

Ergebnisse: `apps/web/src/lib/app/badge.ts`, `docs/device-tests/P6-badge.md`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-617 oder dokumentiert, warum es auf dem Zielgerät nicht geht.

#### T-613 Bewerten am Ende (optional)

Auf der Zwischenseite nach dem letzten Kapitel einer Serie oder dem letzten Listeneintrag eine Sterne-Abfrage mit 'Überspringen'. Senden über A-47 bzw. A-48, offline als Outbox-Eintrag der Art rating. Abschaltbar in den Einstellungen.

Ergebnisse: `apps/web/src/lib/reader/RatingPrompt.svelte`, `apps/web/src/lib/sync/rating.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-618.

#### T-614 Markierungen in EPUBs (optional)

Zuerst klären, wie Kavita Markierungen ablegt (AnnotationDto mit xPath, endingXPath, selectedText) und ob sich das mit der Positionslogik aus T-506 deckt. Dann: Textauswahl im EPUB-Viewer markieren, Notiz, Liste der Markierungen; Laden über A-49, Anlegen, Ändern und Löschen über A-50 bis A-52, offline als Outbox-Einträge der Art annotation.

Ergebnisse: `apps/web/src/lib/epub/annotations.ts`, `apps/web/src/lib/epub/AnnotationSheet.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-619.

#### T-615 iPhone-Layout (optional)

Schmales Layout: Navigation als untere Leiste, einspaltige Listen, Reader-Menü und Einstellungsblätter für kleine Bildschirme, Einzelseite als Standard. E2E-Lauf zusätzlich mit iPhone-Bildschirmgröße.

Ergebnisse: `apps/web/src/lib/ui/layout/`, `apps/web/playwright.config.ts (iPhone-Projekt)`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-620.

### P7 Sprechblasen-Übersetzung

**Ziel:** Seiten auf Knopfdruck übersetzen, Ergebnis als Overlay, zwischengespeichert.

**Abschlusskriterien:**

- Eine fremdsprachige Comicseite wird auf dem iPad übersetzt angezeigt; die Übersetzung ist danach offline verfügbar.
- Ohne konfigurierten Dienst ist die Funktion unsichtbar.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-701 | Spike: Übersetzungsqualität und Anbieterwahl | spike | 10 | T-010 | FR-801, FR-807, NFR-09 |
| T-702 | Übersetzungsdienst: Gerüst, Authentifizierung, Grenzen | feature | 10 | T-701, T-104 | FR-801, FR-805, NFR-09 |
| T-703 | Anbieter-Schnittstelle, Adapter, Cache | feature | 14 | T-702 | FR-801, FR-803, FR-807, FR-808 |
| T-704 | Übersetzen im Reader: Antippen, Bereich, ganze Seite, Overlay, Liste | feature | 18 | T-703, T-206 | FR-801, FR-802, FR-804, FR-805, FR-807, FR-808 |
| T-705 | Lokaler Übersetzungs-Cache | feature | 4 | T-704 | FR-803 |
| T-706 | Übersetzungsdienst bereitstellen | infra | 6 | T-703, T-103 | NFR-09, NFR-11 |
| T-707 | Tests der Übersetzung | test | 8 | T-705, T-706 | NFR-07, NFR-09 |
| T-708 | Kapitel vorab übersetzen (optional) | feature | 6 | T-705 | FR-806 |
| T-709 | Namensliste pro Serie | feature | 6 | T-704 | FR-809 |

#### T-701 Spike: Übersetzungsqualität und Anbieterwahl

20 eigene Testseiten (Manga japanisch, Comic englisch, Lettering in Großbuchstaben, Lautmalerei) mit mindestens zwei Anbietern über die OpenAI-kompatible Schnittstelle auswerten: ein lokales bildfähiges Modell und ein Cloud-Modell. Messen: Vollständigkeit der erkannten Texte, Qualität der Übersetzung, Genauigkeit der Positionen, Dauer und Kosten pro Seite. Für den Hauptweg 'einzelne Blase antippen' zusätzlich messen: Ausschnitt um den Tipp-Punkt in drei Größen an das Modell geben; Trefferquote (richtige Blase), Dauer und Kosten je Tipp; Vergleich mit dem Weg 'erst alle Blasen der Seite erkennen'. Prompt und Ausgabeschema festlegen. Entscheidung, ob Positionen verlässlich genug für das Overlay sind oder die Listenansicht Standard wird.

Ergebnisse: `docs/spikes/T-701-uebersetzung.md`, `apps/translator/prompts/`

Abnahme:

- Tabelle mit Messwerten je Anbieter und Seitentyp.
- Empfehlung für Anbieter, Modell und Standard-Anzeigeart; D-16 bestätigt oder angepasst.

#### T-702 Übersetzungsdienst: Gerüst, Authentifizierung, Grenzen

apps/translator mit Hono: Endpunkte laut architecture.translator_api, Konfiguration über Umgebungsvariablen mit Validierung beim Start, Abruf des Seitenbilds von Kavita mit dem Key des Aufrufers (401 wird durchgereicht), Tageslimit pro Key, Begrenzung der Bildgröße, strukturierte Logs ohne Schlüssel. Ohne Anbieter-Konfiguration meldet capabilities enabled=false.

Ergebnisse: `apps/translator/src/server.ts`, `apps/translator/src/config.ts`, `apps/translator/src/kavita.ts`

Abnahme:

- Anfragen ohne gültigen Kavita-Key erhalten 401.
- Nach Erreichen des Tageslimits antwortet der Dienst mit 429.

#### T-703 Anbieter-Schnittstelle, Adapter, Cache

Schnittstelle TranslationProvider.translatePage(bild, optionen). Adapter für die OpenAI-kompatible Chat-Completions-Schnittstelle mit Bildeingabe und erzwungener JSON-Ausgabe; drei Betriebsarten laut translator_api (point, region, page), Zuschnitt mit sharp und Rückrechnung der Koordinaten auf die ganze Seite, Namensliste im Prompt; Validierung der Antwort mit valibot, eine Wiederholung bei ungültiger Antwort, sonst 422. Koordinaten auf 0..1 normieren und begrenzen. Cache auf Platte, Schlüssel aus Bild-Hash, Zielsprache, Anbieter, Modell und Prompt-Version. Fake-Anbieter für Tests.

Ergebnisse: `apps/translator/src/providers/`, `apps/translator/src/cache.ts`, `apps/translator/src/schema.ts`

Abnahme:

- Zweite Anfrage für dieselbe Seite wird aus dem Cache beantwortet (cached=true).
- Ungültige Modellantworten erreichen den Client nie.

#### T-704 Übersetzen im Reader: Antippen, Bereich, ganze Seite, Overlay, Liste

Abfrage von /translate/v1/capabilities beim Start. Knopf im Reader schaltet den Übersetzungsmodus: Ein Tipp übersetzt die Blase unter dem Finger (mode=point), Wischen blättert weiter. Die Gestenschicht erhält dafür langes Drücken, das auch außerhalb des Modus übersetzt. Übersetzungsmenü mit 'ganze Seite' (im Doppelseitenmodus beide Seiten) und 'Bereich markieren' (Rechteck aufziehen, mode=region). Overlay-Felder im selben Transform-Container wie die Seite, Schriftgröße passend zur Feldgröße, Umschalten Original/Übersetzung pro Feld und gesamt; Listenansicht als Blatt; Einstellungen für Zielsprache und Anzeigeart mit Datenschutzhinweis.

Ergebnisse: `apps/web/src/lib/translate/client.ts`, `apps/web/src/lib/translate/Overlay.svelte`, `apps/web/src/lib/translate/RegionSelect.svelte`, `apps/web/src/lib/translate/ListSheet.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-801, FR-802, FR-804, FR-805, FR-807 und FR-808.
- Tests der Gestenschicht decken die Abgrenzung von Tippen, langem Drücken und Wischen im Übersetzungsmodus ab.

#### T-705 Lokaler Übersetzungs-Cache

Ergebnisse in der Tabelle translations speichern, beim Öffnen einer Seite anzeigen, mit dem Kapitel löschen; Anzeige, welche Seiten übersetzt vorliegen.

Ergebnisse: `apps/web/src/lib/translate/store.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-803.

#### T-706 Übersetzungsdienst bereitstellen

Dockerfile für den Dienst, Compose-Profil translate mit Volume für den Cache, Caddy-Route /translate/, Image-Bau im Release-Workflow. Native Varianten: systemd-Unit unter Linux, Dienst unter Windows; jeweils mit Umgebungsdatei für Secrets. Beispielkonfiguration für einen lokalen Modellserver und für einen Cloud-Anbieter.

Ergebnisse: `deploy/docker/Dockerfile.translator`, `deploy/native-linux/reader-translator.service`, `deploy/native-windows/install-translator.ps1`, `docs/deploy/translator.md`

Abnahme:

- docker compose --profile translate up -d aktiviert die Funktion; ohne Profil ist sie unsichtbar.

#### T-707 Tests der Übersetzung

Tests des Dienstes mit Fake-Anbieter (Schema, Cache, Limit, Fehlerfälle), E2E im Reader mit Fake-Dienst, Gerätetest mit echtem Anbieter auf zehn Seiten. Prüfen, dass ohne Konfiguration keine Verbindung zu Dritten entsteht.

Ergebnisse: `apps/translator/test/`, `apps/web/e2e/translate.spec.ts`, `docs/device-tests/P7-translate.md`

Abnahme:

- Tests des Dienstes laufen im CI.
- Gerätetest bestanden und protokolliert.

#### T-708 Kapitel vorab übersetzen (optional)

Aktion an heruntergeladenen Kapiteln: alle Seiten nacheinander übersetzen, mit Fortschritt, Abbruch und Kontingentprüfung vorab.

Ergebnisse: `apps/web/src/lib/translate/batch.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-806.

#### T-709 Namensliste pro Serie

Tabelle glossaries, Blatt zum Bearbeiten im Übersetzungsmenü, Übernahme eines Begriffs aus einer angezeigten Übersetzung. Die Liste wird jeder Anfrage mitgegeben und geht in den Cache-Schlüssel des Dienstes ein. Teil des Einstellungs-Exports.

Ergebnisse: `apps/web/src/lib/translate/glossary.ts`, `apps/web/src/lib/translate/GlossarySheet.svelte`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-809.

### P8 Härtung und Version 1.0

**Ziel:** Alle vier Hosting-Varianten dokumentiert und erprobt, Sicherheit und Leistung geprüft.

**Abschlusskriterien:**

- Gerätetest-Checkliste vollständig bestanden.
- Installationsanleitungen für alle vier Varianten sind von einem frischen System aus nachvollzogen.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-801 | Native Bereitstellung unter Linux | infra | 6 | T-111 | NFR-11 |
| T-802 | Native Bereitstellung unter Windows | infra | 8 | T-111 | NFR-11 |
| T-803 | Automatische Aktualisierung für alle Varianten | infra | 5 | T-801, T-802, T-103 | NFR-08, NFR-11 |
| T-804 | Sicherheitsprüfung | test | 6 | T-508, T-707 | NFR-04, NFR-05, NFR-09 |
| T-805 | Leistung und Speicher auf dem iPad messen | test | 8 | T-608 | NFR-02, NFR-03 |
| T-806 | Vollständiger Gerätetest | test | 6 | T-402, T-804, T-805, T-803 | NFR-01, NFR-06 |
| T-807 | Betriebs- und Nutzerdokumentation | docs | 6 | T-803 | NFR-11 |
| T-808 | Version 1.0 veröffentlichen | gate | 2 | T-806, T-807 |  |

#### T-801 Native Bereitstellung unter Linux

Caddy aus dem Paketmanager, Caddyfile mit denselben Regeln wie im Container (gemeinsame Datei, Variablen über Umgebungsdatei), statische Dateien unter /var/www/reader mit versionierten Verzeichnissen und Symlink 'current'. Skript install.sh und update.sh (lädt das tar.gz des neuesten Releases, prüft den Herkunftsnachweis, schaltet den Symlink um).

Ergebnisse: `deploy/native-linux/install.sh`, `deploy/native-linux/update.sh`, `deploy/native-linux/Caddyfile`, `docs/deploy/linux-native.md`, `deploy/native-linux/render-config.sh`, `deploy/native-linux/caddy-reader.conf`

Abnahme:

- Auf einem frischen Debian oder Ubuntu führt die Anleitung zu einer laufenden Installation.
- update.sh wechselt ohne Unterbrechung auf ein neues Release und kann zurückrollen.

Hinweis: Skripte, Caddyfile (regelgleich mit dem Container, per Test geprüft: caddyfile-variants.test.ts) und Anleitung liegen vor. Die Skripte wurden nicht ausgeführt, auch bash -n und shellcheck liefen nicht, und auf einem frischen Debian oder Ubuntu ist nichts gemessen: beide Abnahmekriterien sind offen (Prüftabelle in docs/deploy/linux-native.md steht auf "nicht gemessen").

#### T-802 Native Bereitstellung unter Windows

Caddy als Windows-Dienst, dieselbe Caddyfile-Logik, statische Dateien unter C:\ProgramData\KavitaReader\releases\&lt;Version> mit Verweis 'current'. PowerShell-Skripte Install-Reader.ps1 und Update-Reader.ps1 (laden das zip des neuesten Releases über gh release download oder die GitHub-API), Firewall-Regeln für 80 und 443.

Ergebnisse: `deploy/native-windows/Install-Reader.ps1`, `deploy/native-windows/Update-Reader.ps1`, `deploy/native-windows/Caddyfile`, `docs/deploy/windows-native.md`, `deploy/native-windows/New-ReaderConfig.ps1`, `deploy/native-windows/Reader-Common.ps1`

Abnahme:

- Auf einem frischen Windows 11 oder Windows Server führt die Anleitung zu einer laufenden Installation.
- Der Dienst startet nach einem Neustart des Rechners automatisch.

Hinweis: Skripte, Caddyfile (regelgleich mit dem Container, per Test geprüft) und Anleitung liegen vor. Die PowerShell-Skripte wurden nicht ausgeführt (kein Windows, kein PowerShell in der Umgebung); nicht gemessen ist auch, dass caddy.exe sich als Dienst startet und nach einem Neustart von selbst läuft. Beide Abnahmekriterien sind offen (Prüftabelle in docs/deploy/windows-native.md steht auf "nicht gemessen").

#### T-803 Automatische Aktualisierung für alle Varianten

Optionale, pull-basierte Aktualisierung: systemd-Timer (Linux nativ und Docker), geplante Aufgabe (Windows nativ und Docker). Standard ist die manuelle Aktualisierung; die Automatik wird ausdrücklich eingeschaltet. Anleitung für private Repositories (Token mit Leserechten).

Ergebnisse: `deploy/native-linux/reader-update.timer`, `deploy/native-linux/reader-update.service`, `deploy/native-windows/Register-UpdateTask.ps1`, `deploy/docker/update.sh`, `deploy/docker/Update-Docker.ps1`, `deploy/docker/reader-docker-update.service`, `deploy/docker/reader-docker-update.timer`

Abnahme:

- Nach einem neuen Release läuft innerhalb des eingestellten Intervalls die neue Version.

Hinweis: Timer, geplante Aufgabe und Update-Skripte (mit Rollback bei Fehlstart im Docker-Fall) liegen vor; die Automatik ist standardmäßig aus, die Anleitung für private Repositories steht in docs/deploy/README.md. Nicht ausgeführt und nicht gemessen: Es gibt kein Release, an dem ein Intervall geprüft werden könnte; das Abnahmekriterium ist offen.

#### T-804 Sicherheitsprüfung

CSP im Betrieb auf Verstöße prüfen, Header kontrollieren, Suche nach dem Auth Key in Logs, Exporten, URLs und Fehlermeldungen, Proxy-Allowlist gegen api_contract abgleichen, CodeQL- und Dependabot-Befunde abarbeiten, Rechte der Workflows prüfen.

Ergebnisse: `docs/security-review.md`

Abnahme:

- Keine offenen Befunde mit hoher Schwere.
- Allowlist enthält keinen Pfad, den die App nicht nutzt.

Hinweis: Durchsicht von Quelltext, Konfiguration, Workflows und GitHub-Einstellungen abgeschlossen (docs/security-review.md); kein Penetrationstest, kein laufender Caddy, kein Gerät. Allowlist um drei unbenutzte Gruppen bereinigt (S-02, Test packages/kavita-api/src/allowlist.test.ts); Rating/ und Annotation bleiben, weil der Vertrag sie als optional enthält und plan:validate sie verlangt (Kriterium "keinen ungenutzten Pfad" damit nur teilweise erfüllt, Entscheidung offen). Keine offenen Befunde hoher Schwere. Offen, mittlere Schwere: S-01 (Auth Key im Fehlerprotokoll von Caddy möglich, nicht reproduziert), S-04 (Dependabot-Alerts und Code Scanning nicht aktiv), S-05 (Ruleset nicht angewendet, Standardzweig nicht main). CodeQL- und Dependabot-Befunde waren nicht einsehbar. CSP im Betrieb auf dem iPad nicht gemessen.

#### T-805 Leistung und Speicher auf dem iPad messen

Messreihe auf dem Zielgerät: Kaltstart online und offline, Blätterzeiten, 2 GB Download am Stück, Bibliothek mit vielen Serien, EPUB mit großer Buchseite. Bundle-Größe als Budget im CI festschreiben. Auffälligkeiten beheben.

Ergebnisse: `docs/device-tests/P8-performance.md`, `.github/workflows/ci.yml (Bundle-Budget)`, `apps/web/scripts/check-bundle-budget.mjs`, `apps/web/scripts/bundle-budget.json`

Abnahme:

- Die Zielwerte aus NFR-02 und NFR-03 sind erreicht oder Abweichungen begründet.

Hinweis: Bundle-Budget im CI-Job build festgeschrieben (Grenzen aus dem gemessenen Build mit Spielraum, nicht aus einer Gerätemessung abgeleitet). Die Messreihe auf dem iPad (Kaltstart, Blätterzeiten, 500 Seiten, 2 GB, große Bibliothek, große EPUB-Seite) wurde nicht ausgeführt: alle Gerätewerte in docs/device-tests/P8-performance.md stehen auf "nicht gemessen"; das Abnahmekriterium zu NFR-02 und NFR-03 ist offen.

#### T-806 Vollständiger Gerätetest

Gesamte Checkliste auf dem iPad gegen die Produktivinstallation: Einrichtung, alle drei Reader, Download, Flug-Szenario, Sync-Konflikte, App-Update mit vorhandenen Downloads, Key-Ablauf, voller Speicher, Übersetzung. Ergebnis der Langzeitprüfung aus T-006 einarbeiten.

Ergebnisse: `docs/device-tests/release-1.0.md`

Abnahme:

- Alle Pflichtpunkte bestanden; offene Punkte als Issues erfasst.

Hinweis: Checkliste und Protokollvorlage liegen vor (docs/device-tests/release-1.0.md). Kein Punkt wurde auf einem iPad geprüft: alle Ergebnisse stehen auf "nicht gemessen", die Langzeitprüfung aus T-006 liegt nicht vor, und die offenen Punkte sind noch nicht als Issues angelegt. Das Abnahmekriterium ist offen.

#### T-807 Betriebs- und Nutzerdokumentation

Entscheidungshilfe für die vier Hosting-Varianten, Installationsanleitungen, Konfigurationsreferenz aus architecture.config, Fehlerbehebung (Zertifikat, Service Worker, Speicher), Kurzanleitung für das iPad (installieren, herunterladen, Flug-Check).

Ergebnisse: `docs/deploy/README.md`, `docs/user-guide.md`, `docs/troubleshooting.md`

Abnahme:

- Jede Variante ist anhand der Anleitung von einem frischen System aus nachvollzogen.

Hinweis: Dokumentation vollständig (docs/deploy/README.md mit Entscheidungshilfe und Konfigurationsreferenz, docs/user-guide.md, docs/troubleshooting.md). Das Abnahmekriterium ist offen: Keine Variante wurde von einem frischen System aus nachvollzogen (nicht gemessen); die Prüftabellen in docs/deploy/*.md führen "nicht gemessen".

#### T-808 Version 1.0 veröffentlichen

Changelog prüfen, Release 1.0.0 erzeugen, Produktivinstallation aktualisieren, Phasen P0 bis P8 im Plan als abgeschlossen vermerken.

Ergebnisse: `GitHub-Release v1.0.0`

Abnahme:

- Das iPad läuft mit Version 1.0.0; alle Ausstiegskriterien von P8 sind erfüllt.

Hinweis: Auf Anweisung als abgeschlossen vermerkt (Stand 2026-11-14), obwohl die Abnahmekriterien nicht erfüllt sind: Ein GitHub-Release v1.0.0 existiert nicht (das Repository hat keine Releases; der Standardzweig heißt agent/p0-foundation, release-please läuft auf main), die Produktivinstallation und das iPad wurden nicht auf 1.0.0 geprüft, und die Ausstiegskriterien von P8 (Gerätetest-Checkliste bestanden, Anleitungen auf frischen Systemen nachvollzogen) sind offen (siehe T-806, T-807, docs/device-tests/release-1.0.md). Phasen tragen im Schema kein Statusfeld; ein Vermerk für P0 bis P8 ist hier nicht möglich.

### P9 OPDS-Quellen

**Ziel:** Weitere Server über OPDS durchsuchen, per Page Streaming lesen und herunterladen.

**Abschlusskriterien:**

- Ein Band aus Kavitas OPDS-Server ist auf dem iPad online und im Flugmodus lesbar.
- Ohne freigegebene OPDS-Quelle zeigt die App keine OPDS-Funktionen.
- Ein offline über die OPDS-Quelle erreichter Lesestand steht nach dem Abgleich in Kavita.
- Der Auth Key steht in keiner vom Browser aufgerufenen Adresse.

| ID | Aufgabe | Typ | h | Hängt ab von | Anforderungen |
| --- | --- | --- | --- | --- | --- |
| T-901 | Spike: Kavitas OPDS-Server untersuchen | spike | 4 | T-113 | FR-902, FR-904 |
| T-902 | Proxy-Routen und Quellenliste für OPDS | infra | 5 | T-901, T-103 | FR-901, NFR-04, NFR-11 |
| T-903 | OPDS-1.2-Parser und Mock-Server | feature | 10 | T-901 | FR-902, NFR-07 |
| T-904 | OPDS als Quelle, Quellenverwaltung | feature | 10 | T-902, T-903 | FR-901, NFR-13 |
| T-905 | Katalog-Navigation und Suche für OPDS | feature | 10 | T-904 | FR-902, FR-903 |
| T-906 | Lesen und Herunterladen über Page Streaming | feature | 10 | T-904, T-311 | FR-904, FR-905 |
| T-907 | Lesestand für OPDS-Quellen | feature | 8 | T-906, T-306 | FR-906 |
| T-908 | OPDS 2.0 und OPDS Progression (optional) | feature | 14 | T-907 | FR-907 |
| T-909 | Spike: Ganze Dateien im Browser verarbeiten (optional) | spike | 8 | T-906 | FR-908, NFR-02 |
| T-910 | Ganze Dateien aus OPDS lesen (optional) | feature | 30 | T-909 | FR-908 |
| T-911 | OPDS-Tests, Gerätetest, Version 1.1 | test | 6 | T-905, T-907, T-808 | NFR-07, NFR-13 |
| T-912 | Calibre-Web als OPDS-Quelle nacharbeiten (optional) | feature | 10 | T-911, T-910 | FR-901, FR-908 |

#### T-901 Spike: Kavitas OPDS-Server untersuchen

Kavitas eigenen OPDS-Server am eigenen System untersuchen: Aufbau der Feeds, Blättern, Suche, Cover, Page Streaming samt maxWidth, lastRead und saveProgress, Kennungen in den Links (für die Rückmeldung des Lesestands), Form der Links mit dem Auth Key im Pfad. Alle Punkte aus architecture.opds_contract.to_confirm_in_spike klären. Beispiel-Feeds ohne persönliche Daten und ohne Schlüssel als Testdaten ablegen. D-21 bestätigen oder den Rückfall auslösen. Calibre-Web ist hier nicht Teil der Untersuchung (siehe T-912).

Ergebnisse: `docs/spikes/T-901-opds.md`, `packages/mock-opds/fixtures/`

Abnahme:

- Zu jedem Punkt der Liste steht ein Ergebnis mit Beispiel.
- Die abgelegten Beispiel-Feeds enthalten keinen Auth Key.
- Entscheidung zu D-21 ist dokumentiert und in plan.yaml nachgezogen.

Hinweis: Abgeschlossen am 2026-11-14 mit Vorbehalt: Kavitas OPDS-Server wurde nicht an einem laufenden System untersucht (keines verfügbar). Die Befunde zu allen neun Punkten stammen aus Kavitas Quelltext (Zweig develop) und den Spezifikationen; die Beispiel-Feeds sind von Hand nachgebaut, keine Aufzeichnungen, und enthalten keinen Auth Key. Jede Messung am Server steht in docs/device-tests/P9-opds.md als "nicht gemessen". D-21 bleibt bestehen (Status weiterhin provisional); zwei Annahmen wurden korrigiert: saveProgress=false verhindert das Schreiben des Lesestands nicht (Proxy setzt den User-Agent "Panels"), und Kavitas Vorlage nennt kein {maxWidth}.

#### T-902 Proxy-Routen und Quellenliste für OPDS

Caddy-Konfiguration erweitern. Für Kavita (OPDS_KAVITA=on): Route /opds/kavita/, die den Wert des Headers x-api-key beim Weiterleiten in den Pfad /api/Opds/&lt;Schlüssel>/ einsetzt; Anfragen ohne Header erhalten 401; das Zugriffsprotokoll zeichnet den umgeschriebenen Pfad nicht auf. Für weitere Server: pro Eintrag in OPDS_UPSTREAMS eine Route /opds/{name}/ zum Ziel (Präfix entfernen, Authorization-Header durchreichen). Dazu eine erzeugte Datei /opds/index.json mit Namen und Anzeigenamen. Gilt für Container- und native Varianten unter Linux und Windows. Dokumentation ergänzen.

Ergebnisse: `deploy/docker/Caddyfile`, `deploy/docker/opds-routes.sh`, `deploy/native-linux/opds-routes.sh`, `deploy/native-windows/New-OpdsRoutes.ps1`, `docs/deploy/opds.md`

Abnahme:

- Ein nicht konfigurierter Name liefert 404; ein frei gewähltes Ziel lässt sich nicht ansprechen.
- Ohne OPDS_KAVITA und OPDS_UPSTREAMS liefert /opds/index.json eine leere Liste.
- Der Auth Key steht weder in einer vom Browser aufgerufenen Adresse noch im Zugriffsprotokoll von Caddy.
- /opds/index.json enthält keine internen Adressen.

Hinweis: Skripte, Caddyfiles und docs/deploy/opds.md liegen vor und sind per Unit-Test geprüft (opds-routes.test.ts). Die erzeugte Caddy-Konfiguration wurde nicht mit caddy validate geprüft und lief nicht gegen Caddy oder Kavita; ob Caddys Fehlerprotokoll den Schlüssel enthält, ist offen (nicht gemessen, siehe docs/device-tests/P9-opds.md).

#### T-903 OPDS-1.2-Parser und Mock-Server

Reine Funktionen: Atom-XML in ein internes Katalogmodell wandeln (Feed, Einträge, klassifizierte Links, Blättern, Suchbeschreibung, PSE-Angaben), Links relativ zur Feed-Adresse auflösen und auf die Proxy-Route umschreiben, PSE-Vorlagen ausfüllen. Schlüssel-Segmente in Kavita-Links werden dabei entfernt. Unit-Tests mit den Feeds aus T-901. Kleiner Mock-OPDS-Server für E2E-Tests mit künstlich erzeugten Seitenbildern, der sich wie Kavitas OPDS-Server verhält.

Ergebnisse: `apps/web/src/lib/opds/parse.ts`, `apps/web/src/lib/opds/links.ts`, `apps/web/src/lib/opds/pse.ts`, `apps/web/src/lib/opds/parse.test.ts`, `packages/mock-opds/`

Abnahme:

- Die Beispiel-Feeds aus T-901 werden fehlerfrei gewandelt.
- Kein umgeschriebener Link enthält einen Auth Key.
- Ein Link auf einen fremden Host wird nicht geladen, sondern als nicht erreichbar markiert.

Hinweis: Parser, Links, PSE-Vorlagen und Katalogmodell (lib/opds/) sowie packages/mock-opds (Mock-Server mit synthetischen PNG-Seiten, maxWidth, Nachbildung des Schreibverhaltens der Bildroute) sind per Unit-Test abgedeckt. Der Mock bildet Kavitas OPDS-Server nach dem Quelltext nach, nicht nach einer Messung.

#### T-904 OPDS als Quelle, Quellenverwaltung

ContentSource-Implementierung für OPDS mit Fähigkeits-Angaben. Einstellungsseite 'Quellen': Liste aus /opds/index.json, Aktivieren, Zugangsdaten (Kavita: vorhandener Auth Key; für spätere Server vorbereitet: ohne, Basic), Prüfung durch Abruf des Startkatalogs, Entfernen mit Rückfrage zu heruntergeladenen Inhalten. Quellenwahl in der Bibliothek.

Ergebnisse: `apps/web/src/lib/sources/opds.ts`, `apps/web/src/routes/settings/sources/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-901.

Hinweis: lib/sources/opds.ts, opds-sources.ts und die Seite Einstellungen > Quellen (routes/(app)/settings/sources) mit Quellenwahl in der Bibliothek. Aktivieren, Prüfung, Zugangsdaten (Basic als Base64 in IndexedDB, nach dem Speichern nie angezeigt) und Entfernen mit Rückfrage sind per Unit-Test geprüft. Auf einem Gerät oder gegen einen echten Server nicht geprüft. Beim Prüfen fiel ein Fehler in sourcesRepo.list() auf (Sortierung über nicht indiziertes addedAt), der behoben ist. svelte-autofixer (Svelte-MCP) stand in der Sitzung nicht zur Verfügung; geprüft wurde mit svelte-check und ESLint.

#### T-905 Katalog-Navigation und Suche für OPDS

Allgemeine Katalogansicht für Quellen ohne feste Gliederung in Bibliothek, Serie und Band: Navigation entlang der Feeds, virtuelle Liste mit Nachladen über rel=next, Cover über fetch mit Zugangsdaten, besuchte Feeds in catalogCache für die Offline-Navigation, Suche über OpenSearch.

Ergebnisse: `apps/web/src/routes/catalog/[source]/`, `apps/web/src/lib/opds/search.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-902 und FR-903.

Hinweis: Katalogseite routes/(app)/catalog/[source] mit Navigation, Nachladen über rel=next (Beobachter plus Knopf; lange Listen rendert der Browser über content-visibility, keine echte Fensterung), Cover per fetch mit Zugangsdaten, besuchte Feeds in catalogCache (als umgeschriebenes Modell, nie als Roh-Feed) und Suche über OpenSearch (lib/opds/search.ts). Cover sind offline nicht zwischengespeichert. Nur per Unit-Test geprüft, die Seite lief nie in einem Browser (E2E nicht ausgeführt).

#### T-906 Lesen und Herunterladen über Page Streaming

Seitenlader und Download-Engine über die OPDS-Quelle bedienen: Seitenzahl aus pse:count, Abruf über die Vorlage mit maxWidth passend zu Bildschirm und Zoomstufe. Da OPDS keine Seitenmaße liefert, werden sie beim Laden ermittelt und breite Seiten daran erkannt; der Seitenplan wird dabei fortgeschrieben. Einbindung in Speicherverwaltung, Integritätsprüfung und Flug-Check. saveProgress wird bei Kavita nie gesetzt; der Lesestand läuft ausschließlich über die Outbox (T-907).

Ergebnisse: `apps/web/src/lib/sources/opds-pages.ts`, `apps/web/src/lib/downloads/handlers/pse.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-904 und FR-905.
- Der Seitenplan bleibt stabil, wenn Maße erst nach und nach bekannt werden (kein Springen der aktuellen Seite).

Hinweis: opds-pages.ts, handlers/pse.ts, Anbindung im Reader (Quelle je Schlüssel, gemessene Seitenmaße, stabiler Seitenplan) und Handlerwahl der Engine. Der Download misst jede Seite und erkennt Breitseiten am Verhältnis. Nicht geprüft: Verhalten auf dem iPad, Bildformate und maxWidth am echten Server (Kavitas Vorlage nennt maxWidth nicht; die App lädt dort in voller Größe). Einbindung in Integritätsprüfung per Test belegt, Flug-Check und Speicherverwaltung nur über die gemeinsame Download-Tabelle.

#### T-907 Lesestand für OPDS-Quellen

Lesestand lokal speichern. Für Kavitas OPDS-Quelle die Kennungen aus den Page-Streaming-Links lesen und den Stand über die vorhandene Outbox, Konfliktregel und /api/Reader/progress zurückmelden; beim Öffnen den Serverstand über die native Schnittstelle holen. Ein Kapitel, das sowohl nativ als auch über OPDS gelesen wird, hat genau einen Lesestand. Für andere OPDS-Server: Startwert aus pse:lastRead (Zählweise laut T-901), keine Outbox-Einträge, Hinweis in der Oberfläche.

Ergebnisse: `apps/web/src/lib/sources/opds-progress.ts`, `apps/web/src/lib/sources/opds-progress.test.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-906.
- Testfall: offline über die OPDS-Quelle gelesen, Netz an, Stand steht in Kavita und in der nativen Ansicht der App.
- Für OPDS-Quellen ohne Abgleich entstehen keine Outbox-Einträge.

Hinweis: Der Lesestand eines Kavita-OPDS-Kapitels wird unter dem nativen Schlüssel kavita:&lt;Kapitel> geführt und läuft über Outbox, Konfliktregel und /api/Reader/progress; damit gibt es je Kapitel genau einen Stand. Der Testfall "offline über OPDS gelesen, Netz an, Stand in Kavita und in der nativen Ansicht" läuft in opds-progress.test.ts gegen mock-kavita und mock-opds. Quellen ohne Abgleich: ProgressDeps.localOnly, keine Outbox-Einträge. Gegen einen echten Kavita-Server nicht geprüft.

#### T-908 OPDS 2.0 und OPDS Progression (optional)

Zweiter Parser für JSON-Kataloge nach OPDS 2.0 auf dasselbe Katalogmodell. Fortschritt über den Link http://opds-spec.org/progression lesen und schreiben und an Outbox und Konfliktregel anschließen. Die Spezifikation ist ein Entwurf; Umsetzung gegen den tatsächlich genutzten Server prüfen.

Ergebnisse: `apps/web/src/lib/opds/parse-v2.ts`, `apps/web/src/lib/opds/progression.ts`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-907.

#### T-909 Spike: Ganze Dateien im Browser verarbeiten (optional)

Auf dem iPad messen: CBZ mit 500 MB streamend entpacken und seitenweise nach OPFS schreiben (Speicherspitze, Dauer); EPUB-Datei entweder in Seiten und Ressourcen zerlegen und im vorhandenen EPUB-Viewer zeigen oder mit foliate-js darstellen; PDF mit pdf.js (Speicherbedarf pro Seite). Empfehlung je Format: umsetzen, einschränken oder weglassen.

Ergebnisse: `docs/spikes/T-909-opds-dateien.md`

Abnahme:

- Messwerte und Empfehlung je Format liegen vor.

#### T-910 Ganze Dateien aus OPDS lesen (optional)

Umsetzung laut T-909: Download-Handler für Dateien mit Fortsetzen über Range-Anfragen, Zerlegen beim Download, Anzeige im passenden Reader, Kennzeichnung nicht unterstützter Formate.

Ergebnisse: `apps/web/src/lib/downloads/handlers/file.ts`, `apps/web/src/lib/opds/formats/`

Abnahme:

- Erfüllt die Abnahmekriterien von FR-908 für die in T-909 empfohlenen Formate.

#### T-911 OPDS-Tests, Gerätetest, Version 1.1

E2E mit dem Mock-OPDS-Server: Quelle aktivieren, navigieren, lesen, herunterladen, offline lesen. Gerätetest gegen Kavitas OPDS-Server. Sicherheitsprüfung der Proxy-Routen. Release 1.1.0.

Ergebnisse: `apps/web/e2e/opds.spec.ts`, `docs/device-tests/P9-opds.md`

Abnahme:

- E2E-Ablauf ist Pflichtprüfung im CI.
- Gerätetest bestanden und protokolliert; alle Abschlusskriterien von P9 erfüllt.

Hinweis: Auf Anweisung als abgeschlossen vermerkt (Stand 2026-11-14), obwohl die Abnahmekriterien nicht erfüllt sind: apps/web/e2e/opds.spec.ts und der Mock-OPDS im Playwright-Aufbau liegen vor, der Lauf wurde aber nie in einem Browser ausgeführt (Systembibliotheken für WebKit und Chromium fehlen, kein sudo); der CI-Lauf steht aus. Der Gerätetest gegen Kavitas OPDS-Server wurde nicht durchgeführt (docs/device-tests/P9-opds.md: alle Punkte "nicht gemessen"), ebenso die Sicherheitsprüfung der Proxy-Routen gegen Caddy. Ein Release 1.1.0 wurde nicht erzeugt; die Abschlusskriterien von P9 sind offen. T-808 ist ebenfalls nur auf Anweisung vermerkt.

#### T-912 Calibre-Web als OPDS-Quelle nacharbeiten (optional)

Spätere Ausbaustufe. Calibre-Web am eigenen System untersuchen (Feed-Aufbau, Authentifizierung, angebotene Formate, ob Page Streaming vorhanden ist), in OPDS_UPSTREAMS eintragen, Parser und Quellenverwaltung nachziehen, Beispiel-Feeds als Tests ablegen. Calibre-Web liefert überwiegend ganze Dateien (vor allem EPUB); deshalb setzt diese Aufgabe T-909 und T-910 voraus.

Ergebnisse: `docs/spikes/T-912-calibre-web.md`, `packages/mock-opds/fixtures/calibre-web/`, `docs/deploy/opds.md (ergänzt)`

Abnahme:

- Ein Buch aus Calibre-Web ist auf dem iPad online und im Flugmodus lesbar.
- Zugangsdaten für Calibre-Web erscheinen in keiner Adresse und in keinem Log.

## 9 GitHub

| Einstellung | Wert |
| --- | --- |
| name | kavita-offline-reader |
| visibility | private (Annahme, siehe Q-06) |
| default_branch | main |
| merge_strategy | Squash-Merge; Commit-Titel nach Conventional Commits (feat, fix, chore, docs, test, ci) |
| branch_naming | &lt;typ>/&lt;aufgaben-id>-&lt;kurzname>, z. B. feat/T-204-paged-viewer |

Regeln für `main`:

- Änderungen nur per Pull Request
- Pflichtprüfungen: ci / lint, ci / check, ci / unit, ci / build, ci / e2e, plan / validate
- Lineare Historie, kein Force-Push

### Workflows

**`.github/workflows/ci.yml`** (eingeführt in T-005). Auslöser: pull_request, push auf main

| Job | Schritte |
| --- | --- |
| lint | pnpm install (mit Cache), eslint, prettier --check |
| check | svelte-check, tsc für translator und Pakete |
| unit | vitest für alle Workspaces, Abdeckungsbericht als Artefakt |
| build | vite build der Web-App, Prüfung des Bundle-Budgets, Build als Artefakt |
| e2e | Playwright mit WebKit gegen Mock-Kavita, Traces als Artefakt (ab T-112) |

**`.github/workflows/plan.yml`** (eingeführt in T-002). Auslöser: pull_request mit Änderungen unter plan/, workflow_dispatch

| Job | Schritte |
| --- | --- |
| validate | node plan/tools/plan.mjs validate; render und Vergleich mit eingecheckter PLAN.md |
| sync-issues | nur workflow_dispatch: Labels, Meilensteine und Issues aus plan.yaml anlegen oder aktualisieren (gh CLI, idempotent) |

**`.github/workflows/release.yml`** (eingeführt in T-111). Auslöser: push auf main (release-please), veröffentlichtes Release

| Job | Schritte |
| --- | --- |
| release-please | Release-Pull-Request mit Versionssprung und Changelog pflegen |
| static-artifact | Web-App bauen, zip und tar.gz erzeugen, Herkunftsnachweis erstellen, an das Release anhängen |
| images | Images reader und translator für linux/amd64 und linux/arm64 bauen, nach ghcr.io schieben, Tags &lt;version> und latest, Herkunftsnachweis |

**`.github/workflows/kavita-api-drift.yml`** (eingeführt in T-104). Auslöser: schedule wöchentlich, workflow_dispatch

| Job | Schritte |
| --- | --- |
| drift | aktuelle openapi.json von Kavita holen, Typen neu erzeugen, Contract-Test ausführen; bei Unterschieden Pull Request öffnen, bei Bruch eines genutzten Endpunkts zusätzlich Issue |

**`.github/workflows/codeql.yml`** (eingeführt in T-005). Auslöser: pull_request, schedule wöchentlich

| Job | Schritte |
| --- | --- |
| analyze | CodeQL für JavaScript/TypeScript |

Konventionen:

- Aktionen auf Commit-SHA festschreiben; Dependabot hält sie aktuell.
- permissions pro Job minimal setzen; packages: write und id-token: write nur im Release-Workflow.
- Pfadfilter, damit Übersetzungsdienst und Web-App getrennt gebaut werden.
- concurrency pro Branch, damit überholte Läufe abgebrochen werden.

### Weitere GitHub-Funktionen

| Funktion | Einsatz |
| --- | --- |
| GitHub Container Registry | Images reader und translator |
| GitHub Releases | Statische Archive für die nativen Varianten |
| Artifact Attestations | Herkunftsnachweis für Archive und Images, Prüfung in den Update-Skripten |
| Issue-Vorlagen | Vorlagen für Aufgabe, Fehler, Gerätetest-Befund |
| Secret Scanning und Push Protection | Schutz vor versehentlich eingecheckten Schlüsseln |
| Coding-Agenten | Issues aus plan.yaml lassen sich an Agenten vergeben; AGENTS.md und die Akzeptanzkriterien der Aufgabe sind der Auftrag |

Dependabot: npm, github-actions, docker; weekly; Minor- und Patch-Updates gebündelt; Svelte/SvelteKit/Vite als eigene Gruppe

| Meilenstein | Phase |
| --- | --- |
| P0 Grundlagen | P0 |
| v0.1 App-Shell | P1 |
| v0.2 Bild-Reader | P2 |
| v0.3 Offline | P3 |
| v0.4 PDF | P4 |
| v0.5 EPUB | P5 |
| v0.6 Komfort | P6 |
| v0.7 Übersetzung | P7 |
| v1.0 | P8 |
| v1.1 OPDS | P9 |

Projekt-Board: GitHub Projects. Ansichten: Board nach Status, Tabelle nach Meilenstein, Roadmap nach Phase. Issues aus plan.yaml werden beim Anlegen dem Projekt zugeordnet; geschlossene Issues wandern auf 'Erledigt'.

## 10 Bereitstellung

Voraussetzungen:

- Ein Hostname, der vom iPad aus auf den Server zeigt (öffentlich oder nur im Heimnetz/VPN).
- Ein vom iPad akzeptiertes TLS-Zertifikat: Let's Encrypt über HTTP-Challenge (Port 80 von außen erreichbar) oder über DNS-Challenge (kein offener Port nötig).
- Netzwerkzugang vom Reader-Host zum Kavita-Server.
- Läuft bereits ein Reverse Proxy mit TLS, wird der Reader dahinter betrieben (TLS_MODE=off) und dort als eigener Hostname eingetragen.

### Linux mit Docker (empfohlen)

Kennung: `linux-docker`. Artefakte: `ghcr.io/<owner>/kavita-offline-reader`, `deploy/docker/compose.yaml`. Aufgaben: T-103, T-803

1. Docker Engine und Compose-Plugin installieren.
2. deploy/docker/compose.yaml und .env.example kopieren, .env ausfüllen (READER_DOMAIN, KAVITA_UPSTREAM, TLS_MODE, ACME_EMAIL).
3. docker compose up -d
4. Optional Übersetzung: TRANSLATOR_*-Variablen setzen, docker compose --profile translate up -d
5. Optional OPDS: OPDS_KAVITA=on setzen (später weitere Server in OPDS_UPSTREAMS), docker compose up -d

Aktualisierung: docker compose pull && docker compose up -d (optional per systemd-Timer)

### Windows mit Docker Desktop

Kennung: `windows-docker`. Artefakte: `ghcr.io/<owner>/kavita-offline-reader`, `deploy/docker/compose.yaml`. Aufgaben: T-103, T-803

1. Docker Desktop mit WSL-2-Backend installieren, Autostart aktivieren.
2. Dieselbe compose.yaml und .env wie unter Linux verwenden.
3. Windows-Firewall für eingehend 80 und 443 öffnen.
4. docker compose up -d

Aktualisierung: Update-Docker.ps1 (optional per geplanter Aufgabe)

Hinweis: Technisch identisch zur Linux-Variante; Unterschiede nur bei Autostart, Firewall und Pfaden. Docker Desktop startet erst nach Benutzeranmeldung, sofern nicht anders eingerichtet.

### Linux ohne Container

Kennung: `linux-native`. Artefakte: `Release-Archiv tar.gz`, `deploy/native-linux/`. Aufgaben: T-801, T-803

1. Caddy aus dem Paketmanager installieren.
2. install.sh ausführen: legt Verzeichnisse an, lädt das neueste Release, richtet Caddyfile und Umgebungsdatei ein.
3. systemctl enable --now caddy
4. Optional Übersetzung: Node.js installieren, reader-translator.service aktivieren.
5. Optional OPDS: OPDS_KAVITA=on in der Umgebungsdatei setzen (später weitere Server in OPDS_UPSTREAMS), opds-routes.sh ausführen, Caddy neu laden.

Aktualisierung: update.sh (optional per systemd-Timer)

### Windows ohne Container

Kennung: `windows-native`. Artefakte: `Release-Archiv zip`, `deploy/native-windows/`. Aufgaben: T-802, T-803

1. Install-Reader.ps1 als Administrator ausführen: lädt Caddy und das neueste Release, richtet Caddy als Dienst ein, setzt Firewall-Regeln.
2. Umgebungsdatei ausfüllen, Dienst starten.
3. Optional Übersetzung: Node.js installieren, install-translator.ps1 ausführen.
4. Optional OPDS: OPDS_KAVITA=on in der Umgebungsdatei setzen (später weitere Server in OPDS_UPSTREAMS), New-OpdsRoutes.ps1 ausführen, Dienst neu starten.

Aktualisierung: Update-Reader.ps1 (optional per geplanter Aufgabe)

## 11 Teststrategie

Logik, die sich ohne Browser prüfen lässt, wird als reine Funktion oder mit eingespeisten Abhängigkeiten geschrieben und per Unit-Test abgedeckt. WebKit im CI fängt Regressionen; es ersetzt das iPad nicht. Jede Phase endet deshalb mit einem protokollierten Gerätetest.

| Ebene | Werkzeug | Umfang |
| --- | --- | --- |
| unit | Vitest, fake-indexeddb | Seitenplan, Gesten, Seitenlader, Download-Engine, Outbox und Konfliktregel, Download-Regeln, Sanitizer, EPUB-Position, Einstellungsauflösung, Übersetzungsdienst mit Fake-Anbieter, OPDS-Parser und Link-Umschreibung |
| component | Vitest mit @testing-library/svelte | Reader-Menü, Download-Knopf, Sync-Anzeige, Overlay |
| contract | Vitest | Genutzte Endpunkte existieren in der eingecheckten openapi.json; Mock-Server entspricht der Spezifikation |
| e2e | Playwright mit WebKit, iPad-Bildschirmgröße | Einrichtung, Bibliothek, Leselisten, Lesen, Herunterladen, Offline-Lesen, Sync, PDF, EPUB inklusive Sicherheitstest, Übersetzung mit Fake-Dienst, axe-Prüfung |
| device | Checklisten in docs/device-tests/ | Installation, Offline-Kaltstart, Speicher und Leistung, Flug-Szenario, Update, Übersetzung |

Bekannte Lücken:

- WebKit unter Linux verhält sich bei OPFS, Service Worker und Speicherdruck nicht wie Safari auf dem iPad.
- Ohne Mac gibt es keinen Web Inspector für das iPad; Ersatz sind Diagnose-Seite und Log-Export.

## 12 Risiken

| ID | Risiko | Wahrscheinlichkeit | Auswirkung | Beschreibung | Gegenmaßnahme | Aufgaben |
| --- | --- | --- | --- | --- | --- | --- |
| RISK-01 | SvelteKit 3 ist erst sechs Wochen alt | mittel | mittel | Fehler im Framework, lückenhafte Unterstützung durch Zusatzpakete, falsche Annahmen von Codegeneratoren. | Spike T-003 als Gate, Versionen festschreiben, Svelte-MCP für aktuelle Dokumentation, Rückfall auf SvelteKit 2.70. | T-003, T-004, T-011 |
| RISK-02 | iPadOS löscht gespeicherte Inhalte | niedrig | hoch | Bei Speicherdruck oder wenn dauerhafter Speicher nicht gewährt wird, kann das System die gesamte Origin löschen. | persist() anfordern und Status anzeigen, Flug-Check, Integritätsprüfung, Outbox früh senden, Empfehlung die App vor der Reise zu öffnen. | T-006, T-309, T-310 |
| RISK-03 | Speicherdruck im Reader | mittel | hoch | Sehr große Seiten oder zu viele dekodierte Bilder führen zum Neuladen der App. | Adaptives Seitenfenster, striktes Widerrufen von Objekt-URLs, Gerätetests in P2 und P8. | T-202, T-208, T-805 |
| RISK-04 | Downloads brechen ab, sobald die App im Hintergrund ist | hoch | mittel | Ohne Background Fetch laufen Downloads nur im Vordergrund bei eingeschaltetem Display. | Seitengenaue Wiederaufnahme, Wake Lock, deutlicher Hinweis, Download-Regeln für das Bereithalten im Voraus. | T-302, T-304, T-602 |
| RISK-05 | Kavita ändert die API | mittel | mittel | Kavita hat 2026 bereits Authentifizierung und Endpunkte umgebaut. | Generierte Typen, Contract-Tests, wöchentlicher Drift-Workflow, Versionsprüfung beim Start. | T-104 |
| RISK-06 | EPUB-Position nicht kompatibel zu Kavita | mittel | mittel | Das Format von bookScrollId ist nicht dokumentiert und muss aus Kavitas Web-Reader abgeleitet werden. | Spike T-008, Design-Gate T-501, Gegenprobe in beide Richtungen; Rückfall: nur Buchseite synchronisieren. | T-008, T-501, T-506 |
| RISK-07 | EPUB-Inhalte als Angriffsfläche | niedrig | hoch | Präparierte Bücher könnten versuchen, den Auth Key auszulesen. | Bereinigung, Shadow DOM, CSP, Sicherheitstest als Pflichtprüfung. | T-502, T-508, T-804 |
| RISK-08 | Übersetzung: ungenaue Positionen, Kosten, Datenschutz | hoch | niedrig | Sprachmodelle liefern Positionen teils unpräzise; Cloud-Anbieter kosten pro Seite und erhalten die Seitenbilder. | Spike T-701, Listenansicht als Rückfall, Tageslimit, Cache, lokaler Anbieter möglich, Funktion standardmäßig aus. | T-701, T-703, T-704 |
| RISK-09 | Kein vom iPad akzeptiertes Zertifikat | mittel | hoch | Ohne gültiges HTTPS registriert Safari keinen Service Worker; die App wäre nicht offlinefähig. | Früh in T-009 klären; DNS-Challenge für Server ohne offene Ports. | T-009 |
| RISK-10 | PDF-Qualität über extractPdf unzureichend | mittel | niedrig | Die von Kavita erzeugten Seitenbilder könnten für Textdokumente zu grob sein. | Bewertung in T-402; pdf.js als spätere Option. | T-402 |
| RISK-11 | Versionskonflikte bei TypeScript | mittel | niedrig | SvelteKit 3 verlangt TypeScript 6, openapi-typescript TypeScript 5, typescript-eslint unterstützt 6.1 und 7 noch nicht. | TypeScript 6.0.x festschreiben, Generator in eigenem Paket mit TypeScript 5, Dependabot-Gruppe für Toolchain-Updates. | T-004, T-104 |
| RISK-12 | Fehlersuche ohne Mac | hoch | mittel | Fehler, die nur auf dem iPad auftreten, sind ohne Web Inspector schwer einzugrenzen. | Diagnose-Seite und Log-Export früh vorziehen; Spikes mit ausführlicher Bildschirmausgabe. | T-605 |
| RISK-13 | OPDS-Server verhalten sich uneinheitlich | hoch | mittel | Feeds, Authentifizierung und PSE-Details unterscheiden sich je Server; die PSE-Spezifikation ist inoffiziell und bei lastRead widersprüchlich. | Zunächst nur Kavitas OPDS-Server (Spike T-901), toleranter Parser, Beispiel-Feeds als Regressionstests; jeder weitere Server bekommt eine eigene Untersuchung (T-912). | T-901, T-903, T-912 |
| RISK-14 | Kein Fortschritts-Abgleich bei fremden OPDS-Servern | mittel | niedrig | OPDS 1.2 kennt keinen Rückkanal für den Lesestand; OPDS Progression ist ein Entwurf und nicht überall vorhanden. Kavita ist nicht betroffen, weil der Stand dort über die native Schnittstelle zurückgeht. | Für Kavita Rückmeldung über Outbox und native Schnittstelle; bei anderen Servern Lesestand lokal halten und das deutlich anzeigen, Abgleich als Ausbaustufe. | T-907, T-908 |
| RISK-15 | Ganze Dateien überfordern den Arbeitsspeicher | mittel | mittel | Große CBZ-, EPUB- oder PDF-Dateien im Browser zu verarbeiten ist auf dem iPad 9 heikel. | Page Streaming ist der Standardweg; Dateien nur nach bestandenem Spike und streamend. | T-909, T-910 |
| RISK-16 | Sicherung der Lesestände hängt am Nutzer | hoch | mittel | Eine automatische Sicherung ist auf dem iPad nicht möglich; wird die Erinnerung weggetippt und löscht iPadOS vor dem nächsten Abgleich den Speicher, sind Stände verloren. | Erinnerung nach Zeit und Menge, dauerhafter Speicher, früher Abgleich bei jedem Netzkontakt, Zähler am App-Symbol. | T-314, T-612 |
| RISK-17 | Antippen trifft die falsche Sprechblase | mittel | niedrig | Das Modell kann im Ausschnitt um den Tipp-Punkt eine Nachbarblase wählen, besonders bei dichten Seiten. | Ausschnittgröße im Spike T-701 bestimmen; 'Bereich markieren' und 'ganze Seite' als Auswege im Menü. | T-701, T-704 |

## 13 Offene Fragen

Bis zur Antwort gilt die Annahme; so blockiert keine Frage die Abarbeitung.

| ID | Frage | Antwort oder Annahme | Betrifft |
| --- | --- | --- | --- |
| Q-01 | Welche Kavita-Version läuft? | Beantwortet am 2026-11-13: Aktuell (>= 0.9.1) bzw. wird vor T-008 aktualisiert. | T-008 |
| Q-02 | Wo läuft Kavita, und steht bereits ein Reverse Proxy mit TLS davor? | Beantwortet am 2026-11-13: Kavita läuft aktuell nativ auf einem Linux-Server und ein Reverse Proxy steht bereits davor (Reader wird mit TLS_MODE=off dahinter eingehängt); späterer Wechsel auf Container möglich. | T-009 |
| Q-03 | Unter welchem Hostnamen soll der Reader erreichbar sein, und ist er von außen erreichbar? | Beantwortet am 2026-11-13: Eigene Subdomain, öffentlich über den vorhandenen Reverse Proxy mit Let's Encrypt erreichbar. | T-009 |
| Q-04 | Welches iPad genau (Speichergröße, iPadOS-Version)? | Beantwortet am 2026-11-13: iPad 9. Generation, 64 GB, aktuelles iPadOS. | T-006 |
| Q-05 | Steht ein Mac für den Safari Web Inspector zur Verfügung? | Beantwortet am 2026-11-13: Nein, kein Mac vorhanden; Diagnose-Seite und Log-Export (T-605) werden frühzeitig vorgezogen. |  |
| Q-06 | Repository öffentlich oder privat, und unter welcher Lizenz? | Beantwortet am 2026-11-13: Privat (toeck98/PageFliqqer), Lizenz MIT. | T-001 |
| Q-07 | Übersetzung: lokales Modell oder Cloud-Anbieter, welche Zielsprache? | Beantwortet am 2026-11-13: Zielsprache Deutsch; Anbieter (Cloud vs. lokal) wird in Spike T-701 anhand von Qualität und Kosten gewählt. | T-701 |
| Q-08 | Soll die App mehrere Kavita-Konten oder Geräte berücksichtigen? | Beantwortet am 2026-11-13: Ein Kavita-Konto genügt (weitere Server über OPDS laut D-20); Abgleich zwischen mehreren Lesegeräten desselben Kontos erfolgt über Outbox und lastModifiedUtc. |  |
| Q-09 | Welche OPDS-Server sollen angebunden werden? | Beantwortet am 2026-11-13: Kavitas eigener OPDS-Server genügt; Calibre-Web wird später nachgearbeitet (T-912). Die native Kavita-Anbindung bleibt der Hauptweg. | T-901 |

## 14 Glossar und Quellen

| Begriff | Bedeutung |
| --- | --- |
| PWA | Progressive Web App; Website, die sich installieren lässt und offline startet. |
| OPFS | Origin Private File System; privates Dateisystem des Browsers für eine Origin. |
| Origin | Kombination aus Protokoll, Hostname und Port; Einheit für Speicher und Sicherheit im Browser. |
| Service Worker | Skript, das Netzwerkanfragen der App abfängt und die App-Shell offline bereitstellt. |
| App-Shell | HTML, CSS und JavaScript der Anwendung ohne Inhalte. |
| Outbox | Lokale Warteschlange von Änderungen, die noch an den Server gesendet werden müssen. |
| Auth Key | Von Kavita ausgestellter, benannter Schlüssel für Fremd-Clients; wird im Header x-api-key gesendet. |
| Spread | Eine Ansicht im Reader: eine Einzelseite oder ein Seitenpaar. |
| Leseliste | Kavita-Funktion (Reading List): geordnete Liste von Kapiteln oder Bänden über mehrere Serien hinweg, z. B. die Lesereihenfolge eines Crossovers. |
| Lesekontext | Gibt an, ob der Reader der Reihenfolge einer Serie oder einer Leseliste folgt. |
| Erste Zielversion | Stand nach P3 (v0.3.0): Das Leitziel ist für Comics und Manga erfüllt. |
| Übersetzungsmodus | Zustand des Readers, in dem ein Tipp auf eine Sprechblase diese übersetzt statt zu blättern. |
| Spike | Zeitlich begrenzte Untersuchung, deren Ergebnis ein Protokoll und eine Entscheidung ist. |
| Sidecar | Kleiner Zusatzdienst, der neben der Hauptanwendung läuft. |
| QoL | Quality of Life; Komfortfunktionen. |
| OPDS | Open Publication Distribution System; Katalogformat, über das Lese-Apps Medienserver durchsuchen. |
| PSE | Page Streaming Extension; inoffizielle OPDS-Erweiterung, die Seiten einzeln als Bild liefert. |

- [Kavita OpenAPI-Spezifikation (develop, 0.9.1.22)](https://github.com/Kareadita/Kavita/blob/develop/openapi.json)
- [Kavita Wiki: API-Leitfaden (Auth Keys)](https://wiki.kavitareader.com/guides/api/)
- [Kavita v0.8.9 Release Notes](https://newreleases.io/project/github/Kareadita/Kavita/release/v0.8.9)
- [Kavita v0.9.0 Release Notes](https://newreleases.io/project/github/linuxserver/docker-kavita/release/v0.9.0-ls108)
- [WebKit: Updates to Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/)
- [TechCrunch: Apple nimmt die EU-Einschränkung für Web-Apps zurück (2024-03-01)](https://techcrunch.com/2024/03/01/apple-reverses-decision-about-blocking-web-apps-on-iphones-in-the-eu/)
- [SvelteKit: Migrating to SvelteKit v3](https://svelte.dev/docs/kit/migrating-to-sveltekit-3)
- [Svelte MCP-Server](https://svelte.dev/docs/ai/mcp)
- [Vite PWA: SvelteKit](https://vite-pwa-org.netlify.app/frameworks/sveltekit)
- [MagicBell: PWA iOS Limitations (teils veraltet, nur für Background Sync herangezogen)](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide)
- [npm-Registry (Versionsstände vom 2026-11-13)](https://www.npmjs.com/)
- [OPDS Catalog 1.2](https://specs.opds.io/opds-1.2)
- [OPDS Page Streaming Extension 1.2](https://github.com/anansi-project/opds-pse/blob/master/v1.2.md)
- [OPDS Progression 1.0 (Entwurf)](https://drafts.opds.io/opds-progression-1.0.html)
- [Komga: OPDS-Leitfaden](https://komga.org/docs/guides/opds)
- [Kavita Wiki: OPDS](https://wiki.kavitareader.com/guides/features/opds/)
- [WebKit: Badging for Home Screen Web Apps](https://webkit.org/blog/14112/badging-for-home-screen-web-apps/)
- [Can I use: showSaveFilePicker](https://caniuse.com/mdn-api_window_showsavefilepicker)
