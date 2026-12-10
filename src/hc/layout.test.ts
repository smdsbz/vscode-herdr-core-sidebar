import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutTab } from './layout';
import { SPLIT_DOC } from './testdata';

function near(actual: number, expected: number): boolean {
	return Math.abs(actual - expected) < 1e-9;
}

test('a tab with one terminal fills its thumbnail', () => {
	const { panes, aside } = layoutTab({ type: 'block', content: { terminal: 't7' } });
	assert.deepEqual(panes.map((p) => [p.content.terminal, p.rect]), [['t7', { x: 0, y: 0, w: 1, h: 1 }]]);
	assert.deepEqual(aside, []);
});

test("herdr-app's weights place panes: left, then right-top and right-bottom", () => {
	const { panes, aside } = layoutTab(SPLIT_DOC.spaces[0].tabs[0].root);
	assert.deepEqual(panes.map((p) => p.content.terminal), ['t4', 't5', 't6']);
	const [t4, t5, t6] = panes.map((p) => p.rect);
	const right = 0.5675398111343384;
	const top = 1.148139238357544 / (1.148139238357544 + 0.8518607020378113);
	assert.ok(near(t4.x, 0) && near(t4.w, right) && near(t4.y, 0) && near(t4.h, 1));
	assert.ok(near(t5.x, right) && near(t5.w, 1 - right) && near(t5.y, 0) && near(t5.h, top), 't5 sits top-right');
	assert.ok(near(t6.x, right) && near(t6.w, 1 - right) && near(t6.y, top) && near(t6.h, 1 - top), 't6 sits below t5');
	assert.deepEqual(aside, []);
});

test('a row splits left to right, a column top to bottom, unweighted children equally', () => {
	const row = layoutTab({ type: 'row', children: [{ type: 'block', content: { terminal: 'a' } }, { type: 'block', content: { terminal: 'b' } }] });
	assert.deepEqual(
		row.panes.map((p) => p.rect),
		[
			{ x: 0, y: 0, w: 0.5, h: 1 },
			{ x: 0.5, y: 0, w: 0.5, h: 1 },
		],
	);
	const column = layoutTab({ type: 'column', children: [{ type: 'block', content: { terminal: 'a' } }, { type: 'block', content: { terminal: 'b' } }] });
	assert.deepEqual(
		column.panes.map((p) => p.rect),
		[
			{ x: 0, y: 0, w: 1, h: 0.5 },
			{ x: 0, y: 0.5, w: 1, h: 0.5 },
		],
	);
});

test('a stack shows its active child; the others are listed beside, not drawn', () => {
	const { panes, aside } = layoutTab({ type: 'stack', active: 'second', children: [{ type: 'block', id: 'first', content: { terminal: 't1' } }, { type: 'block', id: 'second', content: { terminal: 't2' } }, { type: 'block', id: 'third', content: { terminal: 't3' } }] });
	assert.deepEqual(panes.map((p) => p.content.terminal), ['t2']);
	assert.deepEqual(aside.map((c) => c.terminal), ['t1', 't3']);
});

test('a hidden pane takes no room and is still listed; a mod pane is placed without an address', () => {
	const { panes, aside } = layoutTab({
		type: 'row',
		children: [{ type: 'block', hidden: true, content: { terminal: 't1' } }, { type: 'block', content: { mod: 'files', props: { bare: true } } }, { type: 'block', content: { terminal: 't2' }, size: { weight: 3 } }],
	});
	assert.deepEqual(panes.map((p) => [p.content.kind, p.content.terminal, p.rect.w]), [['mod', null, 0.25], ['terminal', 't2', 0.75]]);
	assert.deepEqual(aside.map((c) => c.terminal), ['t1']);
});

test('a node type this extension does not know still lays out its children', () => {
	const { panes } = layoutTab({ type: 'something-new', children: [{ content: { terminal: 't1' } }, { content: { terminal: 't2' } }] });
	assert.deepEqual(
		panes.map((p) => [p.content.terminal, p.rect.y]),
		[['t1', 0], ['t2', 0.5]],
	);
	assert.deepEqual(layoutTab(undefined).panes, []);
});
