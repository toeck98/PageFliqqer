// Bündelt alle Repositories zu einem Objekt. `createRepos(db)` für Tests und eingespeiste Abhängigkeiten,
// `getRepos()` für die App (gemeinsame Datenbank).

import { getDb, type ReaderDb } from '../db.ts';
import { authRepo, sourcesRepo } from './auth.ts';
import {
	catalogCacheRepo,
	chaptersRepo,
	librariesRepo,
	readingListsRepo,
	seriesRepo,
	volumesRepo
} from './catalog.ts';
import { downloadsRepo, epubResourcesRepo, pagesRepo } from './downloads.ts';
import { logRepo } from './log.ts';
import { downloadRulesRepo, readerPrefsRepo, settingsRepo } from './prefs.ts';
import { outboxRepo, progressRepo } from './progress.ts';
import { glossariesRepo, translationsRepo } from './translations.ts';

export function createRepos(db: ReaderDb) {
	return {
		db,
		auth: authRepo(db),
		sources: sourcesRepo(db),
		catalogCache: catalogCacheRepo(db),
		settings: settingsRepo(db),
		libraries: librariesRepo(db),
		series: seriesRepo(db),
		volumes: volumesRepo(db),
		chapters: chaptersRepo(db),
		readingLists: readingListsRepo(db),
		downloads: downloadsRepo(db),
		pages: pagesRepo(db),
		epubResources: epubResourcesRepo(db),
		progress: progressRepo(db),
		outbox: outboxRepo(db),
		readerPrefs: readerPrefsRepo(db),
		downloadRules: downloadRulesRepo(db),
		translations: translationsRepo(db),
		glossaries: glossariesRepo(db),
		log: logRepo(db)
	};
}

export type Repos = ReturnType<typeof createRepos>;

let shared: Repos | undefined;

/** Die Repositories der App auf der gemeinsamen Datenbank. */
export function getRepos(): Repos {
	shared ??= createRepos(getDb());
	return shared;
}

export function resetSharedRepos(): void {
	shared = undefined;
}
