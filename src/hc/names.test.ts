import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminal } from './testdata';
import { reportOf, terminalName } from './names';

const HOME = '/home/me';
const APP = '/srv/app';

test('a terminal is called by its name, else by "<app> · <msg>", else by its app, else by its folder, else by its address', () => {
	assert.equal(terminalName(terminal('t4', { name: 'review', cwd: APP, status: { state: 'working', msg: 'Fix login' } }), 't4', HOME), 'review');
	assert.equal(terminalName(terminal('t5', { cwd: APP, status: { state: 'working', app: 'claude', msg: ' Running tests ' } }), 't5', HOME), 'claude · Running tests');
	assert.equal(terminalName(terminal('t6', { cwd: `${APP}/src`, argv: ['npm'] }), 't6', HOME), 'npm', 'the program it runs, before the folder it is in');
	assert.equal(terminalName(terminal('t7', { cwd: '', argv: ['npm'], status: { state: 'idle', app: 'watch' } }), 't7', HOME), 'watch');
	assert.equal(terminalName(terminal('t8', { cwd: '', argv: ['C:\\tools\\claude.exe'] }), 't8', HOME), 'claude.exe');
	assert.equal(terminalName(terminal('t9', { cwd: HOME, argv: [] }), 't9', HOME), '~', 'the folder only once nothing else names it');
	assert.equal(terminalName(terminal('t10', { cwd: '', argv: [] }), 't10', HOME), 't10');
	assert.equal(terminalName(undefined, 't11', HOME), 't11');
});

test('what an agent reports is "<app> · <msg>", the message alone without an app, nothing without a message', () => {
	assert.equal(reportOf(terminal('t4', { status: { state: 'working', app: 'claude', msg: ' Running tests ' } })), 'claude · Running tests');
	assert.equal(reportOf(terminal('t4', { status: { state: 'blocked', kind: 'permission', msg: 'Allow this command?' } })), 'bash · Allow this command?', 'the program stands in for the app');
	assert.equal(reportOf(terminal('t4', { status: { state: 'working', app: 'claude' } })), '');
	assert.equal(reportOf(terminal('t4')), '');
});

test('a finished terminal is called by its name, else by its app, else by its address', () => {
	assert.equal(terminalName(terminal('t4', { state: 'finished', name: 'review' }), 't4', HOME), 'review');
	assert.equal(terminalName(terminal('t5', { state: 'finished', cwd: APP, argv: ['npm'], status: { state: 'done', msg: 'All tests pass' } }), 't5', HOME), 'npm');
});
