import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSpace, addTab, findPaneOfTerminal, lastPaneOf, moveSpace, moveTab, newSpace, newTab, paneBlock, paneCount, removeNode, removePane, removeSpace, removeTab, splitPane, swapPanes, terminalsOf } from './document';

// The trees here are read the way the assertions spell them, so they are typed loosely on purpose.
type Tree = Record<string, any>;

const term = (id: string): Tree => ({ id, type: 'block', content: { terminal: id } });
const container = (type: string, children: Tree[]): Tree => ({ id: `${type}-${children.length}`, type, children });
const weight = (root: Tree, id: string): number => {
	const size = find(root, id).size;
	return typeof size?.weight === 'number' ? size.weight : 1;
};
/** The node with this id; a test that asks for one that is not there has already failed. */
function find(node: Tree, id: string): Tree {
	if (node.id === id) {
		return node;
	}
	for (const child of node.children ?? []) {
		if (child.id === id || JSON.stringify(child).includes(`"id":"${id}"`)) {
			return find(child, id);
		}
	}
	throw new Error(`no node ${id}`);
}

test('a split reuses a parent that runs the same way, and wraps the pane otherwise', () => {
	const tab: Tree = { id: 'tab', root: { id: 'tab', type: 'stack', children: [term('a')] } };
	assert.equal(splitPane(tab, 'a', 'row', term('b'), 'r1'), true);
	assert.equal(find(tab.root, 'r1').children.length, 2);
	assert.equal(splitPane(tab, 'b', 'row', term('c'), 'unused'), true);
	assert.equal(find(tab.root, 'r1').children.length, 3, 'the same row takes the third pane too');
	assert.equal(splitPane(tab, 'c', 'column', term('d'), 'c1'), true);
	assert.deepEqual(
		find(tab.root, 'c1').children.map((child: Tree) => child.id),
		['c', 'd'],
	);
	assert.deepEqual(terminalsOf(tab.root), ['a', 'b', 'c', 'd'], 'tree order');
	assert.equal(splitPane(tab, 'missing', 'row', term('x'), 'x1'), false);
});

test('a split takes half of the pane it came from', () => {
	const tab: Tree = { id: 't', root: container('row', [{ ...term('a'), size: { weight: 0.4 } }, { ...term('b'), size: { weight: 0.6 } }]) };
	splitPane(tab, 'b', 'row', term('c'), 'unused');
	assert.deepEqual(
		tab.root.children.map((child: Tree) => child.id),
		['a', 'b', 'c'],
	);
	assert.deepEqual([weight(tab.root, 'a'), weight(tab.root, 'b'), weight(tab.root, 'c')], [0.4, 0.3, 0.3]);
	// Wrapped: the container takes the pane's place and size, the two panes start even.
	splitPane(tab, 'a', 'column', term('d'), 'c1');
	const wrapper = tab.root.children[0];
	assert.deepEqual([wrapper.id, wrapper.type, wrapper.size], ['c1', 'column', { weight: 0.4 }]);
	assert.deepEqual([wrapper.children[0].size, wrapper.children[1].size], [undefined, undefined]);
	assert.deepEqual(terminalsOf(tab.root), ['a', 'd', 'b', 'c']);
});

test('a pane sized in pixels keeps its size when it is split', () => {
	const tab: Tree = { id: 't', root: container('row', [{ ...term('a'), size: { px: 200 } }, term('b')]) };
	splitPane(tab, 'a', 'row', term('c'), 'unused');
	assert.deepEqual(find(tab.root, 'a').size, { px: 200 });
	assert.deepEqual(find(tab.root, 'c').size, { weight: 0.5 });
});

test('closing a split gives its share back to the pane it came from', () => {
	const a = { ...term('a'), size: { weight: 0.7 } };
	const b = { ...term('b'), size: { weight: 0.3 } };
	const root = container('row', [a, b]);
	// b split the same way: c takes half of b's share; closing c gives it back.
	splitPane({ root }, 'b', 'row', term('c'), 'unused');
	removeNode(root, 'c');
	assert.deepEqual([weight(root, 'a'), weight(root, 'b')], [0.7, 0.3]);
	// Closing the first one hands its share to the next.
	splitPane({ root }, 'a', 'row', term('d'), 'unused');
	removeNode(root, 'a');
	assert.deepEqual([weight(root, 'd'), weight(root, 'b')], [0.7, 0.3]);
});

test('removing collapses a container left with one child, keeps stacks, and keeps the root', () => {
	const tab: Tree = { id: 't1', type: 'row', children: [term('a'), term('b')] };
	const stack: Tree = { id: 'tabs', type: 'stack', children: [tab, term('solo')], active: 'solo' };
	removeNode(stack, 'b');
	// A stack's child keeps its identity even when one pane is left.
	assert.deepEqual([stack.children[0].id, stack.children[0].children.length], ['t1', 1]);
	removeNode(stack, 'solo');
	assert.equal(stack.active, 't1');
	// Inside it, a split left with one pane gives way to it.
	splitPane({ root: tab }, 'a', 'column', term('c'), 'c1');
	removeNode(tab, 'c');
	assert.equal(tab.children[0].id, 'a');
	removeNode(stack, 't1');
	assert.equal(stack.children.length, 0);
	assert.equal('active' in stack, false);
	// The root container itself never gives way: a tab keeps the id of its arrangement.
	const root = container('row', [term('x'), term('y')]);
	root.id = 'ctx';
	removeNode(root, 'y');
	assert.deepEqual([root.id, root.children.length], ['ctx', 1]);
});

test('a pane that takes the last place of a stack makes its neighbour active', () => {
	const stack = { id: 's', type: 'stack', children: [term('a'), term('b'), term('c')], active: 'b' };
	removeNode(stack, 'b');
	assert.equal(stack.active, 'c', 'the one that slides into its place');
	removeNode(stack, 'c');
	assert.equal(stack.active, 'a', 'or the last one');
});

test('closing the last pane closes its tab, and its space when it was the last tab', () => {
	const doc: Tree = {
		spaces: [
			{ id: 'p1', name: 'api', folder: '/src/api', tabs: [newTab('c1', 'fix login', 'x1', 't1'), newTab('c2', 'docs', 'x2', 't2')] },
			{ id: 'p2', name: 'web', folder: '/src/web', tabs: [newTab('c3', 'deploy', 'x3', 't3')] },
		],
	};
	assert.deepEqual(removePane(doc, 'nope'), { address: null, tab: false, space: false });
	assert.deepEqual(removePane(doc, 'x3'), { address: 't3', tab: true, space: true });
	assert.deepEqual(
		doc.spaces.map((space: Tree) => space.id),
		['p1'],
	);
	assert.deepEqual(removePane(doc, 'x2'), { address: 't2', tab: true, space: false });
	assert.deepEqual(
		doc.spaces[0].tabs.map((tab: Tree) => tab.id),
		['c1'],
	);
	assert.deepEqual(removePane(doc, 'x1'), { address: 't1', tab: true, space: true });
	assert.deepEqual(doc.spaces, []);
});

test('a pane that is not the last one leaves its tab alone', () => {
	const doc: Tree = { spaces: [{ id: 'p', name: '', folder: '', tabs: [newTab('c', '', 'x1', 't1')] }] };
	splitPane(doc.spaces[0].tabs[0], 'x1', 'row', paneBlock('x2', 't2'), 's1');
	assert.equal(paneCount(doc.spaces[0].tabs[0].root), 2);
	assert.deepEqual(removePane(doc, 'x1'), { address: 't1', tab: false, space: false });
	assert.deepEqual(terminalsOf(doc.spaces[0].tabs[0].root), ['t2']);
	assert.equal(doc.spaces[0].tabs[0].root.id, 'c', 'the arrangement keeps the tab’s id');
});

test('a tab and a space close with their terminals listed, and only the last tab takes its space', () => {
	const doc: Tree = { spaces: [{ id: 'p1', tabs: [newTab('c1', '', 'x1', 't1')] }, { id: 'p2', tabs: [newTab('c2', '', 'x2', 't2'), newTab('c3', '', 'x3', 't3')] }] };
	assert.deepEqual(removeTab(doc, 'c3'), { addresses: ['t3'], space: false });
	assert.deepEqual(removeTab(doc, 'missing'), { addresses: [], space: false });
	assert.deepEqual(removeTab(doc, 'c2'), { addresses: ['t2'], space: true });
	assert.deepEqual(
		doc.spaces.map((space: Tree) => space.id),
		['p1'],
	);
	assert.deepEqual(removeSpace(doc, doc.spaces[0]), ['t1']);
	assert.deepEqual(doc.spaces, []);
});

test('a new space is one tab with one pane, in an arrangement that carries the tab’s id', () => {
	const doc: Tree = {};
	addSpace(doc, newSpace('sp1', 'api', '/src/api', newTab('tb1', '', 'p1', 't9')));
	assert.deepEqual(doc, {
		spaces: [{ id: 'sp1', name: 'api', folder: '/src/api', tabs: [{ id: 'tb1', name: '', root: { id: 'tb1', type: 'row', children: [{ id: 'p1', type: 'block', content: { terminal: 't9' } }] } }] }],
	});
	addTab(doc.spaces[0], newTab('tb2', '', 'p2', 't10'));
	assert.deepEqual(terminalsOf(doc.spaces[0].tabs[1].root), ['t10']);
	const second = doc.spaces[0].tabs[1];
	assert.deepEqual(findPaneOfTerminal(doc, 't10'), { space: doc.spaces[0], tab: second, node: second.root.children[0] });
	assert.equal(findPaneOfTerminal(doc, 't99'), null);
});

test('what a newer herdr-app wrote in a space, a tab or a node is written back as it was', () => {
	const doc: Tree = {
		color: 'teal',
		spaces: [{ id: 'p', name: '', folder: '', color: 'teal', floating: [{ pane: 1 }], tabs: [{ id: 'c', name: '', floating: [{ pane: 2 }], root: { id: 'c', type: 'row', gap: 3, children: [{ ...paneBlock('x1', 't1'), title: 'shell' }] } }] }],
	};
	splitPane(doc.spaces[0].tabs[0], 'x1', 'column', paneBlock('x2', 't2'), 's1');
	assert.equal(doc.color, 'teal');
	assert.equal(doc.spaces[0].color, 'teal');
	assert.equal(doc.spaces[0].floating[0].pane, 1);
	assert.equal(doc.spaces[0].tabs[0].floating[0].pane, 2);
	assert.equal(doc.spaces[0].tabs[0].root.gap, 3);
	assert.equal(find(doc.spaces[0].tabs[0].root, 'x1').title, 'shell');
});

test('a split can go in front of the pane it splits, along the same way or by wrapping it', () => {
	const tab: Tree = { id: 'tab', root: { id: 'tab', type: 'row', children: [term('a'), term('b')] } };
	assert.equal(splitPane(tab, 'a', 'row', term('x'), 'r1', true), true);
	assert.deepEqual(
		tab.root.children.map((child: Tree) => child.id),
		['x', 'a', 'b'],
	);
	assert.deepEqual(terminalsOf(tab.root), ['x', 'a', 'b']);
	const alone: Tree = { id: 't', root: { id: 't', type: 'row', children: [term('c')] } };
	assert.equal(splitPane(alone, 'c', 'column', term('y'), 'c1', true), true);
	assert.deepEqual(find(alone.root, 'c1').children.map((child: Tree) => child.id), ['y', 'c']);
});

test('the last pane of a tab in tree order is where a moved-in terminal sits beside', () => {
	const tab: Tree = { id: 'tab', root: { id: 'tab', type: 'column', children: [term('a'), { id: 'row', type: 'row', children: [term('b'), term('c')] }] } };
	assert.equal(lastPaneOf(tab.root)?.id, 'c');
	assert.equal(lastPaneOf({ id: 'empty', type: 'row', children: [] }), null);
});

test('two panes exchange their terminals, staying where they are', () => {
	const doc: Tree = { spaces: [{ id: 'sp', name: '', tabs: [{ id: 'tb', name: '', root: { id: 'tb', type: 'row', children: [term('a'), term('b')] } }] }] };
	assert.equal(swapPanes(doc, 'a', 'b'), true);
	assert.deepEqual(terminalsOf(doc.spaces[0].tabs[0].root), ['b', 'a']);
	assert.equal(swapPanes(doc, 'a', 'a'), false, 'a pane is not swapped with itself');
	assert.equal(swapPanes(doc, 'a', 'missing'), false);
});

test('a tab moves within its space, a space within its machine', () => {
	const space: Tree = { id: 'sp', name: '', tabs: [{ id: 't1', name: 'one' }, { id: 't2', name: 'two' }, { id: 't3', name: 'three' }] };
	const doc: Tree = { spaces: [space, { id: 'other', name: 'other', tabs: [] }] };
	moveTab(space, 't3', 't1');
	assert.deepEqual(space.tabs.map((tab: Tree) => tab.id), ['t3', 't1', 't2']);
	moveTab(space, 't3', null);
	assert.deepEqual(space.tabs.map((tab: Tree) => tab.id), ['t1', 't2', 't3']);
	moveTab(space, 'missing', null);
	assert.deepEqual(space.tabs.map((tab: Tree) => tab.id), ['t1', 't2', 't3'], 'nothing moves');
	moveSpace(doc, 'other', 'sp');
	assert.deepEqual(doc.spaces.map((each: Tree) => each.id), ['other', 'sp']);
	moveSpace(doc, 'sp', null);
	assert.deepEqual(doc.spaces.map((each: Tree) => each.id), ['other', 'sp'], 'the end is where it already was');
});
