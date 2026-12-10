import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminal } from './testdata';
import { terminalName } from './names';

const HOME = '/home/me';
const APP = '/srv/app';

test('a terminal is called by its name, else by what its agent reports, else by its folder, else by its app, else by its address', () => {
	assert.equal(terminalName(terminal('t4', { name: 'review', cwd: APP, status: { state: 'working', msg: 'Fix login' } }), 't4', HOME), 'review');
	assert.equal(terminalName(terminal('t4', { name: '  ', cwd: APP }), 't4', HOME), 'app');
	assert.equal(terminalName(terminal('t5', { cwd: APP, status: { state: 'working', msg: ' Fix login ' } }), 't5', HOME), 'Fix login');
	assert.equal(terminalName(terminal('t6', { cwd: APP, foreground: { pid: 1, name: 'bash', argv: ['/bin/bash'], cwd: `${APP}/src` } }), 't6', HOME), 'src');
	assert.equal(terminalName(terminal('t7', { cwd: HOME }), 't7', HOME), '~');
	assert.equal(terminalName(terminal('t8', { cwd: '', argv: ['npm'], status: { state: 'working', app: 'watch' } }), 't8', HOME), 'watch');
	assert.equal(terminalName(terminal('t9', { cwd: '', argv: ['C:\\tools\\claude.exe'] }), 't9', HOME), 'claude.exe');
	assert.equal(terminalName(undefined, 't10', HOME), 't10');
});

test('a finished terminal is called by its name, else by its app, else by its address', () => {
	assert.equal(terminalName(terminal('t4', { state: 'finished', name: 'review' }), 't4', HOME), 'review');
	assert.equal(terminalName(terminal('t5', { state: 'finished', cwd: APP, argv: ['npm'], status: { state: 'done', msg: 'All tests pass' } }), 't5', HOME), 'npm');
});
