// Sitzung: der gespeicherte Auth Key und die daraus gebaute Quelle (T-106).
//
// Der Key liegt nur in IndexedDB (Tabelle auth) und im Speicher dieses Objekts; nach außen geht er
// nur über den Header x-api-key (kavita-api). Er wird nie geloggt oder in Meldungen eingesetzt.

import { KAVITA_SOURCE_ID, kavitaSourceRecord } from '#lib/sources/kavita.ts';
import { createSourceFromRecord, registry } from '#lib/sources/registry.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import { deleteAllLocalData } from '#lib/storage/reset.ts';
import { serverClock, withClockObservation } from '#lib/sync/clock.ts';
import type { AuthRecord } from '#lib/storage/schema.ts';
import { performSignOut, planSignOut, type SignOutDeps, type SignOutPlan } from './signout.ts';
import type { VerifyResult } from './verify.ts';

type Verified = Extract<VerifyResult, { ok: true }>;

class Session {
	/** Die Sitzung wurde aus der Datenbank gelesen. */
	loaded = $state(false);
	auth = $state<AuthRecord | undefined>(undefined);
	/** Der Server hat den Key abgelehnt (401); die App leitet zur Einrichtung, die Daten bleiben. */
	rejected = $state(false);

	#loading: Promise<void> | undefined;

	get hasKey(): boolean {
		return this.auth !== undefined;
	}

	/** Der Key für den Header x-api-key. */
	get key(): string | undefined {
		return this.auth?.authKey;
	}

	/** Liest Key und Quelle aus IndexedDB. Mehrfaches Aufrufen ist unschädlich. Prüft nichts gegen den Server. */
	load(): Promise<void> {
		this.#loading ??= this.#load();
		return this.#loading;
	}

	async #load(): Promise<void> {
		const repos = getRepos();
		this.auth = await repos.auth.get();
		if (this.auth) {
			const record = (await repos.sources.get(KAVITA_SOURCE_ID)) ?? kavitaSourceRecord(Date.now());
			this.#register(record);
		}
		this.loaded = true;
	}

	#register(record: ReturnType<typeof kavitaSourceRecord>): void {
		registry.unregister(record.id);
		registry.register(
			createSourceFromRecord(record, {
				getAuthKey: () => this.key,
				// Der Date-Kopf jeder Antwort stellt die Uhr für die Konfliktregel (T-306, D-11).
				fetch: withClockObservation((input, init) => fetch(input, init), serverClock),
				onUnauthorized: () => this.invalidate()
			})
		);
	}

	/** Speichert einen geprüften Key (nach verifyAuthKey) und macht die Quelle verfügbar. */
	async signIn(verified: Verified): Promise<void> {
		const repos = getRepos();
		const record: Omit<AuthRecord, 'id'> = {
			authKey: verified.key,
			username: verified.status.username,
			kavitaVersion: verified.status.version,
			keyExpiresAt: verified.status.keyExpiresAt,
			validatedAt: Date.now()
		};
		await repos.auth.save(record);
		const source = (await repos.sources.get(KAVITA_SOURCE_ID)) ?? kavitaSourceRecord(Date.now());
		await repos.sources.put(source);
		this.auth = { ...record, id: 'default' };
		this.rejected = false;
		this.loaded = true;
		this.#loading = Promise.resolve();
		this.#register(source);
		// Persistenter Speicher: schützt Downloads vor dem Aufräumen durch iPadOS (D-09, F-01).
		void navigator.storage?.persist?.().catch(() => undefined);
	}

	/** Der Server hat den Key abgelehnt. */
	invalidate(): void {
		this.rejected = true;
	}

	#signOutDeps(): SignOutDeps {
		const repos = getRepos();
		return {
			outboxCount: () => repos.outbox.count(),
			clearAuth: () => repos.auth.clear(),
			deleteAllData: () => deleteAllLocalData(),
			forgetSources: () => registry.clear()
		};
	}

	/** Was passiert beim Abmelden? (Warnung bei nicht leerem Ausgangskorb.) */
	plan(deleteAllData: boolean): Promise<SignOutPlan> {
		return planSignOut(this.#signOutDeps(), deleteAllData);
	}

	async signOut(deleteAllData: boolean): Promise<void> {
		await performSignOut(this.#signOutDeps(), deleteAllData);
		this.auth = undefined;
		this.rejected = false;
		this.#loading = undefined;
		this.loaded = false;
	}
}

export const session = new Session();
