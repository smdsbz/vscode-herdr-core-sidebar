import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_AGENTS, agentLabel, baseForCommand, baseOf } from './agents';
import { terminal } from './testdata';

const IN = { cwd: 'C:\\Users\\me\\Projects\\app' };
const shell = (foreground: string, extra: Partial<{ name: string }> = {}) => ({ pid: 1, name: extra.name ?? foreground, argv: [foreground], cwd: IN.cwd });

test('a terminal that runs a listed agent stands on that agent\u2019s logo', () => {
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['qoder'] }), DEFAULT_AGENTS), 'qoder');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['C:\\Tools\\Qoder.CMD', '--version'] }), DEFAULT_AGENTS), 'qoder', 'by the name of its file, whatever its case or extension');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['/usr/local/bin/claude'] }), DEFAULT_AGENTS), 'claude');
});

test('the names are looked at in turn: the app reported, the program in the foreground, the one started with', () => {
	// Started through a shell, as the qoder entry does: only what it reports as says which agent it is.
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['pwsh.exe'], foreground: shell('cmd.exe'), status: { state: 'working', app: 'qodercli' } }), DEFAULT_AGENTS), 'qoder', 'the app it reports as');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['/bin/bash'], foreground: shell('claude'), status: { state: 'idle', app: 'some-wrapper' } }), DEFAULT_AGENTS), 'claude', 'typed into a plain shell: the program in the foreground');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['codex'], status: { state: 'done', app: 'npm' } }), DEFAULT_AGENTS), 'codex', 'a name that is no agent\u2019s is passed over');
});

test('another spelling of a listed agent counts for it, and only while that agent is listed', () => {
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['qodercli'] }), DEFAULT_AGENTS), 'qoder');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['claude-code'] }), DEFAULT_AGENTS), 'claude');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['qodercli'] }), ['qwen']), 'terminal');
});

test('a command of the setting is offered on the mark its terminal stands on', () => {
	assert.equal(baseForCommand('qoder', DEFAULT_AGENTS), 'qoder');
	assert.equal(baseForCommand('C:\\Tools\\Qoder.CMD', DEFAULT_AGENTS), 'qoder', 'by the name of its file, whatever its case or extension');
	assert.equal(baseForCommand('kimi', [...DEFAULT_AGENTS, 'kimi']), 'fallback', 'a listed agent nobody has a logo for');
	assert.equal(baseForCommand('qodercli', ['qodercli']), 'fallback', 'an alias listed alone is generic, as a terminal running it is');
});

test('a command of the setting is called by its file\u2019s name, without its extension', () => {
	assert.equal(agentLabel('qoder'), 'qoder');
	assert.equal(agentLabel('C:\\Tools\\Qoder.CMD'), 'Qoder');
	assert.equal(agentLabel('/usr/local/bin/claude'), 'claude');
});

test('any other terminal stands on the terminal\u2019s glyph, a program that reports included', () => {
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['/bin/bash'] }), DEFAULT_AGENTS), 'terminal');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['terraform'], status: { state: 'blocked', app: 'terraform' } }), DEFAULT_AGENTS), 'terminal', 'a program that reports and is no agent');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['qoder'] }), []), 'terminal', 'nothing listed');
	assert.equal(baseOf(undefined, DEFAULT_AGENTS), 'terminal', 'a terminal the core no longer lists');
});

test('an agent of the list that has no logo here stands on the generic one', () => {
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['kimi'] }), [...DEFAULT_AGENTS, 'kimi']), 'fallback');
	assert.equal(baseOf(terminal('t1', { ...IN, argv: ['kimi'], status: { state: 'working', app: 'kimi' } }), DEFAULT_AGENTS), 'terminal');
});
