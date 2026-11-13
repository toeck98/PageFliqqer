import type { Summary } from './stats.ts';

export type BenchRequest =
	| { type: 'run'; files: number; sizeBytes: number; keep: boolean; compareIdb: boolean }
	| { type: 'verify' }
	| { type: 'cleanup' };

export interface PhaseResult {
	totalMs: number;
	mbPerSecond: number;
	perFileMs: Summary;
}

export interface StoreResult {
	write: PhaseResult;
	read: PhaseResult;
	/** Nur gesetzt, wenn die Dateien nicht behalten werden. */
	remove?: PhaseResult;
	/** Dateien, deren Prüfsumme beim Lesen nicht zur geschriebenen passte. */
	mismatches: number;
}

export interface BenchResult {
	files: number;
	sizeBytes: number;
	kept: boolean;
	opfs: StoreResult;
	idb?: StoreResult;
	idbError?: string;
	estimateBefore: { usage: number; quota: number } | null;
	estimateAfter: { usage: number; quota: number } | null;
}

export interface VerifyResult {
	found: boolean;
	files: number;
	sizeBytes: number;
	missing: number;
	mismatches: number;
}

export type BenchEvent =
	| { type: 'progress'; phase: string; done: number; total: number }
	| { type: 'result'; result: BenchResult }
	| { type: 'verified'; result: VerifyResult }
	| { type: 'cleaned' }
	| { type: 'error'; message: string };
