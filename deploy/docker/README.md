# Staging-Umgebung (T-009)

Zweck: Die App unter einer HTTPS-Adresse für das iPad bereitstellen (Spikes T-003, T-006, T-007).
Das ist eine Testumgebung, keine Produktivinstallation; die kommt mit T-103.

## Ablauf (Kavita läuft nativ, Reverse Proxy mit TLS steht bereits davor, Q-02/Q-03)

1. Web-App bauen: `pnpm install && pnpm build` (Ausgabe in `apps/web/build`). Das Verzeichnis `apps/web/build`
   auf den Server kopieren oder dort bauen.
2. `cp .env.example .env` und `KAVITA_UPSTREAM`, `READER_PORT` prüfen. Läuft Kavita nicht auf dem Docker-Host,
   die Adresse entsprechend setzen.
3. `docker compose -f compose.staging.yaml up -d`
4. Im vorhandenen Reverse Proxy den neuen Hostnamen (eigene Subdomain, Q-03) auf `http://127.0.0.1:<READER_PORT>`
   zeigen lassen. Den Hostnamen nicht unter einem Unterpfad der Kavita-Domain einhängen (D-05: eigene Origin).
   Beispiel für Caddy:

   ```
   reader.example.org {
   	reverse_proxy 127.0.0.1:8080
   }
   ```

5. Der vorgeschaltete Proxy muss ein vom iPad akzeptiertes Zertifikat ausliefern (NFR-05) und den Header
   `x-api-key` unverändert weiterreichen.

## Prüfung (Abnahme von T-009)

| Prüfung                                                         | Ergebnis      |
| --------------------------------------------------------------- | ------------- |
| `https://<Hostname>/` lädt auf dem iPad ohne Zertifikatswarnung | nicht geprüft |
| `https://<Hostname>/api/Health` liefert die Antwort von Kavita  | nicht geprüft |
| `https://<Hostname>/api/Nichtvorhanden` liefert 404             | nicht geprüft |
| `https://<Hostname>/items/42` direkt aufgerufen lädt die App    | nicht geprüft |

Die Spalte wird beim ersten Durchlauf ausgefüllt. Die Caddy-Konfiguration wurde bisher nicht gestartet.

## Hinweise

- Kavita 0.9.1.4 verlangt für `/api/Reader/image` und `/api/Reader/thumbnail` den Query-Parameter `apiKey`
  (nur mit Header: 400). Der Browser sendet nur den Header `x-api-key`; Caddy setzt `apiKey` für genau diese beiden
  Pfade ein und protokolliert sie nicht (T-008). Ein vorgeschalteter Proxy darf den Query nicht protokollieren.
- Das erste Entpacken eines PDFs dauerte bei Kavita länger als 60 s (nginx lieferte 504). Im nginx vor Kavita
  `proxy_read_timeout` für `/api/Reader/` auf mindestens 180 s setzen; Caddy ist auf 180 s eingestellt.

- Die Allowlist unterscheidet Groß- und Kleinschreibung (`/api/Health`, nicht `/api/health`).
- `READER_SITE_ADDRESS=<hostname>` lässt Caddy das Zertifikat selbst holen; dafür Port 443 in
  `compose.staging.yaml` freigeben und Port 80 von außen erreichbar machen.
