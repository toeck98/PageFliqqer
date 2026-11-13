// Startet den Mock-Kavita-Server.
//   pnpm --filter mock-kavita start
//
// Umgebungsvariablen (alle optional):
//   PORT                 Port (Standard 5001)
//   HOST                 Adresse (Standard 127.0.0.1)
//   MOCK_API_KEY         akzeptierter Auth Key (Standard siehe server.ts)
//   MOCK_LATENCY_MS      Verzögerung je Antwort
//   MOCK_FAIL_RATE       Anteil fehlschlagender Antworten (0..1)
//   MOCK_FAIL_STATUS     Statuscode der eingestreuten Fehler (Standard 500)
//   MOCK_REQUIRE_APIKEY_QUERY=1   image/thumbnail verlangen den Parameter apiKey (Verdachtsfall aus T-008)
//   MOCK_STRICT_CASE=1   Pfade case-sensitiv vergleichen

import { DEFAULT_KEY, createMockKavita } from './server.ts';

const env = process.env;
const mock = createMockKavita({
	apiKey: env.MOCK_API_KEY || undefined,
	latencyMs: Number(env.MOCK_LATENCY_MS ?? 0),
	failRate: Number(env.MOCK_FAIL_RATE ?? 0),
	failStatus: Number(env.MOCK_FAIL_STATUS ?? 500),
	requireApiKeyQuery: env.MOCK_REQUIRE_APIKEY_QUERY === '1',
	strictCase: env.MOCK_STRICT_CASE === '1'
});

const port = await mock.listen(Number(env.PORT ?? 5001), env.HOST ?? '127.0.0.1');
console.log(`Mock-Kavita läuft auf http://${env.HOST ?? '127.0.0.1'}:${port}`);
// Der Mock-Schlüssel ist ein Testwert ohne Bedeutung; echte Schlüssel gehören nie in diese Umgebung.
console.log(
	`Auth Key (Header x-api-key): ${env.MOCK_API_KEY ? '(über MOCK_API_KEY gesetzt)' : DEFAULT_KEY}`
);
