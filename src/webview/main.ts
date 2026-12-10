import type { FromWebviewMessage, MachineView, PaneView, Place, RowView, SpaceView, TabView, ThemeFacts, ToWebviewMessage, ViewState } from '../view/protocol';
import { GLYPHS, type Glyph } from './codicons';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

const root = document.getElementById('root');
if (!root) {
	throw new Error('the view has no root element');
}
const summary = el('div', 'summary');
const list = el('div', 'machines');
const notice = el('div', 'notice');
const menu = el('div', 'menu');
menu.hidden = true;
root.append(summary, list, notice, menu);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) {
		node.className = className;
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

function post(message: FromWebviewMessage): void {
	vscode.postMessage(message);
}

function pct(share: number): string {
	return `${(share * 100).toFixed(4)}%`;
}

/** One element per key, in order, redrawn only when its content changed: a row under the pointer stays. */
interface Item {
	key: string;
	className: string;
	signature: string;
	build: (node: HTMLElement) => Node[];
}

const kept = new WeakMap<HTMLElement, Map<string, HTMLElement>>();

function syncChildren(parent: HTMLElement, items: readonly Item[]): void {
	let byKey = kept.get(parent);
	if (!byKey) {
		byKey = new Map();
		kept.set(parent, byKey);
	}
	for (const [key, node] of byKey) {
		if (!items.some((item) => item.key === key)) {
			node.remove();
			byKey.delete(key);
		}
	}
	for (const item of items) {
		let node = byKey.get(item.key);
		if (!node) {
			node = el('section', item.className);
			byKey.set(item.key, node);
		}
		if (node.dataset.signature !== item.signature) {
			node.dataset.signature = item.signature;
			node.replaceChildren(...item.build(node));
		}
		parent.append(node);
	}
}

function render(state: ViewState): void {
	const line = (text: string, className?: string) => el('div', className, text);
	const nodes: HTMLElement[] = [];
	nodes.push(line(state.scope ? `Project: ${state.scope}` : 'All terminals', 'scope'));
	const { connection } = state;
	if (connection.state === 'ready') {
		nodes.push(line(connection.detail, 'link'));
	} else if (connection.state === 'error') {
		nodes.push(line(connection.detail, 'error'));
	} else {
		nodes.push(line('Connecting to hc…', 'link'));
	}
	const signature = nodes.map((node) => `${node.className}\u0000${node.textContent}`).join('\u0001');
	if (summary.dataset.signature !== signature) {
		summary.dataset.signature = signature;
		summary.replaceChildren(...nodes);
	}

	syncChildren(
		list,
		state.machines.map((machine) => ({ key: machine.machine ?? '', className: 'machine', signature: JSON.stringify(machine), build: (node) => machineNodes(node, machine, state.scope) })),
	);
	notice.remove();
	if (state.machines.length === 0) {
		// Nothing can be listed before hc answers; with no folder open every terminal is.
		const text = connection.state === 'error' ? '' : connection.state === 'connecting' ? 'Waiting for hc…' : state.scope ? `No live hc terminals under ${state.scope}.` : 'No live hc terminals.';
		if (notice.textContent !== text) {
			notice.textContent = text;
		}
		list.append(notice);
	}
	if (menuOn) {
		afterRedraw();
	}
}

function machineNodes(node: HTMLElement, machine: MachineView, scope: string): Node[] {
	node.dataset.machine = machine.machine ?? '';
	const head = el('div', 'machine-head');
	head.append(level(machine.machine === null ? 'vm' : 'remote-explorer'), el('span', 'title', machine.title));
	if (machine.connected) {
		head.append(action('New Space', 'new-folder', { type: 'newSpace', machine: machine.machine }));
	}
	const spaces = el('div', 'spaces');
	syncChildren(
		spaces,
		machine.spaces.map((space) => ({ key: space.key, className: 'space', signature: JSON.stringify(space), build: (spaceNode) => spaceNodes(spaceNode, machine, space) })),
	);
	const nodes: Node[] = [head, spaces];
	if (machine.rows.length > 0) {
		const rows = el('div', 'rows');
		for (const row of machine.rows) {
			rows.append(rowNode(row));
		}
		nodes.push(rows);
	} else if (machine.spaces.length === 0) {
		nodes.push(el('div', 'empty', machine.machine === null ? (scope ? `No live hc terminals under ${scope}.` : 'No live hc terminals.') : 'No terminals.'));
	}
	return nodes;
}

function spaceNodes(node: HTMLElement, machine: MachineView, space: SpaceView): Node[] {
	node.dataset.space = space.spaceId ?? '';
	const head = el('div', 'space-head');
	head.append(level('folder-opened'), el('span', `dot ${space.dot}`), el('span', 'title', space.title));
	if (space.spaceId !== null) {
		const place: Place = { machine: machine.machine, spaceId: space.spaceId };
		head.append(action('New Tab', 'empty-window', { type: 'newTab', place }), action('Rename Space', 'edit', { type: 'renameSpace', place }), action('Delete Space', 'trash', { type: 'deleteSpace', place }));
	}
	const tabs = el('div', 'tabs');
	syncChildren(
		tabs,
		space.tabs.map((tab) => ({ key: tab.key, className: 'tab', signature: JSON.stringify(tab), build: (tabNode) => tabNodes(tabNode, machine, space, tab) })),
	);
	return [head, tabs];
}

function tabNodes(node: HTMLElement, machine: MachineView, space: SpaceView, tab: TabView): Node[] {
	node.dataset.machine = machine.machine ?? '';
	node.dataset.space = space.spaceId ?? '';
	node.dataset.tab = tab.tabId ?? '';
	const head = el('div', 'tab-head');
	head.append(level('layout'), el('span', `dot ${tab.dot}`), el('span', 'title', tab.title));
	if (space.spaceId !== null && tab.tabId !== null) {
		const place: Place = { machine: machine.machine, spaceId: space.spaceId, tabId: tab.tabId };
		head.append(action('Rename Tab', 'edit', { type: 'renameTab', place }), action('Delete Tab', 'trash', { type: 'deleteTab', place }));
	}
	const thumb = el('div', 'thumb');
	for (const pane of tab.panes) {
		thumb.append(paneNode(pane));
	}
	const nodes: Node[] = [head, thumb];
	if (tab.rows.length > 0) {
		const rows = el('div', 'rows');
		for (const row of tab.rows) {
			rows.append(rowNode(row));
		}
		nodes.push(rows);
	}
	return nodes;
}

/** A button at the right of a row; what it asks for is kept on it. */
function action(label: string, icon: Glyph, message: FromWebviewMessage): HTMLButtonElement {
	const node = el('button', 'act');
	node.type = 'button';
	node.title = label;
	node.setAttribute('aria-label', label);
	node.append(iconOf(icon));
	node.dataset.msg = JSON.stringify(message);
	return node;
}

const SVG = 'http://www.w3.org/2000/svg';

/** A Codicon glyph, drawn in the color of its surroundings. */
function iconOf(glyph: Glyph): SVGSVGElement {
	const node = document.createElementNS(SVG, 'svg');
	node.setAttribute('viewBox', '0 0 16 16');
	node.setAttribute('aria-hidden', 'true');
	const path = document.createElementNS(SVG, 'path');
	path.setAttribute('d', GLYPHS[glyph]);
	path.setAttribute('fill', 'currentColor');
	node.append(path);
	return node;
}

/** What level of the layout a row is: this machine or another, a space, or a tab. */
function level(glyph: Glyph): SVGSVGElement {
	const node = iconOf(glyph);
	node.classList.add('level');
	return node;
}

function paneNode(pane: PaneView): HTMLElement {
	const button = pane.address === null ? null : el('button', 'pane');
	const node: HTMLElement = button ?? el('div', 'pane');
	node.style.left = pct(pane.x);
	node.style.top = pct(pane.y);
	node.style.width = pct(pane.w);
	node.style.height = pct(pane.h);
	node.title = pane.tooltip;
	if (button) {
		button.type = 'button';
		button.dataset.address = pane.address as string;
	}
	if (pane.paneId !== null) {
		node.dataset.pane = pane.paneId;
	}
	node.classList.toggle('open', pane.open);
	const head = el('span', 'head');
	head.append(el('span', `dot ${pane.dot}`), el('span', 'label', pane.label));
	node.append(head);
	if (pane.sub) {
		node.append(el('span', 'sub', pane.sub));
	}
	return node;
}

function rowNode(row: RowView): HTMLButtonElement {
	const node = el('button', 'row');
	node.type = 'button';
	node.title = row.tooltip;
	node.dataset.address = row.address;
	node.classList.toggle('open', row.open);
	node.append(el('span', `dot ${row.dot}`), el('span', 'title', row.row));
	return node;
}

list.addEventListener('click', (event) => {
	const target = event.target instanceof Element ? event.target : null;
	const button = target?.closest<HTMLElement>('[data-msg]');
	if (button?.dataset.msg) {
		post(JSON.parse(button.dataset.msg) as FromWebviewMessage);
		return;
	}
	const hit = target?.closest<HTMLElement>('[data-address]');
	if (hit?.dataset.address) {
		post({ type: 'open', address: hit.dataset.address });
	}
});

/** A menu of what to do to one terminal, where it was right-clicked. */
interface Entry {
	label: string;
	icon: Glyph;
	message: FromWebviewMessage;
}

/** The terminal an open menu is about, and where on it the menu was opened. */
let menuOn: { address: string; dx: number; dy: number } | null = null;
/** Set right after a redraw, until the browser has finished with it: a scroll meanwhile is its own, not the user's. */
let settling = false;

list.addEventListener('contextmenu', (event) => {
	const hit = event.target instanceof Element ? event.target : null;
	const pane = hit?.closest<HTMLElement>('.pane');
	const row = pane ? null : hit?.closest<HTMLElement>('.row');
	const target = pane ?? row;
	if (!target?.dataset.address) {
		return;
	}
	event.preventDefault();
	const address = target.dataset.address;
	const remove: Entry = { label: 'Delete Terminal', icon: 'trash', message: { type: 'deleteTerminal', address } };
	const tabNode = pane?.closest<HTMLElement>('.tab') ?? null;
	const paneId = pane?.dataset.pane ?? '';
	const tabId = tabNode?.dataset.tab;
	const spaceId = tabNode?.dataset.space;
	// A pane can be split only when the layout says which tab of which space holds it.
	const place: Place | null = paneId && tabId && spaceId ? { machine: tabNode?.dataset.machine || null, spaceId, tabId } : null;
	openMenu(
		event,
		place
			? [
					{ label: 'Split Right', icon: 'split-horizontal', message: { type: 'split', place, paneId, direction: 'right' } },
					{ label: 'Split Down', icon: 'split-vertical', message: { type: 'split', place, paneId, direction: 'down' } },
					remove,
				]
			: [remove],
		target,
		address,
	);
});

function openMenu(event: MouseEvent, entries: readonly Entry[], origin: HTMLElement, address: string): void {
	const rect = origin.getBoundingClientRect();
	menuOn = { address, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
	menu.replaceChildren(
		...entries.map((entry) => {
			const node = el('button', 'menu-item');
			node.type = 'button';
			node.setAttribute('role', 'menuitem');
			node.append(iconOf(entry.icon), el('span', undefined, entry.label));
			node.addEventListener('click', () => {
				hideMenu();
				post(entry.message);
			});
			return node;
		}),
	);
	menu.hidden = false;
	placeMenu();
	(menu.querySelector('.menu-item') as HTMLElement | null)?.focus();
}

/** Looked up by address, not kept as an element: a redraw makes new ones. */
function terminalNode(address: string): HTMLElement | null {
	return list.querySelector<HTMLElement>(`[data-address="${CSS.escape(address)}"]`);
}

/** Puts the open menu where it was opened on its terminal; ends it when that is gone or out of view. */
function placeMenu(): void {
	const on = menuOn;
	if (!on) {
		return;
	}
	const rect = terminalNode(on.address)?.getBoundingClientRect();
	if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
		hideMenu();
		return;
	}
	menu.style.left = `${Math.max(0, Math.min(rect.left + on.dx, window.innerWidth - menu.offsetWidth - 4))}px`;
	menu.style.top = `${Math.max(0, Math.min(rect.top + on.dy, window.innerHeight - menu.offsetHeight - 4))}px`;
}

/** The browser can still scroll the list after a redraw (one scrolled to its end is pulled back when it got shorter). */
function afterRedraw(): void {
	settling = true;
	requestAnimationFrame(() => {
		// Placing it before that scroll would show it moved for a frame.
		if (window.scrollY === 0) {
			placeMenu();
		}
		requestAnimationFrame(() => {
			settling = false;
			placeMenu();
		});
	});
}

function hideMenu(): void {
	menu.hidden = true;
	menuOn = null;
}

/** Escape: the menu ends, and the terminal it was about has the focus again. */
function closeMenu(): void {
	if (!menuOn) {
		return;
	}
	const { address } = menuOn;
	hideMenu();
	terminalNode(address)?.focus();
}

document.addEventListener('pointerdown', (event) => {
	if (menuOn && event.target instanceof Node && !menu.contains(event.target)) {
		hideMenu();
	}
});
document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && menuOn) {
		event.preventDefault();
		closeMenu();
	}
});
window.addEventListener('resize', closeMenu);
document.addEventListener('scroll', () => {
	if (menuOn && !settling) {
		hideMenu();
	}
}, true);

window.addEventListener('message', (event: MessageEvent<ToWebviewMessage>) => {
	const message = event.data;
	if (message.type === 'state') {
		render(message.state);
	} else if (message.type === 'theme') {
		post({ type: 'theme', facts: readTheme() });
	}
});

/** The terminal's colors as the workbench styles them, for the core's answers to color queries. */
function readTheme(): ThemeFacts {
	return { fg: cssColor('--vscode-terminal-foreground'), bg: cssColor('--vscode-terminal-background'), cursor: cssColor('--vscode-terminalCursor-foreground') };
}

function cssColor(variable: string): string | null {
	const value = getComputedStyle(document.body).getPropertyValue(variable).trim();
	const hex = value.match(/^#([0-9a-f]+)$/i);
	if (hex && (hex[1].length === 3 || hex[1].length === 6 || hex[1].length === 8)) {
		const full = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1].slice(0, 6);
		return `#${full.toLowerCase()}`;
	}
	const rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
	if (rgb) {
		return `#${[rgb[1], rgb[2], rgb[3]].map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`;
	}
	return null;
}

/** Sent whenever this script starts: the list must be drawn again, also after VS Code remounts a hidden view. */
function ready(): void {
	post({ type: 'ready' });
	post({ type: 'theme', facts: readTheme() });
}

ready();
