export interface BuildFile {
	path: string;
	size: number;
	gzip: number;
}
export interface Budget {
	totalBytes: number;
	totalGzipJsBytes: number;
	totalGzipCssBytes: number;
	largestJsGzipBytes: number;
	serviceWorkerGzipBytes: number;
}
export interface BudgetResult {
	name: keyof Budget;
	label: string;
	actual: number;
	limit: number;
	ok: boolean;
}
export interface Summary extends Budget {
	largestJsPath: string;
}
export function summarize(files: BuildFile[]): Summary;
export function evaluate(
	files: BuildFile[],
	budget: Budget
): { ok: boolean; results: BudgetResult[]; summary: Summary };
export function formatBytes(bytes: number): string;
