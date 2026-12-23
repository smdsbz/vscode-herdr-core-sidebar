import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_AGENTS } from '../hc/agents';
import { REMOTE_TERMINALS, SPLIT_DOC, terminal } from '../hc/testdata';
import type { MachineInfo, Terminal } from '../hc/types';
import { buildMachines, projectLine } from './model';
import type { MachineView, SpaceView } from './protocol';

const PROJECT = 'C:\\Users\\me\\Projects\\app';
const IN_PROJECT = { cwd: PROJECT };
const ELSEWHERE = { cwd: 'C:\\Users\\me\\elsewhere' };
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

function machines(folders: string[], docs: Map<string, unknown> = DOCS, overrides: Partial<{ connected: boolean; machines: MachineInfo[]; agents: readonly string[] }> = {}, extra: Terminal[] = []): MachineView[] {
	return buildMachines({
		terminals: [...terminals(), ...extra],
		layoutDocs: docs,
		machines: overrides.machines ?? BUILD_BOX,
		connected: overrides.connected ?? true,
		folders: folders.map((path) => ({ path, real: path })),
		caseMode: 'insensitive',
open: new Set(['t3']),
home: 'C:\\Users\\me',
agents: overrides.agents ?? DEFAULT_AGENTS,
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

test('the list is machines, their spaces, and the tabs of each, with a project open or without', () => {
	const shown = machines([PROJECT]);
	assert.deepEqual(
		shown.map((machine) => [machine.machine, machine.title, machine.state]),
		[
			[null, 'This computer', 'connected'],
			['build-box', 'build-box', 'connected'],
		],
		'other machines are in the list while a project is open too',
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
assert.equal('dot' in first, false, 'a tab has no mark: its row shows none');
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
	// Another project: nothing on this computer is in it, so every space starts folded; the list is the same otherwise.
	const elsewhere = machines(['C:\\Users\\me\\Projects\\other']);
	assert.deepEqual(
		elsewhere.map((machine) => [machine.machine, machine.related]),
		[
			[null, true],
			['build-box', false],
		],
		'the project is on this computer, wherever its folders are; the other machine holds nothing of it',
	);
	assert.deepEqual(elsewhere[0].spaces.map((space) => space.related), [false, false, false]);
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
		withHelper.rows.map((row) => [row.address, row.paneId, row.row, row.tree]),
		[
			['t8', 'p-t8', 'elsewhere / bash', ['stem']],
			['t16', null, 'elsewhere / lint', ['stem', 'end']],
		],
		'the terminal on screen is the first line, its helper one level under it',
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
			shown.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId, row.tree]),
			[
				['t2', 'p-t2', ['stem']],
				['t10', null, ['stem', 'end']],
				['t3', null, ['stem']],
			],
			`${how}: the one on screen, the helper under the line of the terminal that started it, then the one out of sight`,
		);
		assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13', 't9'], `${how}: the machine\u2019s lines are what they are without that pane, and the terminal outside the project`);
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
		assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13', 't9'], `${how}: the machine\u2019s lines are what they are without that pane, and the terminal outside the project`);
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

test('a stacked or hidden pane\u2019s agent is a line of its tab with its status, and its terminal counts into the names', () => {
	for (const [how, root] of [
		['stacked', { type: 'stack', active: 'p-t3', children: [pane('t2'), pane('t3')] }],
		['hidden', { type: 'row', children: [pane('t2', { hidden: true }), pane('t3')] }],
	] as const) {
		assert.equal(local(root).spaces[0].tabs[0].rows.find((row) => row.address === 't2')?.dot, 'working', `${how}: the agent under it is one of the tab\u2019s lines`);
	}
	// One pane on screen, a blocked one hidden.
	const blocked = terminal('t17', { ...IN_PROJECT, labels: { 'herdr.space': 'spC', 'herdr.tab': 'tbE' }, status: { state: 'blocked', app: 'codex', msg: 'Allow this command?' } });
	const doc = (root: unknown) => new Map<string, unknown>([['', { spaces: [{ ...LOCAL_DOC.spaces[2], tabs: [{ id: 'tbE', name: '', root }] }] }]]);
	assert.equal(machines([PROJECT], doc({ type: 'row', children: [pane('t15'), pane('t17', { hidden: true })] }), {}, [blocked])[0].spaces[0].tabs[0].rows.find((row) => row.address === 't17')?.dot, 'blocked', 'the hidden pane is a line too, with what its agent reports');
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
assert.deepEqual(shown.rows.map((row) => row.address), ['t3', 't15', 't11', 't13', 't9'], `${how}: none of the tab\u2019s terminals is a line of its machine; t14 belongs to spB by its label now`);
assert.deepEqual(shown.spaces[0].rows.map((row) => row.address), ['t14'], `${how}: a terminal whose space remains takes it as its line`);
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
assert.deepEqual(hiddenRoot.rows.map((row) => row.address), ['t11', 't13', 't9'], 't3 belongs to spA by its label now');
assert.deepEqual(hiddenRoot.spaces[0].rows.map((row) => row.address), ['t3'], 'its space takes it as its line');
	const hiddenStack = local({ type: 'stack', active: 'p-t2', children: [pane('t2', { hidden: true }), pane('t3', { hidden: true })] });
	assert.deepEqual(
		hiddenStack.spaces[0].tabs[0].rows.map((row) => [row.address, row.paneId, row.tree]),
		[
			['t2', null, ['stem']],
			['t10', null, ['stem', 'end']],
			['t3', null, ['stem']],
		],
		'every pane of the stack is hidden: all of them are lines, the helper under the line that started it',
	);
	assert.deepEqual(hiddenStack.rows.map((row) => row.address), ['t11', 't13', 't9']);
});

test('the helpers of a tab hang from its thumbnail as a tree: each under the terminal that started it, roots in the order of the panes, children in the order they were started', () => {
	// t2 and t3 are the boxes. t2 started t18, then t10; t10 started t17; t3 started t16.
	const extra = [
		terminal('t16', { ...IN_PROJECT, parent: 't3', name: 'watch', created_ms: 50 }),
		terminal('t17', { ...IN_PROJECT, parent: 't10', name: 'lint', created_ms: 40 }),
		terminal('t18', { ...IN_PROJECT, parent: 't2', name: 'build', created_ms: 20 }),
	];
	const first = spaces(machines([PROJECT], DOCS, {}, extra), null)[0].tabs[0];
	assert.equal(first.panes.length, 2, 'a helper adds no box: the thumbnail is its panes');
	assert.deepEqual(
		first.rows.map((row) => [row.address, row.paneId, row.row, row.tree]),
		[
			['t18', null, 'app / build', ['branch']],
			['t10', null, 'app / bash', ['branch']],
			['t17', null, 'app / lint', ['stem', 'end']],
			['t16', null, 'app / watch', ['end']],
		],
		't2\u2019s helpers in the order they were started, what t10 started under t10, then t3\u2019s; a helper reads like any terminal',
	);
});

test('under a tab that is lines, a helper is a level under the line of the terminal that started it', () => {
	const own = [
		terminal('t30', { ...IN_PROJECT, name: 'migrate', argv: ['psql'] }),
		terminal('t31', { ...IN_PROJECT, parent: 't30', name: 'test' }),
		terminal('t32', { ...IN_PROJECT, parent: 't31', name: 'lint' }),
	];
	const doc = new Map<string, unknown>([['', { spaces: [{ id: 'spL', name: 'lines', folder: PROJECT, tabs: [tab('tbL', '', 't30')] }] }]]);
	const lines = machines([PROJECT], doc, {}, own)[0].spaces[0].tabs[0];
	assert.deepEqual(lines.panes, []);
	assert.deepEqual(
		lines.rows.map((row) => [row.address, row.paneId, row.tree]),
		[
			['t30', 'p-t30', ['stem']],
			['t31', null, ['stem', 'end']],
			['t32', null, ['stem', 'none', 'end']],
		],
		'the terminal on screen is the line under the tab, its helper a level under it, that one\u2019s a level under it',
	);
});

test('a helper of a stacked or hidden pane\u2019s terminal is under that line; a helper of a box hangs from the thumbnail, after it', () => {
	const root = { type: 'row', children: [pane('t2'), { type: 'stack', active: 'p-t3', children: [pane('t3'), pane('t9')] }] };
	const [first, ...otherTabs] = LOCAL_DOC.spaces[0].tabs;
	const [firstSpace, ...otherSpaces] = LOCAL_DOC.spaces;
	const doc = new Map<string, unknown>([['', { spaces: [{ ...firstSpace, tabs: [{ ...first, root }, ...otherTabs] }, ...otherSpaces] }]]);
	const extra = [
		terminal('t20', { ...IN_PROJECT, parent: 't9', name: 'deploy' }),
		terminal('t21', { ...IN_PROJECT, parent: 't20', name: 'check' }),
	];
	const shown = machines([PROJECT], doc, {}, extra)[0];
	assert.deepEqual(
		shown.spaces[0].tabs[0].rows.map((row) => [row.address, row.tree]),
		[
			['t9', ['stem']],
			['t20', ['stem', 'end']],
			['t21', ['stem', 'none', 'end']],
			['t10', ['end']],
		],
	);
	assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13'], 'none of them is a line of the machine too');
});

test('a helper that is done shows it on its own line', () => {
	const done = (address: string, parent: string | null) =>
		terminal(address, { ...IN_PROJECT, parent, turn: 1, labels: { 'herdr.seen': '0' }, status: { state: 'done', app: 'codex' } });
	const besideAWorkingBox = machines([PROJECT], DOCS, {}, [done('t20', 't2')])[0].spaces[0].tabs[0];
	assert.equal(besideAWorkingBox.rows.find((row) => row.address === 't20')?.dot, 'done');
});

test('a terminal whose parent, a helper, has ended is a line of its machine, as it was', () => {
	const extra = [
		terminal('t20', { ...IN_PROJECT, parent: 't2', state: 'finished', exit_code: 0 }),
		terminal('t21', { ...IN_PROJECT, parent: 't20', name: 'lint' }),
	];
	const shown = machines([PROJECT], DOCS, {}, extra)[0];
	assert.deepEqual(shown.spaces[0].tabs[0].rows.map((row) => row.address), ['t10'], 'the ended helper is no line, and nothing ties its terminal to the tab');
	assert.deepEqual(shown.rows.map((row) => row.address), ['t11', 't13', 't9', 't21'], 'that terminal is a line of its machine, as before; so is t9, which is outside the project');
});

test('with a project open, a space is related when it was made in the project or when a terminal of it is inside; only related ones start expanded', () => {
	// A space made in the project, its terminal gone elsewhere; a space made elsewhere, one of its terminals inside the project; one altogether outside.
	const doc = new Map<string, unknown>([['', { spaces: [
		{ id: 'spMade', name: 'made', folder: PROJECT, tabs: [tab('tbM', '', 't40')] },
		{ id: 'spRan', name: 'ran', folder: ELSEWHERE.cwd, tabs: [tab('tbR', '', 't41', 't42'), tab('tbO', '', 't43')] },
	] }]]);
	const own = [terminal('t40', ELSEWHERE), terminal('t41', ELSEWHERE), terminal('t42', IN_PROJECT), terminal('t43', ELSEWHERE)];
	const [here, other] = machines([PROJECT], doc, {}, own);
	assert.deepEqual(
		here.spaces.map((space) => [space.title, space.related, space.tabs.map((tab) => tab.tabId)]),
		[
			['made', true, ['tbM']],
			['ran', true, ['tbR', 'tbO']],
		],
		'made in the project, or with a terminal inside it. Expanded, a space shows every tab it has, the one outside the project too',
	);
	assert.deepEqual([here.related, other.machine, other.related], [true, 'build-box', false], 'the other machine holds nothing of the project, so it starts folded as a whole');
	assert.deepEqual(
		machines([], doc, {}, own).map((machine) => [machine.related, machine.spaces.map((space) => space.related)]),
		[
			[true, [true, true]],
			[true, []],
		],
		'with no project open nothing starts folded',
	);
});

test('the line at the top names the project by the full path of each of its folders, and nothing when none is open', () => {
	const folder = (path: string) => ({ path, real: path });
	assert.equal(projectLine([]), '');
	assert.equal(projectLine([folder(PROJECT)]), PROJECT);
	assert.equal(projectLine([folder(PROJECT), folder(ELSEWHERE.cwd)]), `${PROJECT}, ${ELSEWHERE.cwd}`);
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

test('terminals in no space are lines of their machine, after its spaces, the labelled ones first, in the project or not', () => {
	const shown = machines([PROJECT]);
	const placed = new Set(shown[0].spaces.flatMap((space) => space.tabs.flatMap((tab) => [...tab.panes, ...tab.rows].map((item) => item.address))));
	assert.deepEqual(shown[0].rows.map((row) => row.address).filter((address) => placed.has(address)), [], 'a terminal that is in a space is no line of the machine too');
	assert.deepEqual(
		shown[0].rows.map((row) => [row.address, row.row, row.dot]),
		[
			['t11', 'app / codex', 'done'],
			['t13', 'app / export', 'done'],
			['t9', '~ / bash', 'none'],
		],
		'a line reads "folder / name"; the machine above already says which machine it is on. Every terminal in no space is a line, the one outside the project too',
	);
});

test('a finished turn is done until someone looks at it: in its line', () => {
	const agent = (seen: string) => terminal('t20', { ...IN_PROJECT, turn: 3, labels: { 'herdr.space': 'spS', 'herdr.tab': 'tbS', 'herdr.seen': seen }, status: { state: 'done', app: 'codex' } });
	const doc = new Map<string, unknown>([['', { spaces: [{ id: 'spS', name: '', folder: PROJECT, tabs: [tab('tbS', '', 't20')] }] }]]);
	const shown = (seen: string) => spaces(machines([PROJECT], doc, {}, [agent(seen)]), null)[0];
	const unseen = shown('2');
	assert.equal(unseen.tabs[0].rows[0].dot, 'done');
	const seen = shown('3');
	assert.equal(seen.tabs[0].rows[0].dot, 'idle', 'looked at: only the dot changes');
	assert.equal(seen.tabs[0].rows[0].row, 'app / codex', 'its name stays');
	assert.match(seen.tabs[0].rows[0].tooltip, /\ndone\n/, 'and so does what its agent said');
});

test('every line and every box says what its terminal is drawn on: its agent\u2019s logo, the generic one, or the terminal', () => {
	const line = (t: Terminal, agents: readonly string[] = DEFAULT_AGENTS) => machines([PROJECT], NO_DOCS, { agents }, [t])[0].rows.find((row) => row.address === t.address);
	assert.equal(line(terminal('t40', { ...IN_PROJECT, argv: ['qoder'] }))?.base, 'qoder');
	assert.equal(line(terminal('t41', { ...IN_PROJECT, argv: ['some-agent'] }), [...DEFAULT_AGENTS, 'some-agent'])?.base, 'fallback', 'an agent of the list with no logo here');
	assert.equal(line(terminal('t42', { ...IN_PROJECT, argv: ['/bin/bash'] }))?.base, 'terminal');
	assert.equal(line(terminal('t43', { ...IN_PROJECT, argv: ['qoder'] }), [])?.base, 'terminal', 'nothing listed: no agent');
	const [box, other] = machines([PROJECT])[0].spaces[0].tabs[0].panes;
	assert.deepEqual([box.base, box.dot], ['claude', 'working'], 'a pane that is a terminal: its agent is the app it reports as');
	assert.equal(other.base, 'terminal');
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
			['build-box', 0, ['build-box/t9', 'build-box/t4', 'build-box/t5', 'build-box/t6']],
		],
		'all of one moment: the order they were listed in',
	);
});

test('every machine is listed, with a project open or without: one with nothing to show, one that is away, one added for a single task', () => {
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
agents: DEFAULT_AGENTS,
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
		[
			[null, 'connected', 0, 1],
			['build-box', 'connected', 0, 0],
		],
		'with a project open, the other machine is listed all the same',
	);
	assert.deepEqual(
		shape(one({ machines: [{ name: 'sandbox', target: 'user@10.0.0.8', state: 'connected', why: null, temporary: true }] })),
		[
			[null, 'connected', 0, 1],
			['sandbox', 'connected', 0, 0],
		],
		'and one added for a single task',
	);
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
agents: DEFAULT_AGENTS,
	});
	assert.deepEqual(
		shown.map((machine) => [machine.machine, machine.title, machine.state, machine.why]),
		[
			[null, 'This computer', 'connected', null],
['vps', 'vps', 'needs_login', 'the host key is not known yet'],
		],
	);
});

test('the lines of a machine are its terminals in no tab, newest first', () => {
	const made = (id: string, later: number) => terminal(id, { ...IN_PROJECT, created_ms: 1796782081474 + later });
	const shown = machines([PROJECT], DOCS, {}, [made('t30', 30), made('t25', 25), made('t20', 20)]);
	assert.deepEqual(
		shown[0].rows.map((row) => row.address),
		['t30', 't25', 't20', 't11', 't13', 't9'],
		'nobody orders these by hand: the newest first; the fixture ones were made at once, so they keep the order they were listed in',
	);
});

	test('a loose terminal started under a space hangs under that space, newest first, and not under the machine', () => {
		const made = (id: string, later: number) => terminal(id, { ...IN_PROJECT, created_ms: 1796782081474 + later, labels: { 'herdr.space': 'spA' } });
		const shown = machines([PROJECT], DOCS, {}, [made('t40', 10), made('t41', 20)]);
		const space = spaces(shown, null).find((candidate) => candidate.spaceId === 'spA') as SpaceView;
		assert.deepEqual(space.rows.map((row) => row.address), ['t41', 't40'], 'the newest first');
		assert.deepEqual(shown[0].rows.filter((row) => ['t40', 't41'].includes(row.address)).map((row) => row.address), [], 'not lines of the machine too');
	});

	test('a loose line of a space that has left the layout is a line of the machine again', () => {
		const shown = machines([PROJECT], DOCS, {}, [terminal('t40', { ...IN_PROJECT, labels: { 'herdr.space': 'spGone' } })]);
		assert.deepEqual(shown[0].rows.map((row) => row.address).includes('t40'), true);
	});

	test('a space whose tabs are all gone is still listed while a loose line of its own lives', () => {
		const docs = new Map<string, unknown>([['', { spaces: [{ id: 'spL', name: 'lone', folder: PROJECT, tabs: [] }] }]]);
		const shown = machines([PROJECT], docs, {}, [terminal('t40', { ...IN_PROJECT, labels: { 'herdr.space': 'spL' }, name: 'lone' })]);
		const space = spaces(shown, null).find((candidate) => candidate.spaceId === 'spL') as SpaceView;
		assert.deepEqual(space.tabs, []);
		assert.deepEqual(space.rows.map((row) => row.address), ['t40']);
		assert.deepEqual(shown[0].rows.filter((row) => row.address === 't40').length, 0, 'not a line of the machine too');
	});

test('a line says whether its terminal is in the tab and whether it is live', () => {
	const shown = machines([PROJECT]);
	const first = spaces(shown, null)[0].tabs[0];
	assert.deepEqual(first.rows.map((row) => [row.address, row.inTab, row.live]), [['t10', false, true]], 'a helper follows the terminal that started it, so it is not the tab’s own');
	assert.deepEqual(first.panes.map((pane) => [pane.address, pane.live]), [['t2', true], ['t3', true]]);
	const withDead = local({ id: 'tbA', type: 'row', children: [pane('t2'), pane('t3'), pane('t7')] });
	assert.deepEqual(
		withDead.spaces[0].tabs[0].panes.map((pane) => [pane.address, pane.live]),
		[['t2', true], ['t3', true], ['t7', false]],
		'a finished one stays where it is',
	);
});

test('keep shows as kept on the pane and the line, and the tooltip says what it brings', () => {
	const doc = {
		spaces: [
			{ id: 'spA', name: '', folder: PROJECT, tabs: [tab('tbA', '', 't40', 't41'), tab('tbB', '', 't42')] },
		],
	};
	const extra = [
		terminal('t40', { ...IN_PROJECT, labels: LOCAL_LABELS, keep: true }),
		terminal('t41', { ...IN_PROJECT, labels: LOCAL_LABELS }),
		terminal('t42', { ...IN_PROJECT, labels: { 'herdr.space': 'spA', 'herdr.tab': 'tbB', where: 'app / 2' }, keep: true }),
		terminal('t43', { cwd: 'C:\\Users\\me', keep: true }),
		terminal('t44', { ...IN_PROJECT, parent: 't40', keep: true }),
	];
	const shown = machines([PROJECT], new Map<string, unknown>([['', doc]]), {}, extra)[0];
	const [first, second] = shown.spaces[0].tabs;
	assert.deepEqual(first.panes.map((pane) => [pane.address, pane.kept]), [['t40', true], ['t41', false]], 'the pane carries its keep');
	assert.deepEqual(second.rows.map((row) => [row.address, row.kept, row.tooltip.includes('kept: hc brings it back after a loss')]), [['t42', true, true]], 'the one line of a single-pane tab carries it, and the tooltip tells of it');
	assert.deepEqual(first.rows.map((row) => [row.address, row.kept]), [['t44', true]], 'the helper under a kept starter carries it too');
	assert.equal(shown.rows.find((row) => row.address === 't43')?.kept, true, 'the loose line carries it');
	assert.equal(shown.rows.find((row) => row.address === 't9')?.kept, false, 'one without keep is not kept');
});
