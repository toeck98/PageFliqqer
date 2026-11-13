#!/usr/bin/env node
// Legt Labels, Meilensteine und Issues aus plan.yaml an oder aktualisiert sie (idempotent).
//
//   node sync-issues.mjs [--dry-run] [--repo owner/name]
//
// Identität eines Issues ist die Aufgaben-ID am Titelanfang ("[T-001] ..."). Ein zweiter Lauf
// erzeugt deshalb keine Duplikate, sondern gleicht Titel, Text, Labels und Meilenstein ab.
// Benötigt die gh CLI mit Zugriff auf das Repository (im Workflow: GITHUB_TOKEN).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const repoIdx = args.indexOf('--repo');
const repo = repoIdx >= 0 ? args[repoIdx + 1] : process.env.GITHUB_REPOSITORY;
if (!repo) {
	console.error('Repository unbekannt: --repo owner/name oder GITHUB_REPOSITORY setzen.');
	process.exit(2);
}

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
// --jq '.[]' liefert über alle Seiten hinweg ein JSON-Objekt je Zeile (funktioniert auch ohne --slurp).
const api = (path) =>
	gh('api', '--paginate', path, '--jq', '.[]')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));

const plan = YAML.parse(readFileSync(resolve(here, '..', 'plan.yaml'), 'utf8'));
const issues = execFileSync('node', [resolve(here, 'plan.mjs'), 'issues'], { encoding: 'utf8' })
	.split('\n')
	.filter(Boolean)
	.map((l) => JSON.parse(l));

const idOf = (title) => /^\[(T-\d+)\]/.exec(title)?.[1];
const log = (m) => console.log(`${dry ? '[dry-run] ' : ''}${m}`);
const run = (...a) => {
	if (!dry) gh(...a);
};

// ---- Labels (create --force ist idempotent)
for (const l of plan.github.labels) {
	log(`Label ${l.name}`);
	run('label', 'create', l.name, '--repo', repo, '--description', l.description, '--force');
}

// ---- Meilensteine
const existingMs = new Map(api(`repos/${repo}/milestones?state=all&per_page=100`).map((m) => [m.title, m]));
for (const m of plan.github.milestones) {
	if (existingMs.has(m.title)) continue;
	log(`Meilenstein ${m.title}`);
	run('api', `repos/${repo}/milestones`, '-f', `title=${m.title}`);
}

// ---- Issues
const existing = new Map();
for (const i of api(`repos/${repo}/issues?state=all&per_page=100`)) {
	if (i.pull_request) continue;
	const id = idOf(i.title);
	if (id) existing.set(id, i);
}

let created = 0;
let updated = 0;
for (const issue of issues) {
	const id = idOf(issue.title);
	const found = existing.get(id);
	if (!found) {
		log(`Issue anlegen: ${issue.title}`);
		const a = ['issue', 'create', '--repo', repo, '--title', issue.title, '--body', issue.body];
		for (const l of issue.labels) a.push('--label', l);
		if (issue.milestone) a.push('--milestone', issue.milestone);
		run(...a);
		created++;
		continue;
	}
	const same =
		found.title === issue.title &&
		(found.body ?? '').trim() === issue.body.trim() &&
		found.milestone?.title === issue.milestone &&
		issue.labels.every((l) => found.labels.some((x) => x.name === l));
	if (same) continue;
	log(`Issue aktualisieren: #${found.number} ${issue.title}`);
	const a = ['issue', 'edit', String(found.number), '--repo', repo, '--title', issue.title, '--body', issue.body];
	for (const l of issue.labels) a.push('--add-label', l);
	if (issue.milestone) a.push('--milestone', issue.milestone);
	run(...a);
	updated++;
}
console.log(`${issues.length} Aufgaben: ${created} angelegt, ${updated} aktualisiert, ${issues.length - created - updated} unverändert.`);
