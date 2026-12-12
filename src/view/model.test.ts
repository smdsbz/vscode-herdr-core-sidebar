import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REMOTE_TERMINALS, SPLIT_DOC, terminal } from '../hc/testdata';
import type { MachineInfo, Terminal } from '../hc/types';
import { buildMachines } from './model';
import type { MachineView, SpaceView } from './protocol';

const PROJECT = 'C:\\Users\\me\\Projects\\app';
const IN_PROJECT = { cwd: PROJECT };
const LOCAL_LABELS = { 'herdr.space': 'spA', 'herdr.tab': 'tbA', where: 'app / 1' };
/** A tab as herdr-app writes it: an arrangement with the tab's id around its panes. */
const tab = (id: string, name: string, ...terminals: string[]) => ({ id, name, root: { id, type: 'row', children: terminals.map((t) => ({ id: `p-${t}`, type: 'block', content: { terminal: t } })) } });
const LOCAL_DOC = {
	spaces: [
		{ id: 'spA', name: '', folder: PROJECT, tabs: [tab('tbA', '', 't2', 't3'), tab('tbB', 'build', 't8')] },
		{ id: 'spB', name: 'docs', folder: 'C:\\Users\\me\\docs', tabs: [tab('tbD', '', 't14')] },
		{ id: 'spC', name: '', folder: PROJECT, tabs: [tab('tbE', '', 't15')] },
	],
};
const DOCS = new Map<string, unknown>([
	['', LOCAL_DOC],
	['build-box', SPLIT_DOC],
]);
const NO_DOCS = new Map<string, unknown>();
const BUILD_BOX: MachineInfo[] = [{ name: 'build-box', target: 'user@10.0.0.7', state: 'connected', why: null, temporary: false }];

const terminals = () => [
	terminal('t2', { ...IN_PROJECT, labels: LOCAL_LABELS, name: 'review', status: { state: 'working', app: 'claude', msg: 'Reading src' } }),
	terminal('t3', { ...IN_PROJECT, cwd: `${PROJECT}\\src`, labels: LOCAL_LABELS, foreground: { pid: 1, name: 'bash', argv: ['/bin/bash'], cwd: `${PROJECT}\\src` } }),
	terminal('t10', { ...IN_PROJECT, parent: 't2' }),
	terminal('t8', { cwd: 'C:\\Users\\me\\elsewhere', labels: { 'herdr.space': 'spA', 'herdr.tab': 'tbB', where: 'app / build' } }),
	terminal('t14', { ...IN_PROJECT, labels: { 'herdr.space': 'spB', 'herdr.tab': 'tbD', where: 'docs / 1' } }),
	// In the layout, but with no `where` label: its space is called after the folder it is in.
	terminal('t15', { ...IN_PROJECT, cwd: `${PROJECT}\\notes`, labels: { 'herdr.space': 'spC', 'herdr.tab': 'tbE' }, foreground: { pid: 4, name: 'bash', argv: ['/bin/bash'], cwd: `${PROJECT}\\notes` } }),
	// Agents whose last turn ended unseen: the label still tells of the turn before.
	terminal('t11', { ...IN_PROJECT, turn: 1, labels: { 'herdr.space': 'spZ', 'herdr.tab': 'tbZ', 'herdr.seen': '0', where: 'z / 2' }, status: { state: 'done', app: 'codex' } }),
	terminal('t13', { ...IN_PROJECT, name: 'export', turn: 1, labels: { 'herdr.seen': '0' }, status: { state: 'done', app: 'agent-cli' } }),
	terminal('t9', { cwd: 'C:\\Users\\me' }),
	terminal('t7', { ...IN_PROJECT, labels: { 'herdr.space': 'spZ', 'herdr.tab': 'tbZ' }, state: 'finished', exit_code: 0 }),
	terminal('build-box/t9', { cwd: '/opt/x', name: 'builder' }),
	...REMOTE_TERMINALS,
];

function machines(folders: string[], docs: Map<string, unknown> = DOCS, overrides: Partial<{ connected: boolean; machines: MachineInfo[] }> = {}, extra: Terminal[] = []): MachineView[] {
	return buildMachines({
		terminals: [...terminals(), ...extra],
		layoutDocs: docs,
		machines: overrides.machines ?? BUILD_BOX,
		connected: overrides.connected ?? true,
		folders: folders.map((path) => ({ path, real: path })),
		caseMode: 'insensitive',
		open: new Set(['t3']),
		home: 'C:\\Users\\me',
	});
}

/** [space id, space title, its tabs as [tab id, tab title]] */
const outline = (machine: MachineView) => machine.spaces.map((space) => [space.spaceId, space.title, space.tabs.map((tab) => [tab.tabId, tab.title])]);
const spaces = (shown: MachineView[], name: string | null): SpaceView[] => (shown.find((machine) => machine.machine === name) ?? { spaces: [] }).spaces;
const pane = (terminal: string, more: object = {}) => ({ id: `p-${terminal}`, type: 'block', content: { terminal }, ...more });
/** The local document with the first tab\u2019s panes arranged as `root`: all else is as it is. */
const local = (root: unknown) => {
	const [first, ...otherTabs] = LOCAL_DOC.spaces[0].tabs;
	const [firstSpace, ...otherSpaces] = LOCAL_DOC.spaces;
	return machines([PROJECT], new Map<string, unknown>([['', { spaces: [{ ...firstSpace, tabs: [{ ...first, root }, ...otherTabs] }, ...otherSpaces] }]]))[0];
};

test('the list is machines, their spaces, and the tabs of each', () => {
	const shown = machines([PROJECT]);
	assert.deepEqual(
		shown.map((machine) => [machine.machine, machine.title, machine.state]),
		[[null, 'This computer', 'connected']],
		'other machines stay out while a project is open',
	);
	assert.deepEqual(outline(shown[0]), [
		['spA', 'app', [['tbA', '1'], ['tbB', 'build']]],
		['spB', 'docs', [['tbD', '1']]],
		['spC', 'notes', [['tbE', '1']]],
	]);
});

test('a tab is its thumbnail, named by the labels when nobody named it; helpers sit under it', () => {
	const first = spaces(machines([PROJECT]), null)[0].tabs[0];
	assert.equal(first.title, '1');
	assert.equal(first.dot, 'working');
	assert.deepEqual(
		first.panes.map((pane) => [pane.address, pane.paneId, pane.label, pane.sub, pane.dot, pane.open, pane.x, pane.w]),
		[
			['t2', 'p-t2', 'review', 'app', 'working', false, 0, 0.5],
			['t3', 'p-t3', 'bash', 'src', 'none', true, 0.5, 0.5],
		],
		'a tab\u{2019}s arrangement is drawn: the two panes side by side',
	);
	assert.deepEqual(first.rows.map((row) => [row.address, row.paneId]), [['t10', null]]);
	assert.match(first.panes[0].tooltip, /t2\nreview\nworking\nReading src\nclaude\napp \/ 1\nC:\\Users\\me\\Projects\\app$/);
});

test('a tab whose terminals left the project is still listed while its space is the project', () => {
	const second = spaces(machines([PROJECT]), null)[0].tabs[1];
	assert.deepEqual(second.rows.map((row) => row.address), ['t8'], 'with one pane on screen, the tab is its line');
	assert.deepEqual(machines(['C:\\Users\\me\\Projects\\other']).flatMap((machine) => machine.spaces), []);
});

test('a tab with one pane on screen is lines, not a thumbnail: that terminal first, keeping its pane to be split from', () => {
	const second = spaces(machines([PROJECT]), null)[0].tabs[1];
	assert.deepEqual(second.panes, []);
	assert.deepEqual(
		second.rows.map((row) => [row.address, row.paneId, row.row]),
		[['t8', 'p-t8', 'elsewhere / bash']],
	);
	const withHelper = spaces(machines([PROJECT], DOCS, {}, [terminal('t16', { cwd: 'C:\\Users\\me\\elsewhere', parent: 't8', name: 'lint' })]), null)[0].tabs[1];
	assert.deepEqual(withHelper.panes, [], 'a helper under it does not make a thumbnail');
	assert.deepEqual(
		withHelper.rows.map((row) => [row.address, row.paneId, row.row]),
		[
			['t8', 'p-t8', 'elsewhere / bash'],
			['t16', null, 'elsewhere / lint'],
		],
		'the terminal on screen is the first line, its helper under it',
	);
});

test('of a stack, the terminal on screen is the first line and the one under it next', () => {
	const blocks = [
		{ id: 'p-t2', type: 'block', content: { terminal: 't2' } },
		{ id: 'p-t3', type: 'block', content: { terminal: 't3' } },
	];
	const stacked = new Map<string, unknown>([['', { spaces: [{ ...LOCAL_DOC.spaces[0], tabs: [{ id: 'tbA', name: '', root: { type: 'stack', active: 'p-t3', children: blocks } }] }] }]]);
	const first = spaces(machines([PROJECT], stacked), null)[0].tabs[0];
	assert.deepEqual(first.panes, []);
	assert.deepEqual(
		first.rows.map((row) => [row.address, row.paneId, row.row]),
		[
			['t3', 'p-t3', 'src / bash'],
			['t2', null, 'app / review'],
			['t10', null, 'app / bash'],
		],
	);
});

test('a stacked or hidden pane\u2019s terminal is a line of its tab, not of its machine too', () => {
	const cases: [string, unknown][] = [
		['stacked', { type: 'stack', active: 'p-t2', children: [pane('t2'), pane('t3')] }],
		['hidden', { type: 'row', children: [pane('t2'), pane('t3', { hidden: true })] }],
	];
	for (const [how, root] of cases) {
		const shown = local(root);
		assert.deepEqual(
			shown.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
			[
				['t2', 'p-t2'],
				['t3', null],
				['t10', null],
			],
			`${how}: under its tab, after the one on screen and before the helper`,
		);
		assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13'], `${how}: the machine\u2019s lines are what they are without that pane`);
	}
	// The same on another machine: t4 on screen, the column with t5 and t6 under it in the stack.
	const { children } = SPLIT_DOC.spaces[0].tabs[0].root;
	const remoteDoc = { spaces: [{ ...SPLIT_DOC.spaces[0], tabs: [{ ...SPLIT_DOC.spaces[0].tabs[0], root: { type: 'stack', active: children[0].id, children } }] }] };
	const remote = machines([], new Map<string, unknown>([['build-box', remoteDoc]]))[1];
	assert.deepEqual(
		remote.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
		[
			['build-box/t4', children[0].id],
			['build-box/t5', null],
			['build-box/t6', null],
		],
		'stacked on another machine: under its tab',
	);
	assert.deepEqual(remote.rows.map((row) => row.address), ['build-box/t9'], 'stacked on another machine: the machine\u2019s line is the one in no tab');
});

test('a helper of a stacked or hidden pane\u2019s agent is a line of that tab', () => {
	for (const [how, root] of [
		['stacked', { type: 'stack', active: 'p-t3', children: [pane('t2'), pane('t3')] }],
		['hidden', { type: 'row', children: [pane('t2', { hidden: true }), pane('t3')] }],
	] as const) {
		const shown = local(root);
		assert.deepEqual(
			shown.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
			[
				['t3', 'p-t3'],
				['t2', null],
				['t10', null],
			],
			`${how}: the helper follows the agent it was started from, under its tab`,
		);
		assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13'], `${how}: the machine\u2019s lines are what they are without that pane`);
	}
	// The same on another machine: t4 on screen, the column with t5 and t6 under it in the stack, a helper of t6.
	const { children } = SPLIT_DOC.spaces[0].tabs[0].root;
	const remoteDoc = { spaces: [{ ...SPLIT_DOC.spaces[0], tabs: [{ ...SPLIT_DOC.spaces[0].tabs[0], root: { type: 'stack', active: children[0].id, children } }] }] };
	const remote = machines([], new Map<string, unknown>([['build-box', remoteDoc]]), {}, [terminal('build-box/t8', { parent: 'build-box/t6', cwd: '/srv/api-server' })])[1];
	assert.deepEqual(
		remote.spaces[0].tabs[0].rows.map((row) => row.address),
		['build-box/t4', 'build-box/t5', 'build-box/t6', 'build-box/t8'],
		'stacked on another machine: the helper is under its tab',
	);
	assert.deepEqual(remote.rows.map((row) => row.address), ['build-box/t9'], 'stacked on another machine: the machine\u2019s line is the one in no tab');
});

test('a stacked or hidden pane\u2019s agent counts into its tab\u2019s dot, and its terminal into the names', () => {
	for (const [how, root] of [
		['stacked', { type: 'stack', active: 'p-t3', children: [pane('t2'), pane('t3')] }],
		['hidden', { type: 'row', children: [pane('t2', { hidden: true }), pane('t3')] }],
	] as const) {
		assert.equal(local(root).spaces[0].tabs[0].dot, 'working', `${how}: the tab\u2019s dot is what the agent under it reports`);
	}
	// One pane on screen, a blocked one hidden.
	const blocked = terminal('t17', { ...IN_PROJECT, labels: { 'herdr.space': 'spC', 'herdr.tab': 'tbE' }, status: { state: 'blocked', app: 'codex', msg: 'Allow this command?' } });
	const doc = (root: unknown) => new Map<string, unknown>([['', { spaces: [{ ...LOCAL_DOC.spaces[2], tabs: [{ id: 'tbE', name: '', root }] }] }]]);
	assert.equal(machines([PROJECT], doc({ type: 'row', children: [pane('t15'), pane('t17', { hidden: true })] }), {}, [blocked])[0].spaces[0].tabs[0].dot, 'blocked', 'the most urgent of the tab, the hidden pane included');
	// Only the hidden pane's terminal says where it is: it names the tab and the space.
	const quiet = terminal('t18', IN_PROJECT);
	const telling = terminal('t19', { ...IN_PROJECT, labels: { 'herdr.space': 'spC', 'herdr.tab': 'tbE', where: 'notes / auth' } });
	const named = machines([PROJECT], doc({ type: 'row', children: [pane('t18'), pane('t19', { hidden: true })] }), {}, [quiet, telling])[0];
	assert.deepEqual([named.spaces[0].title, named.spaces[0].tabs[0].title], ['notes', 'auth'], 'a hidden pane that says where it is names its tab and its space');
	// A space nobody named is called after its first terminal in the arrangement, which here is under the stack.
	const under = terminal('t20', { cwd: `${PROJECT}\\alpha` });
	const onScreen = terminal('t21', { cwd: `${PROJECT}\\beta` });
	const plain = new Map<string, unknown>([['', { spaces: [{ id: 'spN', name: '', folder: '', tabs: [{ id: 'tbN', name: '', root: { type: 'stack', active: 'p-t21', children: [pane('t20'), pane('t21')] } }] }] }]]);
	assert.equal(machines([], plain, {}, [under, onScreen])[0].spaces[0].title, 'alpha', 'the first terminal of a space is the first in its arrangement, on screen or not');
});

test('with a project open, a tab is shown when a stacked or hidden pane\u2019s terminal is in it', () => {
	for (const [how, root] of [
		['stacked', { type: 'stack', active: 'p-t8', children: [pane('t8'), pane('t2')] }],
		['hidden', { type: 'row', children: [pane('t8'), pane('t2', { hidden: true })] }],
	] as const) {
		// A space outside the project, whose terminal on screen is outside it too: t2 inside is what has it shown.
		const doc = new Map<string, unknown>([['', { spaces: [{ ...LOCAL_DOC.spaces[1], tabs: [{ id: 'tbX', name: '', root }] }] }]]);
		const shown = machines([PROJECT], doc)[0];
		assert.deepEqual(outline(shown), [['spB', 'docs', [['tbX', 'build']]]], `${how}: listed for the terminal it holds inside the project`);
		assert.deepEqual(
			shown.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
			[
				['t8', 'p-t8'],
				['t2', null],
				['t10', null],
			],
			`${how}: with its helper`,
		);
		assert.deepEqual(shown.rows.map((row) => row.address), ['t3', 't14', 't15', 't11', 't13'], `${how}: none of the tab\u2019s terminals is a line of its machine`);
	}
});

test('a tab with no pane on screen is listed, its terminals as lines', () => {
	const hiddenRoot = local({ type: 'block', hidden: true, content: { terminal: 't2' } });
	assert.deepEqual([hiddenRoot.spaces[0].tabs[0].title, hiddenRoot.spaces[0].tabs[0].panes], ['1', []], 'the arrangement itself is hidden: lines only, no thumbnail');
	assert.deepEqual(
		hiddenRoot.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
		[
			['t2', null],
			['t10', null],
		],
	);
	assert.deepEqual(hiddenRoot.rows.map((row) => row.address), ['t3', 't11', 't13']);
	const hiddenStack = local({ type: 'stack', active: 'p-t2', children: [pane('t2', { hidden: true }), pane('t3', { hidden: true })] });
	assert.deepEqual(
		hiddenStack.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId]),
		[
			['t2', null],
			['t3', null],
			['t10', null],
		],
		'every pane of the stack is hidden: all of them are lines',
	);
	assert.deepEqual(hiddenStack.rows.map((row) => row.address), ['t11', 't13']);
});

test('a terminal nobody named is called by its program, after what its agent reports', () => {
	const unnamed = [
		terminal('t20', { ...IN_PROJECT, status: { state: 'working', app: 'claude', msg: 'Reading src' } }),
		terminal('t21', { ...IN_PROJECT, cwd: `${PROJECT}\\src`, argv: ['npm'] }),
	];
	const doc = new Map<string, unknown>([['', { spaces: [{ id: 'spU', name: '', folder: PROJECT, tabs: [tab('tbU', '', 't20', 't21')] }] }]]);
	assert.deepEqual(
		spaces(machines([PROJECT], doc, {}, unnamed), null)[0].tabs[0].panes.map((pane) => [pane.label, pane.sub]),
		[
			['claude · Reading src', 'app'],
			['npm', 'src'],
		],
		'a box is called by its agent and what it reports, else by its program; the line under it says the folder',
	);
	const lines = machines([], NO_DOCS, {}, unnamed)[0].rows;
	assert.deepEqual(
		lines.filter((row) => unnamed.some((t) => t.address === row.address)).map((row) => row.row),
		['app / claude · Reading src', 'src / npm'],
		'a line reads "folder / " and the name its box would have',
	);
});

test('terminals in no space are lines of their machine, the labelled ones first', () => {
	const shown = machines([PROJECT]);
	assert.deepEqual(
		shown[0].rows.map((row) => [row.address, row.row, row.dot]),
		[
			['t11', 'app / codex', 'done'],
			['t13', 'app / export', 'done'],
		],
		'a line reads "folder / name"; the machine above already says which machine it is on',
	);
});

test('a finished turn is done until someone looks at it: in its line and its tab', () => {
	const agent = (seen: string) => terminal('t20', { ...IN_PROJECT, turn: 3, labels: { 'herdr.space': 'spS', 'herdr.tab': 'tbS', 'herdr.seen': seen }, status: { state: 'done', app: 'codex' } });
	const doc = new Map<string, unknown>([['', { spaces: [{ id: 'spS', name: '', folder: PROJECT, tabs: [tab('tbS', '', 't20')] }] }]]);
	const shown = (seen: string) => spaces(machines([PROJECT], doc, {}, [agent(seen)]), null)[0];
	const unseen = shown('2');
	assert.deepEqual([unseen.tabs[0].dot, unseen.tabs[0].rows[0].dot], ['done', 'done']);
	const seen = shown('3');
	assert.deepEqual([seen.tabs[0].dot, seen.tabs[0].rows[0].dot], ['idle', 'idle'], 'looked at: only the dot changes');
	assert.equal(seen.tabs[0].rows[0].row, 'app / codex', 'its name stays');
	assert.match(seen.tabs[0].rows[0].tooltip, /\ndone\n/, 'and so does what its agent said');
});

test('without a project every machine is a group: this one first, then the added ones', () => {
	const shown = machines([]);
	assert.deepEqual(
		shown.map((machine) => [machine.machine, machine.title]),
		[
			[null, 'This computer'],
			['build-box', 'build-box'],
		],
	);
	assert.deepEqual(
		shown[0].rows.map((row) => [row.address, row.row]),
		[
			['t11', 'app / codex'],
			['t13', 'app / export'],
			['t9', '~ / bash'],
		],
	);
	const remote = shown[1];
	assert.equal(remote.state, 'connected');
	assert.deepEqual(outline(remote), [[SPLIT_DOC.spaces[0].id, 'api-server', [[SPLIT_DOC.spaces[0].tabs[0].id, '1']]]]);
	assert.deepEqual(
		remote.spaces[0].tabs[0].panes.map((pane) => [pane.address, pane.label, pane.sub, Math.round(pane.x * 100), Math.round(pane.y * 100)]),
		[
			['build-box/t4', 'shell', 'api-server', 0, 0],
			['build-box/t5', 'watch', 'api-server', 57, 0],
			['build-box/t6', 'psql', 'api-server', 57, 57],
		],
	);
	assert.deepEqual(
		remote.rows.map((row) => [row.address, row.row]),
		[['build-box/t9', 'x / builder']],
	);
});

test('without the layout document every terminal is a line of its machine', () => {
	const shown = machines([], NO_DOCS);
	assert.deepEqual(
		shown.map((machine) => [machine.title, machine.spaces.length, machine.rows.map((row) => row.address)]),
		[
			['This computer', 0, ['t2', 't3', 't10', 't8', 't14', 't15', 't11', 't13', 't9']],
			['build-box', 0, ['build-box/t4', 'build-box/t5', 'build-box/t6', 'build-box/t9']],
		],
		'terminals that say which tab they are in stay together',
	);
});

test('a machine with nothing to show is listed only where a space could be started on it', () => {
	const one = (overrides: Partial<{ connected: boolean; machines: MachineInfo[] }> = {}, folders: string[] = []) =>
		buildMachines({
			terminals: [terminal('t13', IN_PROJECT)],
			layoutDocs: NO_DOCS,
			machines: overrides.machines ?? BUILD_BOX,
			connected: overrides.connected ?? true,
			folders: folders.map((path) => ({ path, real: path })),
			caseMode: 'insensitive',
			open: new Set<string>(),
			home: 'C:\\Users\\me',
		});
	const shape = (shown: MachineView[]) => shown.map((machine) => [machine.machine, machine.state, machine.spaces.length, machine.rows.length]);
	assert.deepEqual(
		shape(one()),
		[
			[null, 'connected', 0, 1],
			['build-box', 'connected', 0, 0],
		],
		'a connected machine is there to start a space on',
	);
	assert.deepEqual(
		shape(one({ machines: [{ name: 'build-box', target: 'user@10.0.0.7', state: 'unreachable', why: null, temporary: false }] })),
		[
			[null, 'connected', 0, 1],
			['build-box', 'unreachable', 0, 0],
		],
		'a machine that is away is listed all the same, with its state',
	);
	assert.deepEqual(
		shape(one({}, [PROJECT])),
		[[null, 'connected', 0, 1]],
		'with a project open, only this machine\u{2019}s spaces would be listed',
	);
	assert.deepEqual(shape(one({ machines: [{ name: 'sandbox', target: 'user@10.0.0.8', state: 'connected', why: null, temporary: true }] })), [[null, 'connected', 0, 1]], 'nor one added for a single task');
	assert.deepEqual(machines([PROJECT], DOCS, { connected: false }), [], 'nothing is listed before hc answers');
	assert.deepEqual(
		machines([], NO_DOCS, { machines: [] }).map((machine) => [machine.machine, machine.state]),
		[
			[null, 'connected'],
			['build-box', 'unreachable'],
		],
		'a machine no listing names, but a terminal does, is still a group',
	);
});

test('a machine waiting for a login carries what hc says of it, for its line to show', () => {
	const shown = buildMachines({
		terminals: [],
		layoutDocs: NO_DOCS,
		machines: [{ name: 'vps', target: 'user@10.0.0.7', state: 'needs_login', why: 'the host key is not known yet', temporary: false }],
		connected: true,
		folders: [],
		caseMode: 'insensitive',
		open: new Set<string>(),
		home: 'C:\\Users\\me',
	});
	assert.deepEqual(
		shown.map((machine) => [machine.machine, machine.title, machine.state, machine.why]),
		[
			[null, 'This computer', 'connected', null],
			['vps', 'vps', 'needs_login', 'the host key is not known yet'],
		],
	);
});
