import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REMOTE_TERMINALS, SPLIT_DOC, terminal } from '../hc/testdata';
import { buildGroups } from './model';
import type { GroupView, ListGroupView, TabGroupView } from './protocol';

const PROJECT = 'C:\\Users\\me\\Projects\\app';
const IN_PROJECT = { cwd: PROJECT };
const LOCAL_LABELS = { 'herdr.space': 'spA', 'herdr.tab': 'tbA', where: 'app / 1' };
const LOCAL_DOC = {
	spaces: [
		{
			id: 'spA',
			name: '',
			folder: PROJECT,
			tabs: [
				{ id: 'tbA', name: '', root: { type: 'column', children: [{ type: 'block', content: { terminal: 't2' } }, { type: 'block', content: { terminal: 't3' } }] } },
				{ id: 'tbB', name: 'build', root: { type: 'block', content: { terminal: 't8' } } },
			],
		},
	],
};
const DOCS = new Map<string, unknown>([
	['', LOCAL_DOC],
	['smdsbz-gateway-sh', SPLIT_DOC],
]);
const NO_DOCS = new Map<string, unknown>();

const terminals = () => [
	terminal('t2', { ...IN_PROJECT, labels: LOCAL_LABELS, name: 'review', status: { state: 'working', app: 'claude', msg: 'Reading src' } }),
	terminal('t3', { ...IN_PROJECT, cwd: `${PROJECT}\\src`, labels: LOCAL_LABELS, foreground: { pid: 1, name: 'bash', argv: ['/bin/bash'], cwd: `${PROJECT}\\src` } }),
	terminal('t10', { ...IN_PROJECT, parent: 't2' }),
	terminal('t8', { cwd: 'C:\\Users\\me\\elsewhere', labels: { 'herdr.space': 'spA', 'herdr.tab': 'tbB', where: 'app / build' } }),
	terminal('t11', { ...IN_PROJECT, labels: { 'herdr.space': 'spZ', 'herdr.tab': 'tbZ', where: 'z / 2' }, status: { state: 'done', app: 'codex' } }),
	terminal('t13', { ...IN_PROJECT, name: 'materialize', status: { state: 'done', app: 'qodercli' } }),
	terminal('t9', { cwd: 'C:\\Users\\me' }),
	terminal('t7', { ...IN_PROJECT, labels: { 'herdr.space': 'spZ', 'herdr.tab': 'tbZ' }, state: 'finished', exit_code: 0 }),
	terminal('smdsbz-gateway-sh/t9', { cwd: '/opt/x', name: 'builder' }),
	...REMOTE_TERMINALS,
];

function groups(folders: string[], docs: Map<string, unknown> = DOCS): GroupView[] {
	return buildGroups({
		terminals: terminals(),
		layoutDocs: docs,
		machineOrder: ['smdsbz-gateway-sh'],
		folders: folders.map((path) => ({ path, real: path })),
		caseMode: 'insensitive',
		open: new Set(['t3']),
		home: 'C:\\Users\\me',
	});
}

const keys = (shown: GroupView[]): string[] => shown.map((group) => group.key);
const tab = (shown: GroupView[], key: string): TabGroupView => {
	const group = shown.find((candidate) => candidate.key === key);
	assert.ok(group && group.kind === 'tab', `${key} is listed as a tab`);
	return group;
};

test('with a project open, a tab shows when one of its terminals is in it, and other machines stay out', () => {
	const shown = groups([PROJECT]);
	assert.deepEqual(keys(shown), ['tab::spA:tbA', 'tab::spA:tbB', 'labelled::spZ\u0000tbZ', 'loose:']);
	assert.deepEqual(
		shown.map((group) => group.machine),
		[null, null, null, null],
	);
});

test('the tab thumbnail follows the document, names come from the labels, a helper sits under its agent', () => {
	const group = tab(groups([PROJECT]), 'tab::spA:tbA');
	assert.equal(group.title, 'app / 1');
	assert.equal(group.dot, 'working');
	assert.deepEqual(
		group.panes.map((pane) => [pane.address, pane.label, pane.sub, pane.dot, pane.open, pane.y, pane.h]),
		[
			['t2', 'review', 'app', 'working', false, 0, 0.5],
			['t3', 'src', 'bash', 'none', true, 0.5, 0.5],
		],
	);
	assert.deepEqual(
		group.rows.map((row) => [row.address, row.row, row.machine]),
		[['t10', 'app / bash', null]],
		'a line under a tab reads "folder / name"; the heading above already names the machine',
	);
	assert.match(group.panes[0].tooltip, /t2\nreview\nworking\nReading src\nclaude\napp \/ 1\nC:\\Users\\me\\Projects\\app$/);
});

test('a tab whose terminals left the project is still listed while its space is the project', () => {
	const group = tab(groups([PROJECT]), 'tab::spA:tbB');
	assert.deepEqual(
		group.panes.map((pane) => pane.address),
		['t8'],
	);
	assert.deepEqual(
		groups(['C:\\Users\\me\\Projects\\other']).map((candidate) => candidate.key),
		[],
	);
});

test('without a project every terminal is listed: tabs by machine, then the rest', () => {
	const shown = groups([]);
	assert.deepEqual(keys(shown), ['tab::spA:tbA', 'tab::spA:tbB', 'tab:smdsbz-gateway-sh:spe4fe5049dcd26f872b32bd45b340e496:tbd50afc61b7ffb3bf1491e9016a102aaa', 'labelled::spZ\u0000tbZ', 'loose:', 'loose:smdsbz-gateway-sh']);
	const remote = tab(shown, 'tab:smdsbz-gateway-sh:spe4fe5049dcd26f872b32bd45b340e496:tbd50afc61b7ffb3bf1491e9016a102aaa');
	assert.equal(remote.title, 'warmup-round / 1');
	assert.equal(remote.machine, 'smdsbz-gateway-sh');
	assert.deepEqual(
		remote.panes.map((pane) => [pane.address, pane.label, pane.sub, Math.round(pane.x * 100), Math.round(pane.y * 100)]),
		[
			['smdsbz-gateway-sh/t4', 'root', 'bash', 0, 0],
			['smdsbz-gateway-sh/t5', 'leetcode', 'bash', 57, 0],
			['smdsbz-gateway-sh/t6', 'leetcode', 'bash', 57, 57],
		],
	);
	const loose = shown.find((candidate): candidate is ListGroupView => candidate.key === 'loose:');
	assert.deepEqual(
		loose?.rows.map((row) => [row.address, row.row, row.dot, row.machine]),
		[
			['t13', 'app / materialize', 'done', null],
			['t9', '~ / bash', 'none', null],
		],
		'this machine\'s loose terminals read "folder / name" and carry no machine, like a local tab heading',
	);
	const remoteLoose = shown.find((candidate): candidate is ListGroupView => candidate.key === 'loose:smdsbz-gateway-sh');
	assert.deepEqual(
		[remoteLoose?.title, remoteLoose?.rows.map((row) => [row.address, row.row, row.machine])],
		['', [['smdsbz-gateway-sh/t9', 'x / builder', 'smdsbz-gateway-sh']]],
		'loose terminals have no heading; a line on another machine names that machine on its right',
	);
	assert.deepEqual(
		(shown.find((candidate) => candidate.key === 'labelled::spZ\u0000tbZ') as ListGroupView).rows.map((row) => [row.address, row.row, row.machine]),
		[['t11', 'app / codex', null]],
	);
});

test('without the layout document, tabs are groups named by their labels, and helpers follow their agent', () => {
	const shown = groups([], NO_DOCS);
	assert.ok(shown.every((group) => group.kind === 'list'));
	assert.deepEqual(
		shown.map((group) => [group.title, group.machine, (group as ListGroupView).rows.map((row) => row.address)]),
		[
			['app / 1', null, ['t2', 't3', 't10']],
			['app / build', null, ['t8']],
			['z / 2', null, ['t11']],
			['', null, ['t13', 't9']],
			['warmup-round / 1', 'smdsbz-gateway-sh', ['smdsbz-gateway-sh/t4', 'smdsbz-gateway-sh/t5', 'smdsbz-gateway-sh/t6']],
			['', 'smdsbz-gateway-sh', ['smdsbz-gateway-sh/t9']],
		],
	);
});
