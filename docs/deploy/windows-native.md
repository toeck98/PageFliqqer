# Installation ohne Container unter Windows (Windows 11, Windows Server)

Aufgabe T-802 (NFR-11). Caddy läuft als Windows-Dienst `KavitaReader` und liefert die gebaute App aus
`C:\ProgramData\KavitaReader` aus. Die Regeln entsprechen dem Container (`deploy/native-windows/Caddyfile` und
`deploy/docker/Caddyfile` sind regelgleich; ein Test prüft das). Welche Variante zu Ihnen passt, steht in
[README.md](README.md).

> **Stand der Erprobung:** Die Skripte wurden geschrieben, aber **nicht auf Windows ausgeführt** (in der
> Entwicklungsumgebung gab es weder Windows noch PowerShell). Insbesondere ist **nicht gemessen**, dass `caddy.exe`
> sich unter dem Dienststeuerungs-Manager (`New-Service` mit `caddy run`) ordnungsgemäß als Dienst melden kann; die
> Caddy-Dokumentation ist dafür die Quelle (`caddyserver.com/docs/running`), und das Skript prüft nach dem Start, ob
> der Dienst „Running“ erreicht. Fällt das durch, hilft Abschnitt „Fehlersuche“. Die Abnahmekriterien („Auf einem
> frischen Windows 11 oder Windows Server führt die Anleitung zu einer laufenden Installation“, „Der Dienst startet
> nach einem Neustart automatisch“) sind damit offen.

## Voraussetzungen

- Windows 11 oder Windows Server 2022 oder neuer, Windows PowerShell 5.1 oder PowerShell 7, **Administrator**-Rechte.
- Ein eigener Hostname für die App (eigene Origin, nicht unter einem Unterpfad der Kavita-Domain, D-05) und ein vom
  iPad akzeptiertes Zertifikat (NFR-05). Für `acme-http` müssen Port 80 und 443 aus dem Internet erreichbar sein.
- Port 80 und 443 sind frei (kein IIS, kein anderer Webserver, keine Docker-Veröffentlichung). Prüfen:
  `Get-NetTCPConnection -LocalPort 80,443 -State Listen`.
- Kavita ist von diesem Rechner aus erreichbar (z. B. `http://localhost:5000`).
- GitHub CLI (`gh`, mindestens 2.49) für die Prüfung des Herkunftsnachweises: `winget install GitHub.cli`.
- Ein veröffentlichtes Release mit `pagefliqqer-web-<Version>.zip` und `SHA256SUMS`.

## Installation

1. Das Repository (oder das Quellarchiv der gewünschten Version) auf den Rechner bringen, z. B. nach `C:\Install\PageFliqqer`.
2. Administrator-PowerShell öffnen und ausführen:

   ```powershell
   cd C:\Install\PageFliqqer
   powershell -ExecutionPolicy Bypass -File .\deploy\native-windows\Install-Reader.ps1 `
     -Domain reader.example.org -KavitaUpstream http://localhost:5000
   ```

   Bei einem privaten Repository vorher `GITHUB_TOKEN` bereitstellen (siehe „Private Repositories“) oder
   `gh auth login` ausführen.

Das Skript

1. legt `C:\ProgramData\KavitaReader` mit `bin`, `releases`, `config` und `data` an,
2. lädt Caddy (`-CaddyVersion`, Standard 2.11.9 wie im Docker-Image) von den GitHub-Releases von Caddy und vergleicht die
   SHA-512-Prüfsumme mit der Prüfsummendatei des Releases; alternativ `-CaddyExe <Pfad>` für eine vorhandene oder
   selbst gebaute `caddy.exe`,
3. lädt das neueste Release der App, prüft Prüfsumme und Herkunftsnachweis (wie unter Linux) und setzt die Junction
   `current`,
4. legt `reader.env` an (nur beim ersten Lauf), erzeugt mit `New-ReaderConfig.ps1` die Caddy-Bausteine sowie
   `caddy.env` und prüft sie mit `caddy validate`,
5. richtet den Dienst `KavitaReader` ein: Start **automatisch (verzögert)**, Neustart bei Fehlern nach 5 s, 5 s und
   30 s, Konto `NT AUTHORITY\LocalService` (kein SYSTEM). Das Konto erhält Leserecht auf `C:\ProgramData\KavitaReader`
   und Schreibrecht auf `data` (Zertifikate),
6. legt Firewall-Regeln an: eingehend TCP 80 und 443 sowie UDP 443 (HTTP/3), jeweils nur für `caddy.exe`,
7. startet den Dienst und wartet bis zu 30 Sekunden auf „Running“.

Das Skript ist wiederholbar: Vorhandene Einstellungen bleiben unverändert.

## Einstellungen

`C:\ProgramData\KavitaReader\reader.env` (nur SYSTEM und Administratoren lesen; Referenz aller Variablen:
[README.md](README.md#konfigurationsreferenz)):

```
READER_DOMAIN=reader.example.org
KAVITA_UPSTREAM=http://localhost:5000
TLS_MODE=acme-http
ACME_EMAIL=
TRANSLATOR_UPSTREAM=
OPDS_KAVITA=off
OPDS_UPSTREAMS=
```

`OPDS_KAVITA` und `OPDS_UPSTREAMS` schalten die OPDS-Routen frei ([opds.md](opds.md)); `New-ReaderConfig.ps1` ruft dafür
`New-OpdsRoutes.ps1` auf.

Nach jeder Änderung:

```powershell
& "C:\ProgramData\KavitaReader\bin\New-ReaderConfig.ps1"
Restart-Service KavitaReader
```

`New-ReaderConfig.ps1` erzeugt `config\{global,tls,translate}.caddy` und `caddy.env`, die der Dienst mit
`caddy run --envfile` liest. Pfade stehen dort mit Schrägstrich. Caddy liest Umgebungsvariablen nur beim Start; deshalb
`Restart-Service`. Zertifikate und Caddy-Zustand liegen unter `C:\ProgramData\KavitaReader\data\caddy`
(`XDG_DATA_HOME`); dieses Verzeichnis sichern, wenn Sie Zertifikate nicht neu ausstellen lassen wollen.

TLS-Modi wie unter Linux: `acme-http` (Standard), `acme-dns` (nur mit `-CaddyExe` einer `caddy.exe` mit DNS-Modul, z. B.
mit `xcaddy` gebaut), `internal` (nur Tests), `off` (Klartext-HTTP hinter einem TLS-Proxy).

## Verzeichnisse und Updates

```
C:\ProgramData\KavitaReader\
  current   (Junction) -> releases\1.0.0
  previous  (Junction) -> releases\0.9.0
  releases\<Version>\            entpacktes Release
  bin\                           caddy.exe und die Skripte
  config\                        erzeugte Caddy-Bausteine
  data\                          Zertifikate (Caddy-Zustand)
  Caddyfile  reader.env  caddy.env  update.env (optional)
```

```powershell
& "C:\ProgramData\KavitaReader\bin\Update-Reader.ps1"             # neuestes Release
& "C:\ProgramData\KavitaReader\bin\Update-Reader.ps1" -Check      # Exit 0 = aktuell, 10 = Update verfügbar
& "C:\ProgramData\KavitaReader\bin\Update-Reader.ps1" -Version 1.0.1
& "C:\ProgramData\KavitaReader\bin\Update-Reader.ps1" -Rollback
```

Ablauf wie unter Linux ([linux-native.md](linux-native.md#verzeichnisse-und-updates)): Prüfsumme, Herkunftsnachweis
(`gh attestation verify`, Workflow `release.yml`), Entpacken mit Pfadprüfung, Umschalten der Junction, alte Versionen
entfernen (`READER_KEEP_RELEASES`, Standard 3). Unterschied: **Windows kennt kein atomares Ersetzen einer Junction.**
Das Skript legt die neue Junction unter dem Namen `current.new` an, löscht `current` und benennt um. Dazwischen liegt
ein Zeitfenster im Bereich von Millisekunden, in dem eine Anfrage 404 erhalten kann; der Service Worker auf den Geräten
fängt das ab. Caddy muss nicht neu gestartet werden.

Die Hinweise zum Zurückrollen (Datenbankschema im Browser des Geräts) aus der Linux-Anleitung gelten unverändert.

### Private Repositories

Wie unter Linux: Fine-grained Token mit **Contents: Read-only** für dieses Repository anlegen und in
`C:\ProgramData\KavitaReader\update.env` eintragen:

```
READER_REPO=toeck98/PageFliqqer
GITHUB_TOKEN=github_pat_…
```

Die Datei dürfen nur SYSTEM und Administratoren lesen (`Install-Reader.ps1 -Repo …` setzt die Rechte; bei Handarbeit:
`icacls update.env /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)"`). Zu Herkunftsnachweisen in privaten
Repositories gilt derselbe Hinweis wie in [linux-native.md](linux-native.md#private-repositories): `-SkipAttestation`
nur bewusst.

### Automatische Aktualisierung (optional)

Standard ist die manuelle Aktualisierung. Einschalten (Administrator-PowerShell):

```powershell
& "C:\ProgramData\KavitaReader\bin\Register-UpdateTask.ps1"                 # täglich 04:00
& "C:\ProgramData\KavitaReader\bin\Register-UpdateTask.ps1" -Time 03:30 -DaysInterval 7
Start-ScheduledTask -TaskName KavitaReaderUpdate                            # sofort ausführen
Get-Content C:\ProgramData\KavitaReader\update.log                          # Ergebnis des letzten Laufs
& "C:\ProgramData\KavitaReader\bin\Register-UpdateTask.ps1" -Unregister     # ausschalten
```

Die Aufgabe `KavitaReaderUpdate` läuft als SYSTEM mit höchsten Rechten, startet bis zu eine Stunde zufällig verzögert und
holt einen verpassten Lauf nach (`StartWhenAvailable`). Ein Fehlschlag lässt die installierte Version unverändert und
erscheint im Aufgabenverlauf mit Exit-Code 1.

## Übersetzungsdienst (optional)

`deploy\native-windows\install-translator.ps1` (siehe [translator.md](translator.md)); danach in `reader.env`
`TRANSLATOR_UPSTREAM=http://127.0.0.1:8787` setzen und `New-ReaderConfig.ps1`, `Restart-Service KavitaReader`
ausführen. (Das Übersetzungs-Skript legt seine Dateien unter `C:\ProgramData\PageFliqqer` ab, diese Installation unter
`C:\ProgramData\KavitaReader`; beide Ordner sind unabhängig.)

## Deinstallation

```powershell
Stop-Service KavitaReader; sc.exe delete KavitaReader
Get-NetFirewallRule -DisplayName 'KavitaReader*' | Remove-NetFirewallRule
Unregister-ScheduledTask -TaskName KavitaReaderUpdate -Confirm:$false   # falls eingerichtet
Remove-Item C:\ProgramData\KavitaReader -Recurse -Force                 # löscht auch die Zertifikate
```

## Prüfung (Abnahme von T-802)

Die Spalte bleibt „nicht gemessen“, bis die Schritte auf einem frischen System ausgeführt wurden.

| Prüfung                                                                                               | Ergebnis       |
| ----------------------------------------------------------------------------------------------------- | -------------- |
| `Install-Reader.ps1` läuft auf frischem Windows 11 durch                                              | nicht gemessen |
| `Install-Reader.ps1` läuft auf frischem Windows Server durch                                          | nicht gemessen |
| `Get-Service KavitaReader` zeigt „Running“                                                            | nicht gemessen |
| Nach Neustart des Rechners (ohne Anmeldung) läuft der Dienst von selbst                               | nicht gemessen |
| `https://<Hostname>/` lädt ohne Zertifikatswarnung (auch auf dem iPad)                                | nicht gemessen |
| `https://<Hostname>/api/Health` liefert die Antwort von Kavita                                        | nicht gemessen |
| `https://<Hostname>/api/Admin/` liefert 404                                                           | nicht gemessen |
| Firewall: Zugriff von einem anderen Rechner im Netz auf Port 443                                      | nicht gemessen |
| `Update-Reader.ps1` auf ein neues Release: `current` wechselt                                         | nicht gemessen |
| `Update-Reader.ps1 -Rollback` stellt die vorherige Version wieder her                                 | nicht gemessen |
| Aufgabe `KavitaReaderUpdate`: nach neuem Release läuft binnen des Intervalls die neue Version (T-803) | nicht gemessen |

## Fehlersuche

| Symptom                                           | Prüfen                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dienst bleibt bei „Starting“ oder Fehler 1053     | Ereignisanzeige › Windows-Protokolle › System und Anwendung. Prüfen, ob die verwendete `caddy.exe` den Dienstbetrieb unterstützt (Dokumentation von Caddy, „Windows service“). Alternative: Caddy über WinSW oder NSSM als Dienst betreiben (`caddy.exe run --config … --adapter caddyfile --envfile …`). |
| Dienst startet, Port 80/443 nicht erreichbar      | `Get-NetTCPConnection -LocalPort 80,443`; IIS (`World Wide Web Publishing Service`) beenden; Firewall-Regeln `KavitaReader*` vorhanden?                                                                                                                                                                   |
| Konfigurationsfehler                              | `& C:\ProgramData\KavitaReader\bin\caddy.exe validate --config C:\ProgramData\KavitaReader\Caddyfile --adapter caddyfile --envfile C:\ProgramData\KavitaReader\caddy.env`                                                                                                                                 |
| Zertifikat wird nicht ausgestellt                 | Port 80/443 von außen erreichbar? DNS-Eintrag? [troubleshooting.md](../troubleshooting.md)                                                                                                                                                                                                                |
| `Update-Reader.ps1`: „Release nicht abrufbar“     | Netz, Repository, bei privatem Repository `GITHUB_TOKEN` in `update.env`                                                                                                                                                                                                                                  |
| `Update-Reader.ps1`: „Herkunftsnachweis ungültig“ | `gh --version` (mindestens 2.49), `GITHUB_TOKEN` in `update.env`? Archiv vom Workflow `release` gebaut?                                                                                                                                                                                                   |
| Umlaute in Meldungen falsch                       | Die Skripte sind UTF-8 mit BOM gespeichert. Beim Kopieren über andere Werkzeuge die Kodierung erhalten.                                                                                                                                                                                                   |
