// Öffentliche Schnittstelle des Pakets. Die App importiert den Client nur aus apps/web/src/lib/sources/
// (ESLint-Regel, NFR-13).
export * from './api.ts';
export * from './errors.ts';
export {
	DEFAULT_SLOW_TIMEOUT_MS,
	DEFAULT_TIMEOUT_MS,
	createKavitaClient,
	createKavitaFetch,
	type KavitaClient,
	type KavitaClientOptions
} from './client.ts';
export type { components, paths } from './generated/schema';
