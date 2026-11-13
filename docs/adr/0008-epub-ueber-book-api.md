# ADR 0008: EPUB über Kavitas Book-API statt eigener EPUB-Engine

- Plan-Entscheidung: D-08
- Status: **vorläufig (Gate T-011 offen).** Entwurf, keine Entscheidung.
- Abhängig von: Spike T-008 (`docs/spikes/T-008-kavita-api.md`)

## Kriterium für die Bestätigung

`book-page`-HTML, Ressourcen-URLs und `bookScrollId` sind am Server bestätigt und lassen sich ohne Verlust
speichern und wiederfinden.

## Stand der Belege

Aus dem Quelltext belegt: Das HTML stammt von Kavita, `bookScrollId` ist ein XPath, Ressourcen-URLs tragen einen
eingebetteten Image-only-Schlüssel und kleingeschriebene Pfade (beim Speichern entfernen bzw. umschreiben). Nicht
belegt: Messung am Server.

## Vorgesehene Entscheidung nach der Messung

Bei Bestätigung `accepted` und T-501 mit den Befunden konkretisieren. Die Bereinigung des eingebetteten Schlüssels
ist Pflicht.
