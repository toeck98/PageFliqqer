# PageFliqqer auf dem iPad: Kurzanleitung

Für Leserinnen und Leser. Wer den Server einrichtet, liest [docs/deploy/README.md](deploy/README.md). Bei Problemen:
[troubleshooting.md](troubleshooting.md).

PageFliqqer liest Comics, Manga, PDFs und EPUBs aus deinem Kavita-Server, auch ohne Netz, und meldet deinen Lesestand
zurück an Kavita, sobald du wieder online bist. Es braucht keinen App Store und kein Apple-Konto.

> Diese Anleitung beschreibt, wie die App gedacht ist. **Auf einem iPad wurde sie noch nicht Schritt für Schritt
> nachvollzogen** (siehe [Gerätetest Release 1.0](device-tests/release-1.0.md)); die Bezeichnungen stammen aus den
> Textdateien der App.

## 1. Installieren (einmalig, ca. 2 Minuten)

1. Öffne **Safari** (nicht einen anderen Browser) und rufe die Adresse auf, die dir der Betreiber gegeben hat, z. B.
   `https://reader.example.org`. Es darf **keine Zertifikatswarnung** erscheinen. Erscheint eine, brich ab und frag den
   Betreiber (ohne gültiges Zertifikat arbeitet die App nicht offline).
2. Tippe auf **Teilen** (Quadrat mit Pfeil) und wähle **„Zum Home-Bildschirm“**. Bestätige mit **„Hinzufügen“**.
3. Starte PageFliqqer **vom Home-Bildschirm** aus. Nur so läuft die App im Vollbild und der Speicher bleibt zuverlässiger
   erhalten. Die App erinnert dich mit dem Hinweis „Als App installieren“ daran.
4. Beim ersten Start fragt die App nach einem **Auth Key** („Mit Kavita verbinden“):
   - Öffne Kavita im Browser, gehe zu deinen **Benutzereinstellungen** › **„Auth Keys verwalten“** und lege einen neuen
     Schlüssel an.
   - Kopiere ihn, wechsle zu PageFliqqer und tippe auf **„Aus der Zwischenablage einfügen“** (oder füge ihn von Hand ein),
     dann **„Verbinden“**.
   - Es erscheint „Verbunden als <dein Name>“.

Den Auth Key gibst du nur hier ein. Er bleibt auf dem Gerät und geht nur an deinen Kavita-Server. Gib ihn niemandem weiter
und poste ihn nie in Fehlerberichten.

Läuft der Schlüssel ab oder wird er widerrufen, meldet die App das. Lege in Kavita einen neuen an und trage ihn in den
Einstellungen ein; deine Downloads und offenen Lesestände bleiben dabei erhalten.

## 2. Lesen

- **Bibliothek**, **Leselisten**, **Suche** und **Start** („Weiterlesen“) erreichst du über die Hauptnavigation.
- Tippe auf eine Serie, dann auf ein Kapitel. Im Reader blätterst du mit Wischen oder Tippen auf den Seitenrand; tippe in
  die Mitte, um das Menü zu zeigen (Zoom, Doppelseiten, Leserichtung, Helligkeit).
- PDFs und EPUBs öffnen im jeweils passenden Reader. Bei EPUB stellst du Schrift, Abstand und Farbschema (Hell, Sepia,
  Dunkel) ein.
- Dein Lesestand wird laufend an Kavita gemeldet. Ohne Netz merkt sich die App ihn und meldet ihn später nach
  (Sync-Anzeige in der Kopfzeile: „Aktuell“ oder „Synchronisiere …“).

## 3. Herunterladen (Lesen ohne Netz)

1. Öffne die Serie oder Leseliste und tippe auf **„Herunterladen“** beim Kapitel, auf **„Band herunterladen“**,
   **„Serie herunterladen“** oder **„Liste herunterladen“**. In einer Leseliste lädt **„Ab hier herunterladen“** nur
   den gewählten Eintrag und die folgenden.
2. Den Fortschritt siehst du unter **Downloads**. Die App lädt am zuverlässigsten **im Vordergrund**: Bleib in der App und
   lass das iPad nicht sperren (Schalter „Display während aktiver Downloads wach halten“). Im Hintergrund pausiert iPadOS
   den Download; er macht im Vordergrund seitengenau weiter.
3. Ein Kapitel ist offline lesbar, wenn es das Zeichen **„Heruntergeladen“** trägt.
4. Mit **„Immer eins voraus“** im Reader lädt die App das nächste Kapitel beim Lesen automatisch nach.
5. Vor einer Reise hilft der **Reisemodus**: Du gibst an, wie lange du unterwegs bist, und die App schlägt vor, was du
   mitnimmst, passend zu deinem Lesetempo und dem freien Speicher.
6. Speicher verwalten: **Einstellungen › Speicherverwaltung** zeigt Belegung und freien Platz je Serie. Hier lässt du
   Downloads löschen und mit **„Dateien prüfen“** auf Vollständigkeit kontrollieren.

Nicht lesbar offline: Dateiformate, die die App nicht darstellen kann (z. B. CBR); die App zeigt das vor dem Download an.

## 4. Flug-Check (vor jeder Reise)

Öffne den **Flug-Check** (Startseite oder Einstellungen). Er prüft fünf Punkte:

| Punkt                                 | Was er bedeutet                                                                                                                                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. App-Shell im Cache                 | Die App startet auch ohne Netz. Wenn nicht: Seite einmal online neu laden.                                                                                                                          |
| 2. Dauerhafter Speicher               | iPadOS räumt den Speicher der App nicht von allein auf. Wenn nicht bestätigt: Abschnitt 1 prüfen (vom Home-Bildschirm starten) oder in der Speicherverwaltung **„Dauerhaften Speicher anfordern“**. |
| 3. Downloads vollständig & unversehrt | Alle heruntergeladenen Kapitel sind vollständig. Sonst: erneut herunterladen.                                                                                                                       |
| 4. Lesestände abgeglichen             | Kavita hat alle deine Lesestände. Sonst: online gehen und warten, bis die Anzeige „Aktuell“ zeigt.                                                                                                  |
| 5. Auth Key gültig                    | Der Schlüssel läuft nicht gerade ab.                                                                                                                                                                |

**Bestanden** heißt bereit; **Hinweis** und **Handlungsbedarf** nennen, was zu tun ist. Dann **„Erneut prüfen“**.

Ein sicherer Test: Schalte den **Flugmodus** ein, beende die App im App-Umschalter und starte sie neu. Die Startseite zeigt dann
nur heruntergeladene Serien (und ein Offline-Zeichen); ein heruntergeladenes Kapitel lässt sich lesen.

## 5. Zurück im Netz und Sicherungskopie

- Sobald du wieder online bist, gleicht die App automatisch ab. Prüfe die Anzeige in der Kopfzeile; Details siehst du im
  Sync-Blatt („Synchronisation & Sicherung“).
- Liest du längere Zeit ohne Netz, fragt die App nach einiger Zeit **„Lesestände zwischensichern?“**. Tippe **„Sicherung
  teilen / speichern“** und speichere die Datei in „Dateien“. Im Notfall (z. B. App-Daten gelöscht) spielst du sie im
  Sync-Blatt mit **„Sicherung einspielen“** wieder ein. Die Sicherung enthält deine Lesestände, **nicht** den Auth Key.

## 6. Updates der App

Wenn der Betreiber eine neue Version bereitstellt, zeigt die App **„Neue Version verfügbar.“** Tippe auf **„Jetzt
aktualisieren“**. Laufen Downloads, wartet die App oder fragt nach; unterbrochene Downloads setzen danach fort. Deine
Downloads und Lesestände sollen dabei erhalten bleiben (auf dem iPad **nicht gemessen**). Unter **Einstellungen › Diagnose**
steht die installierte Version.

## 7. Übersetzung (nur wenn der Betreiber sie eingerichtet hat)

Gibt es im Reader einen Übersetzungsknopf, tippst du im Übersetzungsmodus auf eine Sprechblase. Die Seite oder ein Ausschnitt
geht dabei an den Übersetzungsdienst deines Betreibers und, je nach Einrichtung, an einen Modell-Anbieter; **Einstellungen**
nennen Anbieter und Modell. Ohne Dienst gibt es keinen Knopf und nichts verlässt deinen Server.

## 8. Weitere Quellen (OPDS, nur wenn der Betreiber sie freigegeben hat)

Unter **Einstellungen › Quellen (OPDS)** stehen die Quellen, die dein Betreiber freigegeben hat (zum Beispiel Kavitas
OPDS-Server). Mit **Aktivieren und prüfen** schaltest du eine Quelle ein; sie erscheint dann in der **Bibliothek** unter
„Quellen“. Weitere Server kann nur der Betreiber eintragen, nicht die App.

Der Katalog einer Quelle hat keine feste Gliederung: Du blätterst entlang der Einträge, lange Listen laden beim Scrollen
nach, und wo der Server eine Suche anbietet, gibt es ein Suchfeld. Besuchte Seiten bleiben ohne Netz sichtbar. Einträge,
die der Server nur als ganze Datei anbietet, sind als „nicht lesbar“ gekennzeichnet. Lesen und Herunterladen
funktionieren wie bei Kavita. Bei Kavitas OPDS-Quelle landet der Lesestand wie gewohnt in Kavita; bei anderen Servern
bleibt er auf dem iPad, und der Reader weist darauf hin. Entfernst du eine Quelle, fragt die App, ob die
heruntergeladenen Inhalte mitgelöscht werden. Auf dem iPad ist das alles **nicht gemessen** (`docs/device-tests/P9-opds.md`).

## 9. Wenn etwas nicht klappt

Schau zuerst in die [Fehlerbehebung](troubleshooting.md). Für eine Meldung an den Betreiber: **Einstellungen › Diagnose** zeigt
Version, Speicherstatus und Protokoll; das Protokoll enthält deinen Auth Key nicht (er wird geschwärzt), sollte aber trotzdem
nur an Personen gehen, denen du vertraust.
