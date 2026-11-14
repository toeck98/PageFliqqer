# Fixtures für den OPDS-Client (T-901)

**Alle Dateien hier sind synthetisch. Keine ist die Aufzeichnung eines Servers.**

- `kavita/*.xml` sind nach dem Quelltext von Kavitas OPDS-Server (`OpdsService.cs`, `OPDSController.cs` und die
  `Feed*`-Klassen, Zweig `develop`, abgerufen 2026-11-14) von Hand nachgebaut: Elementreihenfolge,
  Namensräume, Link-Beziehungen, Vorlagen und die Form der Kennungen folgen diesem Quelltext. Die Inhalte (Titel,
  Autor, Kennungen, Größen) sind frei erfunden und stehen in Beziehung zu den Testdaten von `mock-kavita`
  (Bibliothek 1, Serie 1 und 2, Kapitel 101 und 102).
  Wie eine echte Antwort eines laufenden Servers (zum Beispiel 0.9.1.4) aussieht, ist **nicht gemessen**.
- `generic/spec-example.xml` ist von Hand nach der OPDS-1.2- und der OPDS-PSE-1.2-Spezifikation geschrieben und
  deckt Fälle ab, die Kavita nicht erzeugt (relative und fremde Hosts, `{maxWidth}`, Schlüssel im Query).

## Kein echter Schlüssel

Wo ein Auth Key stehen würde, steht der Platzhalter `fixture-key-0000000000000000`. Er ist kein Schlüssel. Der
Test `apps/web/src/lib/opds/parse.test.ts` prüft, dass in den Fixtures kein anderes Schlüsselsegment vorkommt.
Neue Fixtures, die aus einem echten Server stammen, müssen vorher bereinigt werden: Schlüssel, Titel und Pfade der
eigenen Bibliothek und alles Persönliche entfernen.
