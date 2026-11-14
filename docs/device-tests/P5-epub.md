# Gerätetest P5 – EPUB-Reader (iPad & echter Kavita-Server)

Referenz: `T-508`, `FR-501`–`FR-507`, `D-08`

## Status

**nicht gemessen** (CI/Entwicklungsumgebung läuft ausschließlich gegen `mock-kavita` und Desktop-Chromium/WebKit; echte iPad-Hardware und ein produktiver Kavita-Server stehen hier nicht zur Verfügung).

## Prüfliste für den manuellen Gerätetest

| Nr. | Prüfpunkt                                    | Erwartetes Ergebnis                                                                                  | Ergebnis       |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Echte EPUB-Bücher über Kavita laden          | HTML, eingebettete Bilder und Schriftarten (`@font-face`) werden sauber im Shadow DOM dargestellt    | nicht gemessen |
| 2   | Spalten-Modus (`paged`) auf iPad             | Wisch- und Tippzonen blättern spaltenweise ohne Textauswahl zu stören; keine abgeschnittenen Zeilen  | nicht gemessen |
| 3   | Scroll-Modus (`scroll`) auf iPad             | Flüssiges vertikales Scrollen mit Touch-Trägheit                                                     | nicht gemessen |
| 4   | Typografie & Themes                          | Schriftgröße, Zeilenabstand, Rand, Ausrichtung, Hell/Sepia/Dunkel wirken sofort und bleiben erhalten | nicht gemessen |
| 5   | Inhaltsverzeichnis & interne Links           | Sprung zu Kapiteln/Fußnoten funktioniert; externe Links öffnen erst nach Rückfrage                   | nicht gemessen |
| 6   | Cross-Check `bookScrollId` mit Kavita-Web-UI | Lesestelle aus PageFliqqer öffnet in Kavita-Web-UI (und umgekehrt) am selben Absatz                  | nicht gemessen |
| 7   | Offline-Download & Flugmodus                 | Heruntergeladenes EPUB inklusive aller eingebetteten Ressourcen vollständig im Flugmodus lesbar      | nicht gemessen |
