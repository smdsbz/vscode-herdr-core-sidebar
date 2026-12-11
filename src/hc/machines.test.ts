import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HcRpcError } from './connection';
import { addFailureOf, cliFailure, installArgs, shellLine } from './machines';

test('the arguments that copy hc to a machine are hc\u{2019}s own install flow', () => {
	assert.deepEqual(installArgs('user@10.0.0.7'), ['machine', 'add', 'user@10.0.0.7', '--install']);
});

test('the line typed into a terminal is in the syntax of the shell the extension named for it', () => {
	assert.equal(shellLine('win32', 'C:\\Program Files\\herdr-core\\hc.exe', 'machine', 'add', 'user@10.0.0.7'), "& 'C:\\Program Files\\herdr-core\\hc.exe' machine add 'user@10.0.0.7'");
	assert.equal(shellLine('linux', '/home/user/.local/bin/hc', 'machine', 'login', 'build-box'), "'/home/user/.local/bin/hc' machine login 'build-box'");
});

test('a quote in what was typed cannot end the word it is quoted as', () => {
	assert.equal(shellLine('win32', 'hc.exe', 'machine', 'add', "it's"), "& 'hc.exe' machine add 'it''s'");
	assert.equal(shellLine('linux', 'hc', 'machine', 'add', "it's"), `'hc' machine add 'it'\\''s'`);
});

test('what hc said of a failure is the message of its error, not the JSON around it', () => {
	const stderr = '{"error":{"hint":"run `hc machine add` in a terminal","kind":"hc_missing","message":"hc is not installed on vps"}}\n';
	assert.equal(cliFailure(stderr), 'hc is not installed on vps');
	assert.equal(cliFailure('something else went wrong\n'), 'something else went wrong');
	assert.equal(cliFailure(''), '');
});

test('what a failed add asks for: install, or the terminal, or just what hc said', () => {
	const code = -32000;
	const of = (kind: string) => new HcRpcError(code, 'the message', kind);
	assert.equal(addFailureOf(of('hc_missing')), 'install');
	assert.equal(addFailureOf(of('incompatible')), 'install');
	assert.equal(addFailureOf(of('unreachable')), 'terminal');
	assert.equal(addFailureOf(of('needs_login')), 'terminal');
	assert.equal(addFailureOf(of('name_taken')), 'told');
	assert.equal(addFailureOf(of('already_added')), 'told');
	assert.equal(addFailureOf(of('')), 'told');
	assert.equal(addFailureOf(new Error('not connected to herdr-core')), 'told');
});
