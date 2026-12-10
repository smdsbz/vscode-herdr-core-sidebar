import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminal } from './testdata';
import { terminalLabel } from './types';

test('a terminal is called by its name, else by the app it reports as or runs, else by its address', () => {
	assert.equal(terminalLabel(terminal('build-box/t4', { name: 'review' }), 'build-box/t4'), 'review');
	assert.equal(terminalLabel(terminal('t5', { argv: ['npm'], status: { state: 'working', app: 'watch' } }), 't5'), 'watch');
	assert.equal(terminalLabel(terminal('t6', { argv: ['C:\\tools\\claude.exe'] }), 't6'), 'claude.exe');
	assert.equal(terminalLabel(terminal('t7', { name: '' }), 't7'), 'bash');
	assert.equal(terminalLabel(undefined, 't8'), 't8');
});
