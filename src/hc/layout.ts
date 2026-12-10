import { isRecord, type JsonRecord } from './types';

/** Share of the tab's thumbnail, each 0..1. */
export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** What a pane block shows. `terminal` is the address as the document has it (local to its machine). */
export interface PaneContent {
	terminal: string | null;
	/** `terminal`, `mod`, `tab`, `agent`, or whatever else a newer herdr-app writes. */
	kind: string;
}

export interface PlacedPane {
	rect: Rect;
	id: string | null;
	content: PaneContent;
}

export interface TabLayout {
	/** Panes at their relative positions. */
	panes: PlacedPane[];
	/** Terminals the tab holds that are not on screen: stacked under another pane, or hidden. */
	aside: PaneContent[];
}

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

/**
 * Where each pane of a tab sits. `row` puts children side by side, `column` stacks
 * them, a node's `size.weight` is its share of its parent along that axis, and a
 * `stack` shows one child. Anything else that has children is stacked, so a node
 * type this extension does not know still lays out.
 */
export function layoutTab(root: unknown): TabLayout {
	const out: TabLayout = { panes: [], aside: [] };
	place(root, FULL, out);
	return out;
}

function place(node: unknown, rect: Rect, out: TabLayout): void {
	if (!isRecord(node)) {
		return;
	}
	if (node.hidden === true) {
		collect(node, out.aside);
		return;
	}
	const type = typeof node.type === 'string' ? node.type : '';
	if (Array.isArray(node.children)) {
		const shown: unknown[] = [];
		for (const child of node.children) {
			if (isRecord(child) && child.hidden === true) {
				collect(child, out.aside);
			} else {
				shown.push(child);
			}
		}
		if (type === 'stack') {
			const active = shown.find((child) => isRecord(child) && child.id === node.active) ?? shown[0];
			for (const child of shown) {
				if (child !== active) {
					collect(child, out.aside);
				}
			}
			if (active !== undefined) {
				place(active, rect, out);
			}
			return;
		}
		split(shown, type === 'row' ? 'x' : 'y', rect, out);
		return;
	}
	if (node.content !== undefined) {
		out.panes.push({ rect, id: idOf(node), content: contentOf(node) });
	}
}

function split(children: unknown[], axis: 'x' | 'y', rect: Rect, out: TabLayout): void {
	const weights = children.map(weightOf);
	const total = weights.reduce((sum, w) => sum + w, 0);
	let offset = 0;
	children.forEach((child, i) => {
		const share = total > 0 ? weights[i] / total : 1 / children.length;
		const part = axis === 'x' ? { x: rect.x + rect.w * offset, y: rect.y, w: rect.w * share, h: rect.h } : { x: rect.x, y: rect.y + rect.h * offset, w: rect.w, h: rect.h * share };
		offset += share;
		place(child, part, out);
	});
}

function weightOf(node: unknown): number {
	if (isRecord(node) && isRecord(node.size) && typeof node.size.weight === 'number' && node.size.weight > 0) {
		return node.size.weight;
	}
	return 1;
}

function collect(node: unknown, into: PaneContent[]): void {
	if (!isRecord(node)) {
		return;
	}
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			collect(child, into);
		}
		return;
	}
	if (node.content !== undefined) {
		into.push(contentOf(node));
	}
}

function contentOf(node: JsonRecord): PaneContent {
	const content: unknown = node.content;
	if (isRecord(content) && typeof content.terminal === 'string') {
		return { terminal: content.terminal, kind: 'terminal' };
	}
	const kind = isRecord(content) ? Object.keys(content).find((k) => k !== 'props') : undefined;
	return { terminal: null, kind: kind ?? 'unknown' };
}

function idOf(node: JsonRecord): string | null {
	return typeof node.id === 'string' ? node.id : null;
}
