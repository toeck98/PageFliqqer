#!/usr/bin/env node
// Werkzeug zu plan.yaml: validieren, PLAN.md erzeugen, Issues exportieren.
//
//   node plan.mjs validate            Schema + Querverweise + Abhaengigkeitsgraph pruefen
//   node plan.mjs render              ../PLAN.md aus ../plan.yaml erzeugen
//   node plan.mjs render --check      pruefen, ob ../PLAN.md aktuell ist (fuer CI)
//   node plan.mjs issues              Aufgaben als JSON Lines fuer `gh issue create` ausgeben
//   node plan.mjs order               Aufgaben in abarbeitbarer Reihenfolge ausgeben
//
// Abhaengigkeiten: yaml, ajv (siehe package.json).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
const PLAN = resolve(here, '..', 'plan.yaml');
const SCHEMA = resolve(here, '..', 'plan.schema.json');
const OUT = resolve(here, '..', 'PLAN.md');

const load = () => YAML.parse(readFileSync(PLAN, 'utf8'));

// ---------------------------------------------------------------- Validierung

function validate(plan) {
  const errors = [];
  const warnings = [];

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const check = ajv.compile(JSON.parse(readFileSync(SCHEMA, 'utf8')));
  if (!check(plan)) {
    for (const e of check.errors) errors.push(`Schema: ${e.instancePath || '/'} ${e.message}`);
    return { errors, warnings }; // Querverweise nur bei gueltiger Struktur pruefen
  }

  const ids = {
    R: plan.review.items.map((x) => x.id),
    D: plan.decisions.map((x) => x.id),
    FR: plan.requirements.functional.map((x) => x.id),
    NFR: plan.requirements.non_functional.map((x) => x.id),
    P: plan.phases.map((x) => x.id),
    T: plan.tasks.map((x) => x.id),
    RISK: plan.risks.map((x) => x.id),
    Q: plan.open_questions.map((x) => x.id),
    A: plan.architecture.api_contract.endpoints.map((x) => x.id),
    F: plan.architecture.flows.map((x) => x.id),
  };

  for (const [kind, list] of Object.entries(ids)) {
    const seen = new Set();
    for (const id of list) {
      if (seen.has(id)) errors.push(`Doppelte ID ${id} (${kind})`);
      seen.add(id);
    }
  }
  const has = Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, new Set(v)]));
  const reqs = new Set([...ids.FR, ...ids.NFR]);
  const phaseIndex = new Map(ids.P.map((p, i) => [p, i]));
  const taskById = new Map(plan.tasks.map((t) => [t.id, t]));

  // Aufgaben
  const labels = new Set(plan.github.labels.map((l) => l.name));
  for (const t of plan.tasks) {
    if (!has.P.has(t.phase)) errors.push(`${t.id}: unbekannte Phase ${t.phase}`);
    if (t.id[2] !== t.phase[1]) errors.push(`${t.id}: ID passt nicht zur Phase ${t.phase}`);
    for (const d of t.depends_on) {
      if (!has.T.has(d)) errors.push(`${t.id}: depends_on verweist auf unbekannte Aufgabe ${d}`);
      else if (phaseIndex.get(taskById.get(d).phase) > phaseIndex.get(t.phase))
        errors.push(`${t.id}: haengt von ${d} aus einer spaeteren Phase ab`);
      if (d === t.id) errors.push(`${t.id}: haengt von sich selbst ab`);
    }
    for (const r of t.requirements) if (!reqs.has(r)) errors.push(`${t.id}: unbekannte Anforderung ${r}`);
    for (const l of t.labels) if (!labels.has(l)) errors.push(`${t.id}: Label ${l} fehlt in github.labels`);
    if (t.type !== 'gate' && t.type !== 'setup' && t.requirements.length === 0)
      warnings.push(`${t.id}: keine Anforderung zugeordnet`);
  }

  // Zyklen
  const order = topoOrder(plan.tasks);
  if (order.cycle) errors.push(`Zyklus im Abhaengigkeitsgraphen: ${order.cycle.join(' -> ')}`);

  // Abdeckung der Anforderungen
  const covered = new Set(plan.tasks.flatMap((t) => t.requirements));
  for (const r of plan.requirements.functional) {
    if (!covered.has(r.id)) (r.priority === 'could' ? warnings : errors).push(`${r.id}: keiner Aufgabe zugeordnet`);
  }
  for (const r of plan.requirements.non_functional) {
    if (!covered.has(r.id)) errors.push(`${r.id}: keiner Aufgabe zugeordnet`);
  }
  // optionale Aufgaben duerfen keine must-Anforderung allein tragen
  const mandatory = new Set(plan.tasks.filter((t) => !t.optional).flatMap((t) => t.requirements));
  for (const r of plan.requirements.functional) {
    if (r.priority === 'must' && !mandatory.has(r.id)) errors.push(`${r.id}: must-Anforderung nur in optionalen Aufgaben`);
  }

  // Listen mit Aufgaben-Verweisen
  const refTasks = (owner, list) => {
    for (const id of list ?? []) if (!has.T.has(id)) errors.push(`${owner}: unbekannte Aufgabe ${id}`);
  };
  for (const d of plan.decisions) refTasks(d.id, d.confirmed_by);
  for (const r of plan.risks) refTasks(r.id, r.related_tasks);
  for (const q of plan.open_questions) refTasks(q.id, q.blocks);
  for (const v of plan.deployment.variants) refTasks(`deployment.${v.id}`, v.tasks);
  for (const w of plan.github.workflows) refTasks(w.file, [w.introduced_by]);
  for (const m of plan.github.milestones) if (!has.P.has(m.phase)) errors.push(`Meilenstein ${m.title}: unbekannte Phase ${m.phase}`);
  for (const p of plan.plan.first_target?.phases ?? []) {
    if (!has.P.has(p)) errors.push(`first_target: unbekannte Phase ${p}`);
    else if (plan.phases.find((x) => x.id === p).stage !== 'first_target') errors.push(`first_target: Phase ${p} hat nicht die Stufe first_target`);
  }
  for (const b of plan.plan.backlog_priorities?.items ?? []) {
    refTasks(`backlog_priorities "${b.item}"`, b.tasks);
    for (const id of b.tasks) if (taskById.get(id) && taskById.get(id).phase !== b.phase) errors.push(`backlog_priorities "${b.item}": ${id} liegt nicht in ${b.phase}`);
    const opt = b.tasks.every((id) => taskById.get(id)?.optional);
    if (b.priority === 'low' && !opt) errors.push(`backlog_priorities "${b.item}": niedrige Priorität, aber Pflichtaufgabe`);
    if (b.priority !== 'low' && opt) errors.push(`backlog_priorities "${b.item}": Priorität ${b.priority}, aber nur optionale Aufgaben`);
  }
  for (const p of plan.phases) {
    if (!plan.tasks.some((t) => t.phase === p.id)) errors.push(`${p.id}: Phase ohne Aufgaben`);
    if (!plan.github.milestones.some((m) => m.phase === p.id)) errors.push(`${p.id}: kein Meilenstein`);
  }

  // Jede im Text erwaehnte ID muss existieren
  const text = JSON.stringify(plan);
  const patterns = [
    ['T', /\bT-\d{3}\b/g], ['FR', /\bFR-\d{3}\b/g], ['NFR', /\bNFR-\d{2}\b/g], ['D', /\bD-\d{2}\b/g],
    ['RISK', /\bRISK-\d{2}\b/g], ['Q', /\bQ-\d{2}\b/g], ['R', /\bR-\d{2}\b/g], ['A', /\bA-\d{2}\b/g], ['F', /\bF-\d{2}\b/g],
  ];
  for (const [kind, re] of patterns) {
    for (const m of new Set(text.match(re) ?? [])) {
      if (!has[kind].has(m)) errors.push(`Im Text erwaehnte ID ${m} existiert nicht`);
    }
  }

  // Proxy-Allowlist deckt alle genutzten Endpunkte ab
  const allow = plan.architecture.proxy.api_allowlist;
  for (const e of plan.architecture.api_contract.endpoints) {
    if (!allow.some((a) => e.path === a || e.path.startsWith(a))) errors.push(`${e.id}: Pfad ${e.path} nicht in der Proxy-Allowlist`);
  }

  return { errors, warnings };
}

function topoOrder(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const state = new Map();
  const out = [];
  let cycle = null;
  const visit = (id, path) => {
    if (cycle) return;
    const s = state.get(id);
    if (s === 2) return;
    if (s === 1) { cycle = [...path.slice(path.indexOf(id)), id]; return; }
    state.set(id, 1);
    for (const d of byId.get(id)?.depends_on ?? []) if (byId.has(d)) visit(d, [...path, id]);
    state.set(id, 2);
    out.push(id);
  };
  for (const t of tasks) visit(t.id, []);
  return { order: out, cycle };
}

// Laengster Pfad nach Stunden (kritischer Pfad) ueber alle nicht optionalen Aufgaben
function criticalPath(tasks) {
  const req = tasks.filter((t) => !t.optional);
  const byId = new Map(req.map((t) => [t.id, t]));
  const best = new Map();
  for (const id of topoOrder(req).order) {
    const t = byId.get(id);
    let prev = null;
    for (const d of t.depends_on) if (best.has(d) && (!prev || best.get(d).h > best.get(prev).h)) prev = d;
    best.set(id, { h: t.estimate_h + (prev ? best.get(prev).h : 0), prev });
  }
  let end = null;
  for (const [id, v] of best) if (!end || v.h > best.get(end).h) end = id;
  const path = [];
  for (let id = end; id; id = best.get(id).prev) path.unshift(id);
  return { path, hours: best.get(end).h };
}

// ------------------------------------------------------------------ Rendering

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/</g, '&lt;');
const table = (head, rows) => [
  `| ${head.join(' | ')} |`,
  `| ${head.map(() => '---').join(' | ')} |`,
  ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
].join('\n');
const bullets = (list) => list.map((x) => `- ${String(x).replace(/</g, '&lt;')}`).join('\n');
const para = (s) => String(s).replace(/</g, '&lt;');

function render(plan) {
  const L = [];
  const add = (...x) => L.push(...x, '');
  const verdict = { confirmed: 'bestätigt', corrected: 'korrigiert', incomplete: 'unvollständig', unverified: 'ungeprüft' };
  const prio = { must: 'Muss', should: 'Soll', could: 'Kann' };
  const lvl = { low: 'niedrig', medium: 'mittel', high: 'hoch' };
  const sumH = (ts) => ts.reduce((a, t) => a + t.estimate_h, 0);
  const required = plan.tasks.filter((t) => !t.optional);
  const cp = criticalPath(plan.tasks);

  add(`# ${plan.plan.title}`);
  add('> Diese Datei wird aus `plan.yaml` erzeugt (`node tools/plan.mjs render`). Änderungen bitte nur in `plan.yaml`.');
  add(para(plan.plan.summary));
  add(`**Leitziel:** ${para(plan.plan.primary_goal)}`);
  add(table(['Angabe', 'Wert'], [
    ['Stand', plan.plan.created],
    ['Status', plan.plan.status],
    ['Fakten geprüft am', plan.plan.facts_verified_on],
    ['Phasen / Aufgaben', `${plan.phases.length} / ${plan.tasks.length} (davon ${plan.tasks.length - required.length} optional)`],
    ['Anforderungen', `${plan.requirements.functional.length} funktional, ${plan.requirements.non_functional.length} nicht-funktional`],
    ['Geschätzter Aufwand', `${sumH(required)} h Pflicht, ${sumH(plan.tasks) - sumH(required)} h optional`],
    ['Längste Abhängigkeitskette', `${cp.hours} h über ${cp.path.length} Aufgaben`],
  ]));

  add('## Inhalt');
  add(bullets([
    '[1 Getroffene Wahl](#1-getroffene-wahl)', '[2 Prüfung des Gemini-Konzepts](#2-prüfung-des-gemini-konzepts)',
    '[3 Ökosystem-Prüfung Svelte 5](#3-ökosystem-prüfung-svelte-5)', '[4 Architekturentscheidungen](#4-architekturentscheidungen)',
    '[5 Technologie-Stack](#5-technologie-stack)', '[6 Architektur](#6-architektur)', '[7 Anforderungen](#7-anforderungen)',
    '[8 Phasen und Aufgaben](#8-phasen-und-aufgaben)', '[9 GitHub](#9-github)', '[10 Bereitstellung](#10-bereitstellung)',
    '[11 Teststrategie](#11-teststrategie)', '[12 Risiken](#12-risiken)', '[13 Offene Fragen](#13-offene-fragen)',
    '[14 Glossar und Quellen](#14-glossar-und-quellen)',
  ]));

  // 1
  add('## 1 Getroffene Wahl');
  const c = plan.plan.choices;
  add(table(['Thema', 'Wahl'], [
    ['Stack', c.stack], ['Hosting', c.hosting.join(', ')], ['Inhalte in Version 1', c.content_scope_v1.join(', ')],
    ['Planformat', c.plan_format], ['Zusatz', c.extra],
  ]));
  if (plan.plan.first_target) {
    const ft = plan.plan.first_target;
    add(`**Erste Zielversion (${ft.release}, Phasen ${ft.phases.join(', ')}):** ${para(ft.statement)}`);
  }
  if (plan.plan.backlog_priorities) {
    const bp = plan.plan.backlog_priorities;
    const word = { high: 'hoch', mid: 'mittel', low: 'niedrig' };
    add(para(bp.note));
    add(table(['Idee', 'Priorität', 'Phase', 'Aufgaben'], bp.items.map((x) => [x.item, word[x.priority], x.phase, x.tasks.join(', ')])));
  }

  // 2
  add('## 2 Prüfung des Gemini-Konzepts');
  add(para(plan.review.scope_note));
  add(`**Gesamturteil:** ${para(plan.review.overall_verdict)}`);
  add(table(['ID', 'Aussage', 'Urteil', 'Befund', 'Folge'],
    plan.review.items.map((r) => [r.id, r.claim, verdict[r.verdict], r.finding, r.action])));

  // 3
  const eco = plan.ecosystem_check;
  add('## 3 Ökosystem-Prüfung Svelte 5');
  add(`**Frage:** ${para(eco.question)}`);
  add(`**Ergebnis:** ${para(eco.conclusion)}`);
  add(`Vorgehen: ${para(eco.method)}`);
  add(table(['Bedarf', 'Lösung', 'Svelte-spezifisch', 'Status', 'Hinweis'],
    eco.capabilities.map((x) => [x.need, x.solution, x.framework_specific ? 'ja' : 'nein', x.status === 'ok' ? 'ok' : 'ok, mit Hinweis', x.note ?? ''])));
  add('Wechsel zu React nur, wenn:');
  add(bullets(eco.switch_to_react_if));

  // 4
  add('## 4 Architekturentscheidungen');
  add(table(['ID', 'Entscheidung', 'Status', 'Bestätigt durch'],
    plan.decisions.map((d) => [d.id, d.title, d.status === 'accepted' ? 'festgelegt' : 'vorläufig', d.confirmed_by.join(', ')])));
  for (const d of plan.decisions) {
    add(`### ${d.id} ${para(d.title)}`);
    add(`**Entscheidung:** ${para(d.decision)}`);
    add(`**Begründung:** ${para(d.rationale)}`);
    if (d.alternatives.length) {
      add('**Verworfene Alternativen:**');
      add(bullets(d.alternatives.map((a) => `${a.option}: ${a.rejected_because}`)));
    }
    add(`**Folgen:** ${para(d.consequences)}`);
    if (d.fallback) add(`**Rückfall:** ${para(d.fallback)}`);
  }

  // 5
  add('## 5 Technologie-Stack');
  add(table(['Sprache', 'Version', 'Einsatz', 'Hinweis'], plan.stack.languages.map((x) => [x.name, x.version, x.where, x.note ?? ''])));
  add(table(['Laufzeit', 'Festlegung'], Object.entries(plan.stack.runtime)));
  add(table(['Paket', 'Geprüfte Version', 'Bereich', 'Zweck'], plan.stack.dependencies.map((x) => [x.name, x.version, x.scope, x.purpose])));
  add(table(['Infrastruktur', 'Version', 'Zweck'], plan.stack.infrastructure.map((x) => [x.name, x.version, x.purpose])));
  add('### Verzeichnisstruktur');
  add(table(['Pfad', 'Zweck'], plan.stack.repository_layout.map((x) => [`\`${x.path}\``, x.purpose])));

  // 6
  const a = plan.architecture;
  add('## 6 Architektur');
  add(para(a.overview));
  add('```mermaid', 'flowchart LR',
    '  subgraph iPad',
    '    APP["Web-App (SvelteKit)"]', '    SW["Service Worker (App-Shell)"]', '    WK["Storage-Worker"]',
    '    OPFS[("OPFS: Seiten, EPUB, Cover")]', '    IDB[("IndexedDB: Metadaten, Queue, Outbox")]',
    '    APP --- SW', '    APP --> WK --> OPFS', '    APP --> IDB',
    '  end',
    '  subgraph Server',
    '    CADDY["Caddy: TLS, statische Dateien, Proxy"]', '    KAVITA["Kavita"]', '    TR["Übersetzungsdienst (optional)"]', '    OPDS["OPDS-Server (optional)"]',
    '  end',
    '  LLM["Modell-Anbieter (lokal oder Cloud)"]',
    '  APP -- "HTTPS /api/ mit x-api-key" --> CADDY --> KAVITA',
    '  APP -- "HTTPS /translate/" --> CADDY', '  CADDY --> TR', '  TR --> KAVITA', '  TR --> LLM',
    '  APP -- "HTTPS /opds/" --> CADDY', '  CADDY --> OPDS',
    '```');
  add(table(['Komponente', 'Technik', 'Aufgaben'], a.components.map((x) => [x.name, x.tech, x.responsibilities.join('; ')])));
  add('### Proxy');
  add(table(['Pfad', 'Ziel', 'Hinweis'], a.proxy.routes.map((x) => [`\`${x.match}\``, x.target, x.note ?? ''])));
  add(`Freigegebene API-Präfixe: ${a.proxy.api_allowlist.map((x) => `\`${x}\``).join(', ')}`);
  if (a.proxy.api_allowlist_note) add(para(a.proxy.api_allowlist_note));
  add(table(['Cache-Regel für', 'Header'], a.proxy.cache_rules.map((x) => [x.path, `\`${x.header}\``])));
  add('Sicherheits-Header:');
  add(bullets(a.proxy.security_headers.map((h) => `\`${h}\``)));
  if (a.proxy.security_headers_note) add(para(a.proxy.security_headers_note));
  add('### Konfiguration');
  add(table(['Variable', 'Beispiel', 'Genutzt von', 'Bedeutung'], a.config.map((x) => [`\`${x.name}\``, x.example, x.used_by, x.description])));
  add('### Genutzte Kavita-Endpunkte');
  add(`Geprüft gegen: ${para(a.api_contract.verified_against)}. Authentifizierung: ${para(a.api_contract.auth)}.`);
  add(table(['ID', 'Methode', 'Pfad', 'Parameter', 'Zweck'], a.api_contract.endpoints.map((x) => [x.id, x.method, `\`${x.path}\``, x.params ?? '', x.purpose])));
  add('Im Spike T-008 zu bestätigen:');
  add(bullets(a.api_contract.to_confirm_in_spike));
  if (a.opds_contract) {
    add('### OPDS');
    add(`Geprüft gegen: ${para(a.opds_contract.verified_against)}. ${para(a.opds_contract.catalog_format)}`);
    if (a.opds_contract.reference_server) add(`Referenzserver: ${para(a.opds_contract.reference_server)}`);
    add(table(['Link-Relation', 'Verwendung'], a.opds_contract.link_relations.map((x) => [`\`${x.rel}\``, x.use])));
    add('Im Spike T-901 zu bestätigen:');
    add(bullets(a.opds_contract.to_confirm_in_spike));
  }
  add('### Datenmodell');
  add(para(a.data_model.database));
  if (a.data_model.key_convention) add(para(a.data_model.key_convention));
  add(table(['Tabelle', 'Schlüssel', 'Felder', 'Indizes'], a.data_model.tables.map((x) => [x.name, `\`${x.key}\``, x.fields, x.indexes ?? ''])));
  add(table(['OPFS-Pfad', 'Inhalt'], a.data_model.opfs_layout.map((x) => [`\`${x.path}\``, x.content])));
  add('### Abläufe');
  for (const f of a.flows) {
    add(`**${f.id} ${para(f.name)}**`);
    add(f.steps.map((s, i) => `${i + 1}. ${para(s)}`).join('\n'));
  }
  add('### Schnittstelle des Übersetzungsdienstes');
  add(table(['Methode', 'Pfad', 'Anfrage', 'Antwort', 'Fehler'],
    a.translator_api.endpoints.map((x) => [x.method, `\`${a.translator_api.base_path}${x.path}\``, x.request ?? '', x.response, (x.errors ?? []).join('; ')])));
  for (const x of a.translator_api.endpoints) if (x.notes) add(para(x.notes));
  add('### Sicherheit');
  add(bullets(a.security));

  // 7
  add('## 7 Anforderungen');
  const tasksFor = (id) => plan.tasks.filter((t) => t.requirements.includes(id)).map((t) => t.id).join(', ');
  const cats = [
    ['connection', 'Verbindung'], ['library', 'Bibliothek'], ['app', 'App und Betrieb'], ['reader', 'Bild-Reader'],
    ['offline', 'Offline'], ['sync', 'Synchronisation'], ['pdf', 'PDF'], ['epub', 'EPUB'], ['qol', 'Komfort (QoL)'], ['translate', 'Übersetzung'], ['opds', 'OPDS-Quellen'],
  ];
  for (const [key, name] of cats) {
    const rows = plan.requirements.functional.filter((r) => r.category === key);
    if (!rows.length) continue;
    add(`### ${name}`);
    add(table(['ID', 'Priorität', 'Anforderung', 'Beschreibung', 'Abnahmekriterien', 'Aufgaben'],
      rows.map((r) => [r.id, prio[r.priority], r.title, r.description, r.acceptance.join(' / '), tasksFor(r.id)])));
  }
  add('### Nicht-funktionale Anforderungen');
  add(table(['ID', 'Anforderung', 'Beschreibung', 'Nachweis', 'Aufgaben'],
    plan.requirements.non_functional.map((r) => [r.id, r.title, r.description, r.measure, tasksFor(r.id)])));

  // 8
  add('## 8 Phasen und Aufgaben');
  add(table(['Phase', 'Titel', 'Stufe', 'Version', 'Aufgaben', 'Pflicht (h)', 'Optional (h)', 'Ziel'],
    plan.phases.map((p) => {
      const ts = plan.tasks.filter((t) => t.phase === p.id);
      const req = ts.filter((t) => !t.optional);
      return [p.id, p.title, p.stage === 'first_target' ? 'erste Zielversion' : 'Ausbau', p.release, ts.length, sumH(req), sumH(ts) - sumH(req), p.goal];
    })));
  const ftPhases = new Set(plan.plan.first_target?.phases ?? []);
  if (ftPhases.size) {
    const ftTasks = required.filter((t) => ftPhases.has(t.phase));
    add(`Erste Zielversion: ${sumH(ftTasks)} h Pflichtaufwand in ${ftTasks.length} Aufgaben; Ausbau: ${sumH(required) - sumH(ftTasks)} h Pflicht, ${sumH(plan.tasks) - sumH(required)} h optional.`);
  }
  add('```mermaid', 'flowchart LR',
    ...plan.phases.map((p) => `  ${p.id}["${p.id} ${p.title}"]`),
    ...[...new Set(plan.tasks.flatMap((t) => t.depends_on
      .map((d) => plan.tasks.find((x) => x.id === d).phase)
      .filter((ph) => ph !== t.phase)
      .map((ph) => `  ${ph} --> ${t.phase}`)))],
    '```');
  add(`Längste Abhängigkeitskette (${cp.hours} h): ${cp.path.join(' → ')}`);
  add('Die Stundenwerte sind grobe Schätzungen zur Priorisierung, keine Zusagen.');
  for (const p of plan.phases) {
    const ts = plan.tasks.filter((t) => t.phase === p.id);
    add(`### ${p.id} ${para(p.title)}`);
    add(`**Ziel:** ${para(p.goal)}`);
    add('**Abschlusskriterien:**');
    add(bullets(p.exit_criteria));
    add(table(['ID', 'Aufgabe', 'Typ', 'h', 'Hängt ab von', 'Anforderungen'],
      ts.map((t) => [t.id, t.title + (t.optional ? ' (optional)' : ''), t.type, t.estimate_h, t.depends_on.join(', '), t.requirements.join(', ')])));
    for (const t of ts) {
      add(`#### ${t.id} ${para(t.title)}${t.optional ? ' (optional)' : ''}`);
      add(para(t.description));
      add(`Ergebnisse: ${t.deliverables.map((d) => `\`${d}\``).join(', ')}`);
      add('Abnahme:');
      add(bullets(t.acceptance_criteria));
      if (t.note) add(`Hinweis: ${para(t.note)}`);
    }
  }

  // 9
  const g = plan.github;
  add('## 9 GitHub');
  add(table(['Einstellung', 'Wert'], Object.entries(g.repository)));
  for (const r of g.rulesets) { add(`Regeln für \`${r.target}\`:`); add(bullets(r.rules)); }
  add('### Workflows');
  for (const w of g.workflows) {
    add(`**\`${w.file}\`** (eingeführt in ${w.introduced_by}). Auslöser: ${w.triggers.join(', ')}`);
    add(table(['Job', 'Schritte'], w.jobs.map((j) => [j.id, j.steps])));
  }
  add('Konventionen:');
  add(bullets(g.workflow_conventions));
  add('### Weitere GitHub-Funktionen');
  add(table(['Funktion', 'Einsatz'], g.other_features.map((x) => [x.feature, x.use])));
  add(`Dependabot: ${g.dependabot.ecosystems.join(', ')}; ${g.dependabot.schedule}; ${para(g.dependabot.grouping)}`);
  add(table(['Meilenstein', 'Phase'], g.milestones.map((m) => [m.title, m.phase])));
  add(`Projekt-Board: ${g.project_board.type}. Ansichten: ${g.project_board.views.join(', ')}. ${para(g.project_board.automation)}`);

  // 10
  add('## 10 Bereitstellung');
  add('Voraussetzungen:');
  add(bullets(plan.deployment.prerequisites));
  for (const v of plan.deployment.variants) {
    add(`### ${para(v.title)}${v.recommended ? ' (empfohlen)' : ''}`);
    add(`Kennung: \`${v.id}\`. Artefakte: ${v.artifacts.map((x) => `\`${x}\``).join(', ')}. Aufgaben: ${v.tasks.join(', ')}`);
    add(v.steps.map((s, i) => `${i + 1}. ${para(s)}`).join('\n'));
    add(`Aktualisierung: ${para(v.update)}`);
    if (v.notes) add(`Hinweis: ${para(v.notes)}`);
  }

  // 11
  add('## 11 Teststrategie');
  add(para(plan.test_strategy.principle));
  add(table(['Ebene', 'Werkzeug', 'Umfang'], plan.test_strategy.levels.map((x) => [x.level, x.tool, x.scope])));
  add('Bekannte Lücken:');
  add(bullets(plan.test_strategy.known_gaps));

  // 12
  add('## 12 Risiken');
  add(table(['ID', 'Risiko', 'Wahrscheinlichkeit', 'Auswirkung', 'Beschreibung', 'Gegenmaßnahme', 'Aufgaben'],
    plan.risks.map((r) => [r.id, r.title, lvl[r.probability], lvl[r.impact], r.description, r.mitigation, r.related_tasks.join(', ')])));

  // 13
  add('## 13 Offene Fragen');
  add('Bis zur Antwort gilt die Annahme; so blockiert keine Frage die Abarbeitung.');
  add(table(['ID', 'Frage', 'Antwort oder Annahme', 'Betrifft'], plan.open_questions.map((q) => [q.id, q.question, q.answer ?? `Annahme: ${q.default_assumption}`, q.blocks.join(', ')])));

  // 14
  add('## 14 Glossar und Quellen');
  add(table(['Begriff', 'Bedeutung'], plan.glossary.map((x) => [x.term, x.definition])));
  add(bullets(plan.sources.map((s) => `[${s.title}](${s.url})`)));

  return L.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// --------------------------------------------------------------------- Issues

function issues(plan) {
  const milestone = new Map(plan.github.milestones.map((m) => [m.phase, m.title]));
  return plan.tasks.map((t) => ({
    title: `[${t.id}] ${t.title}`,
    milestone: milestone.get(t.phase),
    labels: [...new Set([t.type, ...t.labels, ...(t.optional ? ['optional'] : [])])],
    body: [
      t.description, '',
      `**Phase:** ${t.phase}  `, `**Schätzung:** ${t.estimate_h} h  `,
      `**Hängt ab von:** ${t.depends_on.join(', ') || 'nichts'}  `,
      `**Anforderungen:** ${t.requirements.join(', ') || 'keine'}`, '',
      '### Ergebnisse', ...t.deliverables.map((d) => `- \`${d}\``), '',
      '### Abnahme', ...t.acceptance_criteria.map((c) => `- [ ] ${c}`), '',
      ...(t.note ? [`Hinweis: ${t.note}`, ''] : []),
      `_Quelle: plan/plan.yaml, Aufgabe ${t.id}_`,
    ].join('\n'),
  }));
}

// ----------------------------------------------------------------------- Main

const [cmd = 'validate', flag] = process.argv.slice(2);
const plan = load();
const { errors, warnings } = validate(plan);
for (const w of warnings) console.error(`Warnung: ${w}`);
for (const e of errors) console.error(`Fehler: ${e}`);
if (errors.length) {
  console.error(`\n${errors.length} Fehler, ${warnings.length} Warnungen`);
  process.exit(1);
}

if (cmd === 'validate') {
  console.log(`plan.yaml ist gültig: ${plan.tasks.length} Aufgaben, ${plan.requirements.functional.length + plan.requirements.non_functional.length} Anforderungen, ${warnings.length} Warnungen`);
} else if (cmd === 'render') {
  const md = render(plan);
  if (flag === '--check') {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* fehlt */ }
    if (current !== md) { console.error('PLAN.md ist nicht aktuell. Bitte `node plan.mjs render` ausführen.'); process.exit(1); }
    console.log('PLAN.md ist aktuell');
  } else {
    writeFileSync(OUT, md);
    console.log(`PLAN.md geschrieben (${md.split('\n').length} Zeilen)`);
  }
} else if (cmd === 'issues') {
  for (const i of issues(plan)) console.log(JSON.stringify(i));
} else if (cmd === 'order') {
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  for (const id of topoOrder(plan.tasks).order) console.log(`${id}\t${byId.get(id).phase}\t${byId.get(id).estimate_h}h\t${byId.get(id).title}`);
} else {
  console.error(`Unbekannter Befehl: ${cmd}`);
  process.exit(2);
}
