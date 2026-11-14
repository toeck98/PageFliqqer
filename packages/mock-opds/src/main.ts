// Startet den Mock-OPDS-Server.
//   pnpm --filter mock-opds start
//
// Umgebungsvariablen (alle optional):
//   PORT             Port (Standard 5002)
//   HOST             Adresse (Standard 127.0.0.1)
//   MOCK_API_KEY     akzeptierter Auth Key (Standard siehe server.ts; ein Testwert ohne Bedeutung)
//   MOCK_LATENCY_MS  Verzögerung je Antwort

import { DEFAULT_KEY, createMockOpds } from './server.ts';

const env = process.env;
const mock = createMockOpds({
	apiKey: env.MOCK_API_KEY || undefined,
	latencyMs: Number(env.MOCK_LATENCY_MS ?? 0)
});

const port = await mock.listen(Number(env.PORT ?? 5002), env.HOST ?? '127.0.0.1');
console.log(`Mock-OPDS läuft auf http://${env.HOST ?? '127.0.0.1'}:${port}`);
console.log(
	`Auth Key (im Pfad /api/opds/<Schlüssel>/): ${env.MOCK_API_KEY ? '(über MOCK_API_KEY gesetzt)' : DEFAULT_KEY}`
);
