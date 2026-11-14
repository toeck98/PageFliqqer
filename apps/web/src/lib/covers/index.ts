// Der Cover-Lader der App: Abruf über die Quelle des Schlüssels (Header x-api-key, kein Key in der URL),
// lokaler Speicher OPFS bzw. Cache Storage. Eine Instanz je Seite.

import { registry } from '#lib/sources/registry.ts';
import { CoverLoader } from './loader.ts';
import { createCoverStore } from './store.ts';

let shared: CoverLoader | undefined;

export function getCoverLoader(): CoverLoader {
	shared ??= new CoverLoader({
		store: createCoverStore(),
		fetchCover: (ref, signal) => registry.forKey(ref.key).cover(ref, { signal })
	});
	return shared;
}

export { coverFileName } from './store.ts';
