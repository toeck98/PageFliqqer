# D-08: EPUB-Darstellung über Kavitas Book-API (Design, T-501)

- Plan-Entscheidung: D-08 (dazu D-19 Sicherheit, D-13 Touch-Ziele nur am Rand)
- Aufgabe: T-501 (Gate), umgesetzt in T-502 (Abruf, Bereinigung, Ressourcen), T-506 (Position) und T-507 (offline)
- Anforderungen: FR-501, FR-505, FR-506, FR-507
- Quelle der Messwerte: `docs/spikes/T-008-kavita-api.md`, Kavita 0.9.1.4 (2026-11-13), EPUB mit 19 Seiten
- Ergänzt [ADR 0008](0008-epub-ueber-book-api.md) (Entwurf mit Belegen) um das vollständige Design.

## Status

**Design festgeschrieben, `status` von D-08 bleibt `provisional`.** Der Plan verlangt für `accepted` ein am
Server bestätigtes `bookScrollId` (Gegenprobe mit der Kavita-Weboberfläche in beide Richtungen, T-506). Diese
Messung liegt **nicht** vor; sie steht in der Tabelle unten ausdrücklich als „nicht gemessen“. Die Teile des
Designs, die auf Messung beruhen (HTML, Ressourcen-URLs), sind fest. Die Teile, die nur auf dem Quelltext von
Kavita beruhen (`bookScrollId`, Link-Attribute), sind als Annahme gekennzeichnet und im Code so gebaut, dass
ein abweichendes Format ohne Datenverlust gelesen wird (siehe „Wiederfinden“).

| Gegenstand                                          | Stand                                                                 |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| `book-page` liefert rohes HTML als Text             | gemessen (T-008)                                                      |
| Stylesheets auf `.book-content` begrenzt            | gemessen (T-008)                                                      |
| Ressourcen-URLs mit Host und Schlüssel, auch in CSS | gemessen (T-008)                                                      |
| `book-resources` genügt der Header `x-api-key`      | gemessen (T-008)                                                      |
| Format von `bookScrollId` (XPath, `id(...)`)        | Quelltext von Kavita, **nicht gemessen** (im Probelauf war es `null`) |
| Gerüst-Präfix, das die Weboberfläche abschneidet    | **nicht gemessen**, Wortlaut unbekannt; Lesen toleriert jedes Präfix  |
| Schreiben des Lesestands für EPUB (A-20) am Server  | **nicht gemessen**                                                    |
| Link-Attribute `kavita-page` / `kavita-part`        | Quelltext von Kavita, **nicht gemessen**                              |
| Verhalten von DOMPurify im Browser (WebKit/iPad)    | **nicht gemessen** (E2E in T-508)                                     |

## 1. Aufbau des `book-page`-HTML

`GET /api/Book/{chapterId}/book-page?page=n` (A-30, `page` nullbasiert) liefert **rohes HTML als Text**, kein
JSON-String. Der Client liest die Antwort als Text (`api.bookPage`). Beginnt der Text mit `"`, gilt er als
JSON-String (Rückfall für den Quelltext von `develop`) und wird entpackt; HTML beginnt nie mit `"`.

- Der Inhalt ist ein Fragment ohne `<html>`/`<body>`. Gemessen beginnt es mit `<div class=" calibre"><style>…`.
- Eingebettete Stylesheets stehen in `<style>` im Fragment und sind auf **`.book-content`** begrenzt
  (`.book-content .calibre { … }`), nicht auf `.reading-section`. Der Wrapper im Viewer (T-503) trägt deshalb beide
  Klassen: `reading-section book-content`.
- Interne Links trägt Kavita laut Quelltext als `href="javascript:void(0)"` mit `kavita-page` und `kavita-part`.
  Das `javascript:`-Ziel wird bei der Bereinigung entfernt, die beiden Attribute bleiben für T-505 erhalten.
- Das HTML ist **nicht vertrauenswürdig** (D-19) und enthält einen Schlüssel (Abschnitt 3).

## 2. Ressourcen und URL-Formen

Form (gemessen): `//<Host>/api/book/<chapterId>/book-resources?apiKey=<Image-only-Schlüssel>&file=<Name>`

- protokollrelativ, Pfad kleingeschrieben (`/api/book/`, die Allowlist des Proxys kennt `/api/Book/`),
  `file` URL-kodiert, eingebetteter Image-only-Schlüssel im Query. Zwischen den Parametern kann `&` oder `&amp;`
  stehen.
- **Fundstellen**, die erfasst werden:
  1. Attribute `src`, `href` und `xlink:href` (Bilder, SVG-`image`),
  2. `url(...)` in `<style>`-Elementen, insbesondere `@font-face { src: url(…) }` (Schriften),
  3. `url(...)` in `style`-Attributen.
- **Nicht erfasst** werden `srcset`, `<link>`, `<video>`/`<audio>`/`<source>`, `<object>`/`<embed>`/`<iframe>` und
  `@import`: Die Bereinigung entfernt diese Elemente bzw. Attribute, es gibt nichts zum Laden. Kavita fügt
  Stylesheets selbst als `<style>` ein; ein verbliebenes `<link rel="stylesheet">` wäre ungestylt. Tritt das in
  einem echten Buch auf, wird es in T-503 nachgezogen.
- Ressourcentypen: Bilder (PNG, JPEG, GIF, WebP, AVIF, SVG), Schriften (WOFF, WOFF2, TTF, OTF, EOT). Der Typ kommt
  aus `Content-Type` der Antwort, sonst nach Dateiendung (`guessMime`).
- Geladen wird über **A-31** mit dem Header `x-api-key`, nie mit dem `apiKey` aus dem HTML und nie von dem Host
  aus dem HTML: Host und Schlüssel der URL spielen für uns keine Rolle, nur `file` und die Kapitelkennung.

## 3. Umschreiben auf lokale Ressourcen (Regeln)

`localizeBookHtml(html, chapterId)` (`lib/epub/resources.ts`) wird **vor dem Speichern und vor jeder Anzeige**
angewendet und ist idempotent.

1. Eine Adresse gilt als Ressource dieses Buchs, wenn Pfad `/api/book/<id>/book-resources` (ohne Beachtung der
   Schreibweise), `<id>` = Kapitelkennung und `file` nicht leer ist. Host und Schema sind beliebig.
2. Sie wird zu `epub-res:<kodierter Name>` umgeschrieben (`encodeURIComponent`, zusätzlich `! ' ( ) *`
   prozentkodiert; das Ergebnis enthält nur `[A-Za-z0-9%._~-]`). In CSS steht es ohne Anführungszeichen:
   `url(epub-res:fonts%2Fbuch.woff2)`.
3. **Host und Schlüssel verschwinden vollständig**, auch in `<style>` und `style`-Attributen. Eine Adresse mit
   `apiKey`, die keine Ressource dieses Buchs ist (anderes Kapitel, anderer Pfad), wird entfernt (Attribut weg,
   in CSS `none`), nie gespeichert. Bleibt nach dem Umschreiben in CSS noch ein `apikey=` stehen (etwa durch
   `u\72l(`-Verschleierung), wird dieser CSS-Text verworfen.
4. Andere Adressen (fremde Hosts, relative Links) bleiben unverändert im gespeicherten HTML. Sie sind ohne
   Schlüssel und werden bei der Anzeige von der Bereinigung entfernt.
5. Kommentare werden nicht mitgespeichert.
6. **Ressourcenname** ist der dekodierte Wert von `file`. Er ist der Schlüssel in `epubResources`
   (`[chapterId+file]`). Der **Pfad** liegt laut `opfs_layout` unter `epub/res/{hash}` mit
   `hash` = SHA-1 des Namens (UTF-8) als Hex; die Seite unter `epub/pages/{page}.html`.
7. **Anzeige:** Ressourcen werden lokal gelesen (Eintrag in `epubResources` und Datei), sonst über A-31 geladen und
   als **Blob-URL** eingesetzt, in Attributen und CSS. Unauffindbare Ressourcen werden `about:blank`. Beim
   Seitenwechsel widerruft `release()` alle URLs der Seite (D-10).

## 4. Reihenfolge und Sicherheit (D-19, FR-507)

Anzeige (`lib/epub/fetch.ts`, `loadEpubPage`):

```
lokal lesen oder A-30  →  localizeBookHtml  →  BEREINIGEN  →  Ressourcen laden  →  Blob-URLs einsetzen
```

Es wird erst bereinigt, dann erst eine URL eingesetzt, und nur Ressourcen, die die Bereinigung übrig lässt,
werden geladen. Auch Gespeichertes wird bereinigt (gespeichert ist unbereinigt, `opfs_layout`).

Die Bereinigung (`lib/epub/sanitize.ts`) hat zwei Stufen:

1. `scrubHtml`: DOM-freie Vorstufe. Entfernt `script` und `iframe` samt Inhalt, `object`, `embed`, `link`, `meta`,
   `base`, Formularelemente, Medienelemente, SVG-`use`/`foreignObject`/Animationen, alle `on*`-Attribute, `srcset`,
   `poster`, `style`-Adressen außer erlaubten Zielen, Tags mit unmöglichem Namen. Adressen sind eine Positivliste:
   `epub-res:`, `#fragment` und `data:`-Rasterbilder und -Schriften (kein SVG, kein HTML); bei Links zusätzlich `http(s)` und `mailto`.
   Kein Ersatz für Stufe 2.
2. DOMPurify mit fester Konfiguration `EPUB_PURIFY_CONFIG` (HTML und SVG ohne Skript- und Ladeelemente,
   `ALLOWED_URI_REGEXP` auf dieselbe Positivliste, `FORCE_BODY`, keine `data-*`-Attribute, `kavita-page` und
   `kavita-part` erlaubt) und Hooks für Adressen, `style`-Inhalte und `rel="noopener noreferrer"` an Links.
   **Ohne DOM wirft `createEpubSanitizer`** (`SanitizerUnavailableError`), statt ungeprüft durchzureichen.

Ergänzend gelten Shadow DOM (T-503) und die CSP ohne Inline-Skripte (T-103). Externe Links öffnen nur nach
Rückfrage (T-505).

**Nachweis:** Die Unit-Tests (Node, ohne DOM) führen Stufe 1 vollständig mit einem feindlichen Test-EPUB aus
(Skript, Event-Attribut, `javascript:`, externes Bild, Stylesheet, Schrift) und prüfen Konfiguration und Hooks mit
Attrappen. Dass DOMPurify im Browser genau diese Konfiguration umsetzt, ist **nicht gemessen** und gehört zu den
E2E-Tests mit WebKit (T-508).

## 5. `bookScrollId`

### Format (Annahme laut Kavita-Quelltext, siehe Status)

`bookScrollId` ist der XPath des obersten sichtbaren Elements der Buchseite, gebildet wie in Kavitas
Weboberfläche (`getXPathTo`):

- Hat das Element oder ein Vorfahr eine `id`: `id("<id>")`, gefolgt von den restlichen Schritten.
- Sonst Schritte `TAG[n]` ab der Wurzel; `TAG` großgeschrieben, `n` zählt gleichnamige Element-Geschwister ab 1.
- Kavita schneidet vor dem Speichern das Gerüst-Präfix der eigenen Seite ab (`descopeBookReaderXpath`) und setzt es
  beim Laden wieder auf; beginnt der Pfad mit `id(`, bleibt er unverändert.

**Unsere Schreibweise:** relativ zum Inhaltselement (der Wrapper mit `reading-section book-content`, selbst nicht
Teil des Pfads), also ohne Gerüst-Präfix, in der Form `//TAG[n]/TAG[n]` bzw. `id("<id>")/TAG[n]`. Eine `id` wird nur
verwendet, wenn sie unter der Wurzel **eindeutig** ist (Bücher wiederholen `id`s), und nur ohne `"` und `\`.
`pageNum` ist die nullbasierte Buchseite (A-20); der Offset in Pixeln bleibt lokal und geht nicht an Kavita.

### Ermitteln (oberstes sichtbares Element)

`describePosition` (`lib/epub/position.ts`), rein über einen Baum-Adapter und Rechtecke:

1. Kandidaten sind Nachfahren der Wurzel mit den Tags `DIV P UL OL LI A IMG H1–H6 SPAN BLOCKQUOTE SECTION FIGURE
PRE TABLE TR` (Kavitas Liste plus gängige Blöcke); Elemente ohne Ausdehnung zählen nicht.
2. Sichtbar ist ein Kandidat, dessen **Anfang** im Sichtfenster liegt (Scroll-Modus: `top`, Spaltenmodus: `left`).
   Gewählt wird der mit dem kleinsten Anfang; bei gleichem Anfang der **tiefste** (spätere in Dokumentreihenfolge).
3. Beginnt kein Kandidat im Fenster (ein langer Absatz füllt es), gilt der letzte, der den Rand überspannt; sein
   Versatz (Pixel) wird lokal gemerkt.
4. Daraus entsteht die `bookScrollId` (`scrollIdOf`); für die Wurzel selbst oder ein fremdes Element `null`, dann
   gilt nur die Seite.

### Wiederfinden

`resolveScrollId` liest auch Werte, die die Weboberfläche geschrieben hat:

1. Mit `id(...)` (auch `//*[@id="…"]`): Element mit dieser `id` suchen, darunter den Schritten folgen. Bricht der
   Pfad ab, gilt das tiefste erreichte Element (Abweichung höchstens der Rest des Absatzes, FR-505).
2. Ohne `id`: Pfad ab der Wurzel. Passt er nicht (anderes Gerüst-Präfix), werden **führende Schritte
   nacheinander weggelassen**, der längste passende Rest gewinnt. So ist das unbekannte Präfix der
   Weboberfläche kein Problem; führendes `/`, `//`, fehlende Indizes und Kleinschreibung werden toleriert.
3. Findet sich nichts, bleibt es bei der Seite (`pageNum`), ohne Fehler.

Zum Scrollen: `scrollDeltaTo(rect, viewport, offset)` liefert die Verschiebung, die zur aktuellen Scrollposition
addiert wird; `clampScroll` begrenzt sie.

**Offen (T-506):** Gegenprobe am Server in beide Richtungen. Zu prüfen: Wie Kavita unseren Wert bei `//…` ohne
Präfix wieder aufsetzt, und ob es beim Lesen unseres `id(...)` immer trifft.

## 6. Offline (FR-506)

`epubHandler` (`lib/downloads/handlers/epub.ts`): eine Einheit ist eine Buchseite. Je Schritt: Seite über A-30
laden, umschreiben, alle Ressourcen laden, **Seite zuletzt schreiben** (eine Seite mit Eintrag und Datei gilt damit
als vollständig samt Ressourcen). Eine von mehreren Seiten genutzte Ressource wird auch bei paralleler Bearbeitung
nur einmal geladen und gespeichert (gemeinsamer laufender Abruf je Name); die Bytes zählt der Schritt, der sie
schreibt. Eine Ressource, die der Server nicht kennt (404), wird übersprungen und nicht erneut versucht; jeder andere
Fehler wiederholt den Schritt. Integritätsprüfung und Löschen berücksichtigen `epubResources` bereits (T-309).

## 7. Vollständiges Beispiel: HTML rein, Ressourcenliste und `bookScrollId` raus

**Eingabe** (`book-page?page=0` des Kapitels 401; Host und Schlüssel sind Platzhalter, Zeilenumbrüche der Lesbarkeit
halber):

```html
<div class=" calibre">
  <style>
    @font-face {
      font-family: 'Buch';
      src: url(//reader.example.test/api/book/401/book-resources?apiKey=IMAGE-ONLY-KEY&file=fonts/buch.woff2)
        format('woff2');
    }
    .book-content .calibre {
      font-family: 'Buch';
    }
  </style>
  <h2 id="kap-1">Erster Abschnitt</h2>
  <p>Ein erfundener Absatz.</p>
  <p>
    Zweiter Absatz mit Bild:
    <img
      src="//reader.example.test/api/book/401/book-resources?apiKey=IMAGE-ONLY-KEY&amp;file=Images%2Fcover.png"
      alt="Bild"
    />
  </p>
  <p><a href="javascript:void(0)" kavita-page="2" kavita-part="kap-2">Weiter</a></p>
</div>
```

**Ressourcenliste** (Reihenfolge des Auftretens, ohne Doppelte) und Ablage:

| `file`             | Pfad (`opfs_layout`)                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| `fonts/buch.woff2` | `/v1/chapters/kavita_401/epub/res/9d179ddd253fdc540e83eef49e3dfa68d9ac979f` |
| `Images/cover.png` | `/v1/chapters/kavita_401/epub/res/db13ca96b8c76e2df1fb464484ecc0fee7779483` |

Die Hashes sind SHA-1 über den Namen (`resourceHash`). Geladen wird jede Datei einmal über
`GET /api/Book/401/book-resources?file=<Name>` mit Header `x-api-key`.

**Gespeichert** unter `/v1/chapters/kavita_401/epub/pages/0.html` (kein Host, kein Schlüssel):

```html
<div class=" calibre">
  <style>
    @font-face {
      font-family: 'Buch';
      src: url(epub-res:fonts%2Fbuch.woff2) format('woff2');
    }
    .book-content .calibre {
      font-family: 'Buch';
    }
  </style>
  <h2 id="kap-1">Erster Abschnitt</h2>
  <p>Ein erfundener Absatz.</p>
  <p>Zweiter Absatz mit Bild: <img src="epub-res:Images%2Fcover.png" alt="Bild" /></p>
  <p><a href="javascript:void(0)" kavita-page="2" kavita-part="kap-2">Weiter</a></p>
</div>
```

**Zur Anzeige** (nach Stufe 1 der Bereinigung; DOMPurify folgt im Browser): `javascript:void(0)` am Link ist entfernt,
`kavita-page`/`kavita-part` bleiben; `epub-res:…` wird danach durch `blob:…` ersetzt.

**`bookScrollId`** für eine Seite mit dieser Struktur (Wurzel = Wrapper; Höhen: Überschrift 60 px, zwei Absätze,
Sichtfenster 400 px hoch), berechnet mit `describePosition`:

| Oberkante des Sichtfensters | oberstes sichtbares Element | `bookScrollId` (`pageNum` = 0) |
| --------------------------- | --------------------------- | ------------------------------ |
| 0 px                        | `<h2 id="kap-1">`           | `id("kap-1")`                  |
| 260 px                      | zweites `<p>`               | `//DIV[1]/P[2]`                |
| 560 px                      | `<a>` im dritten `<p>`      | `//DIV[1]/P[3]/A[1]`           |

Wiederfinden: `//DIV[1]/P[2]` trifft das zweite `<p>` unter dem ersten `<div>`; derselbe Pfad mit einem anderen
Gerüst-Präfix, etwa `//BODY/DIV[1]/APP[1]/DIV[1]/DIV[1]/P[2]`, trifft durch Weglassen der führenden Schritte
dasselbe Element.

Die Werte stammen aus dem Lauf der Funktionen `localizeBookHtml`, `resourceHash`, `scrubHtml` und `describePosition`
(Tests: `resources.test.ts`, `sanitize.test.ts`, `position.test.ts`).

## Folgen

- Der Image-only-Schlüssel wird nie gespeichert (Pflicht aus T-008); Auth Key bleibt im Header.
- `ContentSource` bekommt `bookInfo`, `bookChapters`, `fetchBookPage`, `fetchBookResource` und die Fähigkeit
  `epub`; kavita-api die Funktionen `bookInfo`, `bookChapters`, `bookPage`, `bookResource` (A-28 bis A-31).
- Zu klären, bevor D-08 `accepted` wird: Gegenprobe von `bookScrollId` am Server (T-506) und Messung von
  DOMPurify im WebKit (T-508).
