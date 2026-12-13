import type { Base } from '../hc/agents';
import type { FromWebviewMessage, Guide, ItemView, MachineView, PaneView, Place, RowView, SpaceView, TabView, ThemeFacts, ToWebviewMessage, ViewState } from '../view/protocol';
import type { Dot, MachineState } from '../hc/types';
import { GLYPHS, type Glyph } from './codicons';
import { BADGES, BASES, CLEARANCE, DISC, EVEN_ODD, TRIANGLE } from './marks';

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

/** An element of the list: kept while its key is, redone only when what it shows changed, moved only when its place did. */
interface Part {
	key: string;
	tag: string;
	className: string;
	/** Makes it otherwise than a plain element: the level icons are SVG. */
	make?: () => HTMLElement;
	/** Of what the element shows itself; `set` runs again when this changes. */
	signature?: string;
	set?(node: HTMLElement): void;
	/** What it holds, by key and in order. */
	children?(): readonly Part[];
}

const kept = new WeakMap<HTMLElement, Map<string, HTMLElement>>();

function sync(parent: HTMLElement, parts: readonly Part[]): void {
	let byKey = kept.get(parent);
	if (!byKey) {
		byKey = new Map();
		kept.set(parent, byKey);
	}
	for (const [key, node] of byKey) {
		if (!parts.some((part) => part.key === key)) {
			node.remove();
			byKey.delete(key);
		}
	}
	let at = parent.firstElementChild;
	for (const part of parts) {
		let node = byKey.get(part.key);
		if (!node) {
			node = part.make ? part.make() : document.createElement(part.tag);
			node.setAttribute('class', part.className);
			if (node instanceof HTMLButtonElement) {
				node.type = 'button';
			}
			byKey.set(part.key, node);
		}
		if (node === at) {
			at = node.nextElementSibling;
		} else {
			parent.insertBefore(node, at);
		}
		if (part.set && node.dataset.signature !== (part.signature ?? '')) {
			node.dataset.signature = part.signature ?? '';
			part.set(node);
		}
		if (part.children) {
			sync(node, part.children());
		}
	}
}

/** An SVG icon among HTML elements: nothing is asked of it but its class. */
function levelPart(glyph: Glyph): Part {
	return { key: 'level', tag: 'svg', className: 'level', make: () => level(glyph) as unknown as HTMLElement };
}

/** The left of a row that folds, up to its actions: the icon of its level, which gives way to the folding arrow while the pointer is over the row, then the title and what follows it. A click folds or unfolds. */
function togglePart(key: string, glyph: Glyph, title: string, folded: boolean, ...more: readonly Part[]): Part {
	return {
		key: 'toggle',
		tag: 'button',
		className: 'toggle',
		signature: String(folded),
		set: (node) => {
			node.setAttribute('aria-expanded', String(!folded));
			node.dataset.fold = key;
		},
		children: () => [{ key: 'mark', tag: 'span', className: 'mark', children: () => [levelPart(glyph), chevronPart()] }, textPart('title', 'title', title), ...more],
	};
}

/** The arrow that says which way a row folds, over the icon of its level. */
function chevronPart(): Part {
	return { key: 'chevron', tag: 'svg', className: 'chevron', make: () => iconOf('chevron-down') as unknown as HTMLElement };
}

/** A word in an element of its own, which stays and only has its text changed. */
function textPart(key: string, className: string, text: string, tag = 'span'): Part {
	return {
		key,
		tag,
		className,
		signature: text,
		set: (node) => {
			node.textContent = text;
		},
	};
}

/** The mark at the start of a terminal's line, and of the label of its box: what the terminal is, and what its program reported. */
function statusPart(item: ItemView): Part {
	return {
		key: 'status',
		tag: 'svg',
		className: 'status',
		signature: `${item.base} ${item.dot}`,
		make: () => {
			const node = document.createElementNS(SVG, 'svg');
			node.setAttribute('viewBox', '0 0 16 16');
			node.setAttribute('aria-hidden', 'true');
			return node as unknown as HTMLElement;
		},
		set: (node) => {
			node.setAttribute('class', `status ${item.dot}`);
			(node as unknown as SVGSVGElement).replaceChildren(...statusPaths(item.base, item.dot));
		},
	};
}

/** The last state drawn, to draw it again once a row is folded or unfolded by hand. */
let last: ViewState | null = null;
/** What the person folded or unfolded by hand, by the key of the machine or the space. It wins over what the open project would have, and lasts only until the view is opened again. */
const byHand = new Map<string, boolean>();

/** Whether a machine or a space is folded: as the person left it, else folded unless the open project is related to it. */
function isFolded(key: string, related: boolean): boolean {
	return byHand.get(key) ?? !related;
}

function render(state: ViewState): void {
	last = state;
	document.body.classList.toggle('reduce-motion', state.reduceMotion === 'on');
	document.body.classList.toggle('force-motion', state.reduceMotion === 'off');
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

	notice.remove();
	sync(
		list,
		state.machines.map((machine) => machinePart(machine)),
	);
	if (state.machines.length === 0) {
		// Nothing can be listed before hc answers; with no folder open every terminal is.
		if (connection.missing) {
			// No hc to look for: the way in is installing it, right here.
			sync(notice, [
				textPart('text', 'notice-text', connection.installing ? 'Installing hc…' : 'Install herdr-core (hc) to list its terminals.'),
				{
					key: 'install',
					tag: 'button',
					className: 'button',
					signature: String(Boolean(connection.installing)),
					set: (node) => {
						const button = node as HTMLButtonElement;
						button.textContent = connection.installing ? 'Installing…' : 'Install hc';
						button.title = "Download hc's installer from releases.herdr.dev and run it.";
						button.disabled = Boolean(connection.installing);
						button.dataset.msg = JSON.stringify({ type: 'install' } satisfies FromWebviewMessage);
					},
				},
			]);
		} else {
			const text = connection.state === 'error' ? '' : connection.state === 'connecting' ? 'Waiting for hc…' : 'No live hc terminals.';
			if (notice.textContent !== text) {
				notice.textContent = text;
			}
		}
		list.append(notice);
	}
	if (menuOn) {
		afterRedraw();
	}
}

/** A machine: its line, then, when it is expanded, its spaces with their tabs and the terminals that are in no space. */
function machinePart(machine: MachineView): Part {
	const emptyText = machine.rows.length === 0 && machine.spaces.length === 0 ? (machine.machine === null ? 'No live hc terminals.' : 'No terminals.') : null;
	const reachable = machine.state === 'connected';
	const away = machine.state === 'needs_login' || machine.state === 'unreachable';
	const key = machine.machine ?? '';
	const glyph: Glyph = machine.machine === null ? 'vm' : 'remote-explorer';
	const stateText = reachable ? [] : [textPart('state', 'state', stateWord(machine.state))];
	// A machine with nothing in it has nothing to fold.
	const foldable = machine.spaces.length > 0 || machine.rows.length > 0;
	const folded = foldable && isFolded(key, machine.related);
	return {
		key,
		tag: 'section',
		className: 'machine',
		set: (node) => {
			node.dataset.machine = machine.machine ?? '';
		},
		children: () => [
			{
				key: 'head',
				tag: 'div',
				className: 'machine-head',
				signature: machine.why ?? '',
				set: (node) => {
					node.title = machine.why ?? '';
				},
				children: () => [
					...(foldable ? [togglePart(key, glyph, machine.title, folded, ...stateText)] : [levelPart(glyph), textPart('title', 'title', machine.title), ...stateText]),
					...(reachable ? [actionPart('New Space', 'new-folder', { type: 'newSpace', machine: machine.machine })] : []),
					...(away ? [actionPart('Log in in a terminal', 'log-in', { type: 'loginMachine', machine: machine.machine ?? '' })] : []),
				],
			},
			...(folded ? [] : [{ key: 'spaces', tag: 'div', className: 'spaces', children: () => machine.spaces.map((space) => spacePart(machine, space)) }]),
			...(folded || machine.rows.length === 0 ? [] : [rowsPart(machine.rows)]),
			...(folded || emptyText === null ? [] : [textPart('empty', 'empty', emptyText, 'div')]),
		],
	};
}

/** The word for a machine's state in the list; `connected` is not named. */
function stateWord(state: MachineState): string {
	return state === 'needs_login' ? 'needs login' : state;
}

/** The lines of the terminals under a tab, or of a machine. */
function rowsPart(rows: readonly RowView[]): Part {
	return { key: 'rows', tag: 'div', className: 'rows', children: () => rows.map(rowPart) };
}

/** A space of a machine: its line, then its tabs when it is expanded. */
function spacePart(machine: MachineView, space: SpaceView): Part {
	const place = space.spaceId === null ? null : { machine: machine.machine, spaceId: space.spaceId };
	const folded = isFolded(space.key, space.related);
	return {
		key: space.key,
		tag: 'section',
		className: 'space',
		set: (node) => {
			node.dataset.space = space.spaceId ?? '';
		},
		children: () => [
			{
				key: 'head',
				tag: 'div',
				className: 'space-head',
				children: () => [
					togglePart(space.key, 'folder-opened', space.title, folded),
					...(place
						? [
								actionPart('New Tab', 'empty-window', { type: 'newTab', place }),
								actionPart('Rename Space', 'edit', { type: 'renameSpace', place }),
								actionPart('Delete Space', 'trash', { type: 'deleteSpace', place }),
							]
						: []),
				],
			},
			...(folded ? [] : [{ key: 'tabs', tag: 'div', className: 'tabs', children: () => space.tabs.map((tab) => tabPart(machine, space, tab)) }]),
		],
	};
}

/** A tab of a space: its line, the thumbnail of its split layout where it has one, then the terminals of its tab as lines. */
function tabPart(machine: MachineView, space: SpaceView, tab: TabView): Part {
	const place: Place | null = space.spaceId !== null && tab.tabId !== null ? { machine: machine.machine, spaceId: space.spaceId, tabId: tab.tabId } : null;
	return {
		key: tab.key,
		tag: 'section',
		className: 'tab',
		set: (node) => {
			node.dataset.machine = machine.machine ?? '';
			node.dataset.space = space.spaceId ?? '';
			node.dataset.tab = tab.tabId ?? '';
		},
		children: () => [
			{
				key: 'head',
				tag: 'div',
				className: 'tab-head',
				children: () => [
					levelPart('layout'),
					textPart('title', 'title', tab.title),
					...(place
						? [actionPart('Rename Tab', 'edit', { type: 'renameTab', place }), actionPart('Delete Tab', 'trash', { type: 'deleteTab', place })]
						: []),
				],
			},
			...(tab.panes.length > 0 ? [{ key: 'thumb', tag: 'div', className: 'thumb', children: () => tab.panes.map(panePart) }] : []),
			...(tab.rows.length > 0 ? [rowsPart(tab.rows)] : []),
		],
	};
}

/** A button at the right of a row; what it asks for is kept on it. */
function actionPart(label: string, icon: Glyph, message: FromWebviewMessage): Part {
	return {
		key: label,
		tag: 'button',
		className: 'act',
		signature: JSON.stringify(message),
		set: (node) => {
			node.title = label;
			node.setAttribute('aria-label', label);
			node.dataset.msg = JSON.stringify(message);
			node.replaceChildren(iconOf(icon));
		},
	};
}

const SVG = 'http://www.w3.org/2000/svg';
root.prepend(statusDefs());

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

/** A shape of a mark, filled as its surroundings are. */
function shape(d: string): SVGPathElement {
	const path = document.createElementNS(SVG, 'path');
	path.setAttribute('d', d);
	path.setAttribute('fill', 'currentColor');
	return path;
}

/** What is drawn over a base for each status that draws anything: the cut that keeps the base away from it, and whether it is the badge in the color of its status. */
const OVER: Partial<Record<Dot, { cut: string; badge: boolean }>> = {
	working: { cut: 'status-bite', badge: true },
	blocked: { cut: 'status-corner', badge: true },
	error: { cut: 'status-bite', badge: true },
	done: { cut: 'status-bite', badge: true },
	idle: { cut: 'status-snooze', badge: false },
};

/** The paths of a mark: the base, cut short of what goes over it, then that: a disc with its sign, a triangle with an exclamation mark cut out of it, or two Z's. For `none` the base alone. */
function statusPaths(base: Base, dot: Dot): SVGPathElement[] {
	const ground = shape(BASES[base]);
	if (EVEN_ODD.has(base)) {
		ground.setAttribute('fill-rule', 'evenodd');
	}
	const over = OVER[dot];
	if (!over) {
		return [ground];
	}
	ground.setAttribute('mask', `url(#${over.cut})`);
	const top = shape(BADGES[dot as keyof typeof BADGES]);
	top.setAttribute('fill-rule', 'evenodd');
	if (over.badge) {
		top.setAttribute('class', 'badge');
	}
	if (dot === 'working') {
		// The disc turns about its own centre, which the marks name: the disc being a circle, its sign is what moves.
		top.style.transformOrigin = `${DISC.cx}px ${DISC.cy}px`;
	}
	return [ground, top];
}

/**
 * The three cuts every mark shares, in the box a mark is drawn in: each keeps the base 0.9 px away from
 * what is drawn over it. In the document once, as every mark refers to them by their id.
 */
function statusDefs(): SVGSVGElement {
	const node = document.createElementNS(SVG, 'svg');
	node.setAttribute('width', '0');
	node.setAttribute('height', '0');
	node.setAttribute('aria-hidden', 'true');
	node.style.position = 'absolute';
	const defs = document.createElementNS(SVG, 'defs');
	const withAttributes = <T extends Element>(node: T, attributes: Record<string, string>): T => {
		for (const [name, value] of Object.entries(attributes)) {
			node.setAttribute(name, value);
		}
		return node;
	};
	const mask = (id: string): SVGMaskElement => {
		const cut = withAttributes(document.createElementNS(SVG, 'mask'), { id, maskUnits: 'userSpaceOnUse', x: '0', y: '0', width: '16', height: '16' });
		cut.append(withAttributes(document.createElementNS(SVG, 'rect'), { width: '16', height: '16', fill: '#fff' }));
		defs.append(cut);
		return cut;
	};
	mask('status-bite').append(withAttributes(document.createElementNS(SVG, 'circle'), { cx: String(DISC.cx), cy: String(DISC.cy), r: String(DISC.keep), fill: '#000' }));
	for (const [id, d] of [['status-corner', TRIANGLE], ['status-snooze', BADGES.idle]] as const) {
		const outline = withAttributes(shape(d), { fill: '#000', stroke: '#000', 'stroke-width': String(CLEARANCE), 'stroke-linejoin': 'round' });
		mask(id).append(outline);
	}
	node.append(defs);
	return node;
}

/** What level of the layout a row is: this machine or another, a space, or a tab. */
function level(glyph: Glyph): SVGSVGElement {
	const node = iconOf(glyph);
	node.classList.add('level');
	return node;
}

/** A pane of a thumbnail. One the document gives no id, or one that is not a terminal, is known by its place. */
function panePart(pane: PaneView, at: number): Part {
	return {
		key: `${pane.paneId ?? at}:${pane.address === null ? 'other' : 'terminal'}`,
		tag: pane.address === null ? 'div' : 'button',
		className: 'pane',
		signature: JSON.stringify([pane.x, pane.y, pane.w, pane.h, pane.address, pane.paneId, pane.tooltip, pane.open]),
		set: (node) => {
			node.style.left = pct(pane.x);
			node.style.top = pct(pane.y);
			node.style.width = pct(pane.w);
			node.style.height = pct(pane.h);
			node.title = pane.tooltip;
			if (pane.address !== null) {
				node.dataset.address = pane.address;
			}
			if (pane.paneId !== null) {
				node.dataset.pane = pane.paneId;
			}
			node.classList.toggle('open', pane.open);
		},
		children: () => [
{ key: 'head', tag: 'span', className: 'head', children: () => [...(pane.address === null ? [] : [statusPart(pane)]), textPart('label', 'label', pane.label)] },
			...(pane.sub ? [textPart('sub', 'sub', pane.sub)] : []),
		],
	};
}

/** The tree lines in front of a line under a tab: one cell per level, from the tab down to its terminal. */
function treePart(tree: readonly Guide[]): Part {
	return {
		key: 'tree',
		tag: 'span',
		className: 'tree',
		set: (node) => node.setAttribute('aria-hidden', 'true'),
		children: () => tree.map(guidePart),
	};
}

/** One level of a line's tree lines, as the model names it. */
function guidePart(guide: Guide, at: number): Part {
	return {
		key: String(at),
		tag: 'span',
		className: `guide ${guide}`,
		signature: guide,
		set: (node) => {
			node.className = `guide ${guide}`;
		},
	};
}

/** A line: one terminal, named by where it is and what it is, behind the tree lines that say what started it. The tab's one pane on screen is one too, and keeps its pane's id. */
function rowPart(row: RowView): Part {
	return {
		key: row.address,
		tag: 'button',
		className: 'row',
		signature: JSON.stringify([row.tooltip, row.open, row.paneId]),
		set: (node) => {
			node.title = row.tooltip;
			node.dataset.address = row.address;
			if (row.paneId !== null) {
				node.dataset.pane = row.paneId;
			}
			node.classList.toggle('open', row.open);
		},
children: () => [...(row.tree.length > 0 ? [treePart(row.tree)] : []), statusPart(row), textPart('title', 'title', row.row)],
	};
}

list.addEventListener('click', (event) => {
	const target = event.target instanceof Element ? event.target : null;
	const button = target?.closest<HTMLElement>('[data-msg]');
	if (button?.dataset.msg) {
		post(JSON.parse(button.dataset.msg) as FromWebviewMessage);
		return;
	}
	const toggle = target?.closest<HTMLElement>('.toggle[data-fold]');
	if (toggle?.dataset.fold !== undefined) {
		// Expanded now, so this click folds it. What was set by hand stays so, whatever the project does.
		byHand.set(toggle.dataset.fold, toggle.getAttribute('aria-expanded') === 'true');
		if (last) {
			render(last);
		}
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
	const tabNode = target.closest<HTMLElement>('.tab');
	const paneId = target.dataset.pane ?? '';
	const tabId = tabNode?.dataset.tab;
	const spaceId = tabNode?.dataset.space;
	// A pane can be split only when the layout says which tab of which space holds it.
	const place: Place | null = paneId && tabId && spaceId ? { machine: tabNode?.dataset.machine || null, spaceId, tabId } : null;
	const splits: Entry[] = place
		? [
				{ label: 'Split Right', icon: 'split-horizontal', message: { type: 'split', place, paneId, direction: 'right' } },
				{ label: 'Split Down', icon: 'split-vertical', message: { type: 'split', place, paneId, direction: 'down' } },
			]
		: [];
	// Only a terminal that is open in VS Code can be detached: closing its tab asks nothing of hc, and a click on the row opens it again.
	const detach: Entry[] = target.classList.contains('open') ? [{ label: 'Detach', icon: 'close', message: { type: 'detach', address } }] : [];
	openMenu(event, [...splits, ...detach, remove], target, address);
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

/** The browser can still scroll the list after a redraw: to keep what is in view in place, or to pull one at its end back when it got shorter. */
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
	} else if (message.type === 'opened') {
		// The page was kept while the view was hidden: what held for the opening before ends here, as a remount once ended it.
		byHand.clear();
		hideMenu();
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
