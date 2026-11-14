import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';

const kavita = { KAVITA_UPSTREAM: 'http://kavita:5000/' };

describe('Konfiguration', () => {
	it('ohne Anbieter-Variablen ist der Dienst aus, mit Standardwerten', () => {
		const config = loadConfig(kavita);
		expect(config.enabled).toBe(false);
		expect(config.kavitaUpstream).toBe('http://kavita:5000');
		expect(config.dailyLimit).toBe(300);
		expect(config.port).toBe(8787);
		expect(config.host).toBe('127.0.0.1');
		expect(config.provider).toBe('openai-compatible');
	});

	it('leere Variablen (Compose) gelten als nicht gesetzt', () => {
		const config = loadConfig({
			...kavita,
			TRANSLATOR_PROVIDER: 'openai-compatible',
			TRANSLATOR_BASE_URL: '',
			TRANSLATOR_MODEL: '',
			TRANSLATOR_API_KEY: '',
			TRANSLATOR_DAILY_LIMIT: ''
		});
		expect(config.enabled).toBe(false);
		expect(config.dailyLimit).toBe(300);
	});

	it('Basis-URL und Modell zusammen schalten den Dienst ein', () => {
		const config = loadConfig({
			...kavita,
			TRANSLATOR_BASE_URL: 'http://ollama:11434/v1/',
			TRANSLATOR_MODEL: 'ein-modell',
			TRANSLATOR_DAILY_LIMIT: '25'
		});
		expect(config).toMatchObject({
			enabled: true,
			baseUrl: 'http://ollama:11434/v1',
			model: 'ein-modell',
			dailyLimit: 25,
			apiKey: ''
		});
	});

	it('nur ein API-Schlüssel schaltet nichts ein', () => {
		expect(loadConfig({ ...kavita, TRANSLATOR_API_KEY: 'x' }).enabled).toBe(false);
	});

	it('halbe Konfiguration ist ein Startfehler', () => {
		expect(() => loadConfig({ ...kavita, TRANSLATOR_BASE_URL: 'http://x/v1' })).toThrow(
			ConfigError
		);
		expect(() => loadConfig({ ...kavita, TRANSLATOR_MODEL: 'm' })).toThrow(ConfigError);
	});

	it('KAVITA_UPSTREAM ist Pflicht', () => {
		expect(() => loadConfig({})).toThrow(/KAVITA_UPSTREAM/);
	});

	it.each([
		['TRANSLATOR_DAILY_LIMIT', '0'],
		['TRANSLATOR_DAILY_LIMIT', 'viel'],
		['TRANSLATOR_BASE_URL', 'ftp://x'],
		['TRANSLATOR_PROVIDER', 'unbekannt'],
		['PORT', '70000'],
		['TRANSLATOR_POINT_CROP', '5']
	])('lehnt %s=%s ab und nennt nur den Namen', (name, value) => {
		try {
			loadConfig({ ...kavita, [name]: value });
			expect.unreachable();
		} catch (error) {
			expect(error).toBeInstanceOf(ConfigError);
			expect((error as Error).message).toContain(name);
			expect((error as Error).message).not.toContain(value === '0' ? 'zzz' : value);
		}
	});

	it('Fehlermeldungen enthalten nie den Anbieter-Schlüssel', () => {
		try {
			loadConfig({ ...kavita, TRANSLATOR_API_KEY: 'GEHEIM-1234', TRANSLATOR_DAILY_LIMIT: 'x' });
			expect.unreachable();
		} catch (error) {
			expect((error as Error).message).not.toContain('GEHEIM');
		}
	});

	it('der Fake-Anbieter braucht keine weiteren Angaben und ist aktiv', () => {
		const config = loadConfig({ ...kavita, TRANSLATOR_PROVIDER: 'fake' });
		expect(config).toMatchObject({ enabled: true, provider: 'fake', model: 'fake-model' });
	});
});
