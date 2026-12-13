import { randomBytes } from 'node:crypto';
import { isRecord, type JsonRecord } from './types';

/**
 * Changes to a machine's `herdr-app` document, made the way herdr-app makes
 * them, so both clients read the same arrangement. herdr-app's rules: a new
 * pane takes half of the pane it splits from, a closed pane gives its share
 * back to the neighbour it came from, and a tab whose last pane closes goes
 * too, with its space when it was the last tab.
 */

/** An id as herdr-app makes them: a prefix and 32 hex digits. */
export function freshId(prefix: string): string {
	return prefix + randomBytes(16).toString('hex');
}

/** The spaces of a document; none until it has the shape herdr-app writes. */
export function spacesOf(doc: unknown): JsonRecord[] {
	const spaces = isRecord(doc) ? doc.spaces : undefined;
	return Array.isArray(spaces) ? spaces.filter(isRecord) : [];
}

export function tabsOf(space: JsonRecord): JsonRecord[] {
	return Array.isArray(space.tabs) ? space.tabs.filter(isRecord) : [];
}

/** A row, column or stack's children; null for a block. */
export function childrenOf(node: JsonRecord): JsonRecord[] | null {
	const children = node.children;
	if (!Array.isArray(children)) {
		return null;
	}
	return children.every(isRecord) ? children : children.filter(isRecord);
}

export function findSpace(doc: JsonRecord, id: string): JsonRecord | null {
	return spacesOf(doc).find((space) => space.id === id) ?? null;
}

export function findTab(doc: JsonRecord, id: string): { space: JsonRecord; tab: JsonRecord } | null {
	for (const space of spacesOf(doc)) {
		const tab = tabsOf(space).find((candidate) => candidate.id === id);
		if (tab) {
			return { space, tab };
		}
	}
	return null;
}

export function findNode(root: unknown, id: unknown): JsonRecord | null {
	if (!isRecord(root) || typeof id !== 'string') {
		return null;
	}
	if (root.id === id) {
		return root;
	}
	for (const child of childrenOf(root) ?? []) {
		const found = findNode(child, id);
		if (found) {
			return found;
		}
	}
	return null;
}

/** The pane with this id, and the space and tab that hold it. */
export function findPane(doc: JsonRecord, paneId: string): { space: JsonRecord; tab: JsonRecord; node: JsonRecord } | null {
	if (!isRecord(doc) || paneId === '') {
		return null;
	}
	for (const space of spacesOf(doc)) {
		for (const tab of tabsOf(space)) {
			const node = findNode(tab.root, paneId);
			if (node && isPane(node)) {
				return { space, tab, node };
			}
		}
	}
	return null;
}

/** The pane that shows this terminal, and the space and tab that hold it. */
export function findPaneOfTerminal(doc: JsonRecord, terminal: string): { space: JsonRecord; tab: JsonRecord; node: JsonRecord } | null {
	if (!isRecord(doc) || terminal === '') {
		return null;
	}
	for (const space of spacesOf(doc)) {
		for (const tab of tabsOf(space)) {
			const node = findTerminalNode(tab.root, terminal);
			if (node) {
				return { space, tab, node };
			}
		}
	}
	return null;
}

function findTerminalNode(node: unknown, terminal: string): JsonRecord | null {
	if (!isRecord(node)) {
		return null;
	}
	if (terminalOf(node) === terminal && !Array.isArray(node.children)) {
		return node;
	}
	for (const child of childrenOf(node) ?? []) {
		const found = findTerminalNode(child, terminal);
		if (found) {
			return found;
		}
	}
	return null;
}

/** The address a pane block shows, as the document has it (local to its machine). */
export function terminalOf(node: JsonRecord | null): string | null {
	const content = node?.content;
	return isRecord(content) && typeof content.terminal === 'string' ? content.terminal : null;
}

/** Terminal addresses in a subtree, in tree order, stacked and hidden ones included. */
export function terminalsOf(node: unknown): string[] {
	const out: string[] = [];
	collectTerminals(node, out);
	return out;
}

function collectTerminals(node: unknown, out: string[]): void {
	if (!isRecord(node)) {
		return;
	}
	const children = childrenOf(node);
	if (children) {
		for (const child of children) {
			collectTerminals(child, out);
		}
		return;
	}
	const address = terminalOf(node);
	if (address !== null) {
		out.push(address);
	}
}

/** A block a tab shows as a pane: a terminal, or a mod beside them. */
export function isPane(node: JsonRecord): boolean {
	if (Array.isArray(node.children) || !isRecord(node.content)) {
		return false;
	}
	return typeof node.content.terminal === 'string' || typeof node.content.mod === 'string';
}

export function paneCount(root: unknown): number {
	if (!isRecord(root)) {
		return 0;
	}
	const children = childrenOf(root);
	if (!children) {
		return isPane(root) ? 1 : 0;
	}
	return children.reduce((sum, child) => sum + paneCount(child), 0);
}

export function newSpace(id: string, name: string, folder: string, tab: JsonRecord): JsonRecord {
	return { id, name, folder, tabs: [tab] };
}

/** A tab starts as one pane, inside an arrangement that carries the tab's own id. */
export function newTab(id: string, name: string, paneId: string, address: string): JsonRecord {
	return { id, name, root: { id, type: 'row', children: [paneBlock(paneId, address)] } };
}

export function paneBlock(paneId: string, address: string): JsonRecord {
	return { id: paneId, type: 'block', content: { terminal: address } };
}

/** Appends a space; the document is created if it has none yet. */
export function addSpace(doc: JsonRecord, space: JsonRecord): void {
	const spaces = spacesOf(doc);
	spaces.push(space);
	doc.spaces = spaces;
}

export function addTab(space: JsonRecord, tab: JsonRecord): void {
	const tabs = tabsOf(space);
	tabs.push(tab);
	space.tabs = tabs;
}

/**
 * Puts `block` beside the pane `targetId`, along `axis`, after it. The target's
 * parent is reused when it already runs along that axis; otherwise the target is
 * wrapped in a new container `containerId`, which takes the target's size.
 */
export function splitPane(tab: JsonRecord, targetId: string, axis: 'row' | 'column', block: JsonRecord, containerId: string, before = false): boolean {
	const root = tab.root;
	if (!isRecord(root)) {
		return false;
	}
	const parent = parentOf(root, targetId);
	const siblings = parent && parent.type === axis ? childrenOf(parent) : null;
	if (parent && siblings) {
		const at = siblings.findIndex((child) => child.id === targetId);
		if (at < 0) {
			return false;
		}
		const share = weightOf(siblings[at]);
		if (!isPx(siblings[at])) {
			siblings[at].size = { weight: share / 2 };
		}
		block.size = { weight: share / 2 };
siblings.splice(at + (before ? 0 : 1), 0, block);
		return true;
	}
	const slot = slotOf(root, targetId);
	if (!slot) {
		return false;
	}
	const target = slot.parent === null ? root : (childrenOf(slot.parent) as JsonRecord[])[slot.at];
const wrapper: JsonRecord = { id: containerId, type: axis, children: before ? [block, target] : [target, block] };
	if (target.size !== undefined) {
		wrapper.size = target.size;
		delete target.size;
	}
	if (slot.parent === null) {
		tab.root = wrapper;
	} else {
		(childrenOf(slot.parent) as JsonRecord[])[slot.at] = wrapper;
	}
	return true;
}

/**
 * Removes the pane: its share goes to the neighbour it was split from, and a
 * row or column left with one child gives way to it. Reports what closed with it.
 */
export function removePane(doc: JsonRecord, paneId: string): { address: string | null; tab: boolean; space: boolean } {
	const found = findPane(doc, paneId);
	if (!found) {
		return { address: null, tab: false, space: false };
	}
	const address = terminalOf(found.node);
	if (!removeNode(found.tab.root, paneId)) {
		return { address: null, tab: false, space: false };
	}
	if (paneCount(found.tab.root) > 0) {
		return { address, tab: false, space: false };
	}
	const closed = removeTabRecord(doc, found.space, tabsOf(found.space).indexOf(found.tab));
	return { address, tab: true, space: closed.space };
}

/** Removes a tab, and its space when it was the last one. Returns the addresses its panes held. */
export function removeTab(doc: JsonRecord, tabId: string): { addresses: string[]; space: boolean } {
	const found = findTab(doc, tabId);
	if (!found) {
		return { addresses: [], space: false };
	}
	const closed = removeTabRecord(doc, found.space, tabsOf(found.space).indexOf(found.tab));
	return { addresses: closed.addresses, space: closed.space };
}

function removeTabRecord(doc: JsonRecord, space: JsonRecord, index: number): { addresses: string[]; space: boolean } {
	if (index < 0) {
		return { addresses: [], space: false };
	}
	const tabs = tabsOf(space);
	const [removed] = tabs.splice(index, 1);
	space.tabs = tabs;
	if (tabs.length > 0) {
		return { addresses: terminalsOf(removed.root), space: false };
	}
	removeSpace(doc, space);
	return { addresses: terminalsOf(removed.root), space: true };
}

/** Removes a space. Returns the addresses its tabs held. */
export function removeSpace(doc: JsonRecord, space: JsonRecord): string[] {
	const spaces = spacesOf(doc);
	const at = spaces.indexOf(space);
	if (at >= 0) {
		spaces.splice(at, 1);
		doc.spaces = spaces;
	}
	return tabsOf(space).flatMap((tab) => terminalsOf(tab.root));
}

/** The last pane of a tab in tree order: where a terminal moved into the tab lands, beside it. */
export function lastPaneOf(root: unknown): JsonRecord | null {
	const panes = panesOf(root);
	return panes.length > 0 ? panes[panes.length - 1] : null;
}

function panesOf(node: unknown, out: JsonRecord[] = []): JsonRecord[] {
	if (isRecord(node)) {
		const children = childrenOf(node);
		if (children) {
			for (const child of children) {
				panesOf(child, out);
			}
		} else if (isPane(node)) {
			out.push(node);
		}
	}
	return out;
}

/** Exchanges the terminals of two panes, their places and sizes staying; false when either shows no terminal. */
export function swapPanes(doc: JsonRecord, paneId: string, otherPaneId: string): boolean {
	const one = findPane(doc, paneId);
	const other = findPane(doc, otherPaneId);
	if (!one || !other || one.node === other.node) {
		return false;
	}
	const a = terminalOf(one.node);
	const b = terminalOf(other.node);
	if (a === null || b === null) {
		return false;
	}
	(one.node.content as JsonRecord).terminal = b;
	(other.node.content as JsonRecord).terminal = a;
	return true;
}

/** Moves the tab within its space: in front of `beforeTabId`, or to the end when null; nothing when it is not there or already in front of itself. */
export function moveTab(space: JsonRecord, tabId: string, beforeTabId: string | null): void {
	if (beforeTabId === tabId) {
		return;
	}
	const tabs = tabsOf(space);
	const from = tabs.findIndex((tab) => tab.id === tabId);
	if (from < 0) {
		return;
	}
	const [moved] = tabs.splice(from, 1);
	const to = beforeTabId === null ? -1 : tabs.findIndex((tab) => tab.id === beforeTabId);
	tabs.splice(to < 0 ? tabs.length : to, 0, moved);
	space.tabs = tabs;
}

/** Moves the space within its machine: in front of `beforeSpaceId`, or to the end when null; nothing when it is not there or already in front of itself. */
export function moveSpace(doc: JsonRecord, spaceId: string, beforeSpaceId: string | null): void {
	if (beforeSpaceId === spaceId) {
		return;
	}
	const spaces = spacesOf(doc);
	const from = spaces.findIndex((space) => space.id === spaceId);
	if (from < 0) {
		return;
	}
	const [moved] = spaces.splice(from, 1);
	const to = beforeSpaceId === null ? -1 : spaces.findIndex((space) => space.id === beforeSpaceId);
	spaces.splice(to < 0 ? spaces.length : to, 0, moved);
	doc.spaces = spaces;
}

export function removeNode(root: unknown, id: string): boolean {
	if (!isRecord(root)) {
		return false;
	}
	if (!removeInner(root, id)) {
		return false;
	}
	collapse(root);
	return true;
}

function removeInner(node: JsonRecord, id: string): boolean {
	const children = childrenOf(node);
	if (!children) {
		return false;
	}
	const at = children.findIndex((child) => child.id === id);
	if (at < 0) {
		return children.some((child) => removeInner(child, id));
	}
	const [removed] = children.splice(at, 1);
	if (node.type === 'row' || node.type === 'column') {
		// Its share goes back to the neighbour it was split from: the one before it, else the next.
		const gone = weightOrNull(removed);
		const neighbour = children[Math.max(0, at - 1)];
		const kept = neighbour === undefined ? null : weightOrNull(neighbour);
		if (gone !== null && kept !== null) {
			neighbour.size = { weight: kept + gone };
		}
	}
	if (node.type === 'stack' && node.active === id) {
		const next = children[at] ?? children[children.length - 1];
		node.active = next === undefined ? undefined : next.id;
		if (next === undefined) {
			delete node.active;
		}
	}
	return true;
}

function collapse(node: JsonRecord): void {
	const children = childrenOf(node);
	if (!children) {
		return;
	}
	for (const child of children) {
		collapse(child);
	}
	// A stack's children are tabs: they keep their identity even with one pane or none.
	if (node.type === 'stack') {
		return;
	}
	for (let at = children.length - 1; at >= 0; at--) {
		const child = children[at];
		if (isEmptyContainer(child)) {
			children.splice(at, 1);
		}
	}
	for (let at = 0; at < children.length; at++) {
		const child = children[at];
		if (isContainer(child) && (child.children as JsonRecord[]).length === 1) {
			const only = (child.children as JsonRecord[])[0];
			if (child.size === undefined) {
				delete only.size;
			} else {
				only.size = child.size;
			}
			children[at] = only;
		}
	}
}

function isContainer(node: JsonRecord): node is JsonRecord & { children: JsonRecord[] } {
	return (node.type === 'row' || node.type === 'column') && Array.isArray(node.children);
}

function isEmptyContainer(node: JsonRecord): boolean {
	return isContainer(node) && node.children.length === 0;
}

function parentOf(root: JsonRecord, id: string): JsonRecord | null {
	for (const child of childrenOf(root) ?? []) {
		if (child.id === id) {
			return root;
		}
		const found = parentOf(child, id);
		if (found) {
			return found;
		}
	}
	return null;
}

/** Where a node sits: in its parent's children at `at`, or as the arrangement's root. */
function slotOf(root: JsonRecord, id: string): { parent: JsonRecord | null; at: number } | null {
	if (root.id === id) {
		return { parent: null, at: -1 };
	}
	const parent = parentOf(root, id);
	if (!parent) {
		return null;
	}
	return { parent, at: (childrenOf(parent) as JsonRecord[]).findIndex((child) => child.id === id) };
}

function weightOf(node: JsonRecord): number {
	const size = node.size;
	return isRecord(size) && typeof size.weight === 'number' ? size.weight : 1;
}

/** A weight a closed node hands on; a size in pixels, or none at all, hands on 1. */
function weightOrNull(node: JsonRecord): number | null {
	return isPx(node) ? null : weightOf(node);
}

function isPx(node: JsonRecord): boolean {
	return isRecord(node.size) && typeof node.size.px === 'number';
}
