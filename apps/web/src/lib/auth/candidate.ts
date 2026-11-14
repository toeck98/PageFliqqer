// Eine Quelle für einen noch ungeprüften Key (Einrichtung). Sie ist nicht im Register und
// ruft onUnauthorized nicht auf: ein falscher Key ist hier ein erwartetes Ergebnis.

import { kavitaSourceRecord } from '#lib/sources/kavita.ts';
import { createSourceFromRecord } from '#lib/sources/registry.ts';
import type { ContentSource } from '#lib/sources/types.ts';

export function candidateSource(key: string, fetchImpl?: typeof fetch): ContentSource {
	return createSourceFromRecord(kavitaSourceRecord(Date.now()), {
		getAuthKey: () => key,
		fetch: fetchImpl
	});
}
