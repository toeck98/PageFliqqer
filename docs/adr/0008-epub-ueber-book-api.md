# ADR 0008: EPUB über Kavitas Book-API statt eigener EPUB-Engine

- Plan-Entscheidung: D-08
- Status: **vorläufig (Gate T-011 offen).** Durch Messung gestützt, aber noch keine Entscheidung.
- Abhängig von: Spike T-008 (`docs/spikes/T-008-kavita-api.md`)

## Kriterium für die Bestätigung

`book-page`-HTML, Ressourcen-URLs und `bookScrollId` sind am Server bestätigt und lassen sich ohne Verlust
speichern und wiederfinden.

## Stand der Belege

Gemessen am 2026-11-13 an Kavita 0.9.1.4 (EPUB mit 19 Seiten):

- `book-info`, `chapters` (Inhaltsverzeichnis) und `book-page` liefern 200.
- `book-page` liefert **rohes HTML als Text**, nicht als JSON-String (Beginn z. B. `<div class=" calibre"><style>…`).
- Eingebettete Stylesheets sind auf **`.book-content`** begrenzt (`.book-content .calibre`), nicht auf
  `.reading-section`. Der Wrapper im Viewer (T-503) setzt daher beide Klassen: `reading-section book-content`.
- Ressourcen-URLs haben die Form `//<HOST>/api/book/<id>/book-resources?apiKey=<IMAGE_ONLY_KEY>&file=…` (kleingeschriebener
  Pfad, protokollrelativ, eingebetteter Image-only-Schlüssel). Sie stehen nicht nur in `src`/`href`, sondern auch in
  `@font-face { src: url(…) }` innerhalb von `<style>`.
- `book-resources` antwortet auch nur mit Header `x-api-key` (200, `image/jpeg`).

Aus dem Quelltext (nicht am Server gemessen): `bookScrollId` ist ein XPath mit Gerüst-Präfix-Behandlung; interne
Links tragen `kavita-page`/`kavita-part`.

**Nicht gemessen:** Format und Wiederfinden von `bookScrollId` (im Probelauf `null`), Schreiben des Lesestands für
EPUB, Link-Attribute, Verhalten bei mehreren Büchern.

## Folgen für T-502/T-503

1. Antwort als Text lesen, nicht als JSON parsen.
2. Ressourcen in Attributen **und** in CSS (`url(…)`, `@font-face`) erfassen, laden und auf lokale Pfade umschreiben.
3. Image-only-Schlüssel und Host beim Speichern entfernen (Pflicht, auch in Stylesheets).
4. Wrapper mit `reading-section book-content`.

## Vorgesehene Entscheidung

Nach Messung von `bookScrollId` und des Schreibwegs `accepted` setzen und T-501 mit den Befunden konkretisieren.
Die Bereinigung des eingebetteten Schlüssels ist Pflicht.
