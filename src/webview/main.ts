import { agentLabel, baseForCommand, type Base } from '../hc/agents';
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
const dropArea = el('div', 'drop');
dropArea.hidden = true;
const dropLine = el('div', 'drop-line');
dropLine.hidden = true;
root.append(summary, list, notice, menu, dropArea, dropLine);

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

/** An SVG icon among HTML elements: nothing is asked of it but its class, and it is drawn again when its glyph changes, as a row's does when it folds. */
function levelPart(glyph: Glyph): Part {
	return {
		key: 'level',
		tag: 'svg',
		className: 'level',
		signature: glyph,
		make: () => level(glyph) as unknown as HTMLElement,
		set: (node) => {
			(node as unknown as SVGSVGElement).replaceChildren(shape(GLYPHS[glyph]));
		},
	};
}

/** The left of a row that folds, up to its actions: the icon of its level, which gives way to the folding arrow while the pointer is over the row, then the title and what follows it. A click folds or unfolds. */
function togglePart(key: string, glyph: Glyph, title: string, folded: boolean, more: readonly Part[] = [], drag = false): Part {
	return {
		key: 'toggle',
		tag: 'button',
		className: 'toggle',
signature: JSON.stringify([folded, drag]),
		set: (node) => {
			node.setAttribute('aria-expanded', String(!folded));
			node.dataset.fold = key;
			node.draggable = drag;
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

/** The overview of each boxed terminal: its screen as `terminal.read` returned it last. */
const overviews = new Map<string, { text: string; cols: number; rows: number }>();

/** Whether a machine or a space is folded: as the person left it, else folded unless the open project is related to it. */
function isFolded(key: string, related: boolean): boolean {
	return byHand.get(key) ?? !related;
}

function render(state: ViewState): void {
	last = state;
	if (drag) {
		held = state;
		return;
	}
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
	// The icon while the row is folded: the machine's own with the monitor's screen filled.
	const foldedGlyph: Glyph = machine.machine === null ? 'vm-filled' : 'vm-connect-filled';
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
					...(foldable ? [togglePart(key, folded ? foldedGlyph : glyph, machine.title, folded, stateText)] : [levelPart(glyph), textPart('title', 'title', machine.title), ...stateText]),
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
					togglePart(space.key, folded ? 'folder-filled' : 'folder-opened', space.title, folded, [], true),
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
			...(folded ? [] : [{ key: 'tabs', tag: 'div', className: 'tabs', children: () => space.tabs.map((tab) => tabPart(machine, space, tab)) }]),
			...(folded || space.rows.length === 0 ? [] : [rowsPart(space.rows)]),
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
			set: (node) => {
				node.draggable = true;
			},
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

/** An agent’s logo, as a menu entry is drawn on: the base of a mark, with nothing over it. */
function markOf(base: Base): SVGSVGElement {
	const node = document.createElementNS(SVG, 'svg');
	node.setAttribute('viewBox', '0 0 16 16');
	node.setAttribute('aria-hidden', 'true');
	node.append(...statusPaths(base, 'none'));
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

/** The boxes on screen now, told to the extension so it reads only their screens. */
const shownBoxes = new Set<string>();
let tellingBoxes: number | undefined;
const seenBoxes = new IntersectionObserver((entries) => {
	for (const entry of entries) {
		const address = (entry.target as HTMLElement).dataset.address;
		if (!address) {
			continue;
		}
		if (entry.isIntersecting) {
			shownBoxes.add(address);
		} else {
			shownBoxes.delete(address);
		}
	}
	if (tellingBoxes === undefined) {
		tellingBoxes = window.setTimeout(() => {
			tellingBoxes = undefined;
			post({ type: 'watchOverviews', addresses: [...shownBoxes, 'DEBUG-IO-FIRED'] });
		}, 200);
	}
});

/** A box that changed size draws its overview again at the size it has now: the screen keeps its own shape, the box crops it. */
const resizedBoxes = new ResizeObserver((entries) => {
	for (const entry of entries) {
		const self = entry.target as HTMLElement;
		const paper = self.classList.contains('paper') ? self : self.querySelector<HTMLElement>('.paper');
		const box = paper?.parentElement ?? null;
		if (paper && box) {
			fitPaper(box, paper);
		}
	}
});

/**
 * Scales the paper from its bottom-left corner. It fills the box in one direction — the crop lands on a whole
 * row or column, so no half-drawn row peeks out — but a miniature never grows past half the name's height: it
 * is the second thing you read, never the first. The order is name, overview, folder line: when the folder
 * line would squeeze the miniature under two rows, the line steps aside; when even two rows would not fit,
 * the miniature is not drawn at all and the box is today's box.
 */
function fitPaper(box: HTMLElement, paper: HTMLElement): void {
	const pane = box.parentElement;
	if (!pane) {
		return;
	}
	const height = Math.max(1, paper.offsetHeight);
	const width = Math.max(1, paper.offsetWidth);
	// 名字 > 概览 > 副行：先按今天的排布试；概览放不下封顶后的两行时，副行让位再试；两行都放不下就不画。
	pane.classList.remove('slim');
	let area = box.clientHeight;
	const fit = (a: number): number => {
		const byHeight = a / height >= box.clientWidth / width;
		let scale = Math.min(byHeight ? a / height : box.clientWidth / width, 0.5);
		if (!byHeight) {
			const rows = Math.max(2, Math.ceil(a / (scale * 15)));
			scale = a / (rows * 15);
		}
		return scale;
	};
	const fitsAt = (a: number, s: number): boolean => {
		const byHeight = a / height >= box.clientWidth / width;
		return byHeight ? height / 15 >= 2 : a / (s * 15) >= 2;
	};
	let scale = fit(area);
	let fits = fitsAt(area, scale);
	if (!fits && pane.querySelector(String.raw`.sub`)) {
		pane.classList.add('slim');
		area = box.clientHeight;
		scale = fit(area);
		fits = fitsAt(area, scale);
		if (!fits) {
			pane.classList.remove('slim');
			scale = fit(area);
		}
	}
	box.classList.toggle('off', !fits);
	paper.style.transform = `scale(${scale})`;
}

/** The overview in a box: the screen as text, as wide and as tall as the terminal itself is, behind the label. */
function screenPart(address: string): Part {
	return {
		key: 'screen',
		tag: 'div',
		className: 'screen',
		signature: JSON.stringify(overviews.get(address) ?? null),
		set: (node) => {
			const read = overviews.get(address);
			const paper = node.querySelector<HTMLElement>('.paper');
			if (!read || !paper) {
				return;
			}
			paper.textContent = read.text;
			paper.style.width = `${Math.max(1, read.cols)}ch`;
			paper.dataset.cols = String(Math.max(1, read.cols));
			paper.style.height = `${read.rows * 15}px`;
			resizedBoxes.observe(node);
			resizedBoxes.observe(paper);
			fitPaper(node, paper);
		},
		children: () => [{ key: 'paper', tag: 'div', className: 'paper' }],
	};
}

/** A pane of a thumbnail. One the document gives no id, or one that is not a terminal, is known by its place. */
function panePart(pane: PaneView, at: number): Part {
	return {
		key: `${pane.paneId ?? at}:${pane.address === null ? 'other' : 'terminal'}`,
		tag: pane.address === null ? 'div' : 'button',
		className: 'pane',
signature: JSON.stringify([pane.x, pane.y, pane.w, pane.h, pane.address, pane.paneId, pane.tooltip, pane.open, pane.live, pane.kept, pane.address === null ? null : overviews.get(pane.address) ?? null]),
		set: (node) => {
			node.style.left = pct(pane.x);
			node.style.top = pct(pane.y);
			node.style.width = pct(pane.w);
			node.style.height = pct(pane.h);
			node.title = pane.tooltip;
			if (pane.address !== null) {
				node.dataset.address = pane.address;
				seenBoxes.observe(node);
				resizedBoxes.observe(node);
			}
			if (pane.paneId !== null) {
				node.dataset.pane = pane.paneId;
			}
			node.classList.toggle('open', pane.open);
			node.classList.toggle('kept', pane.kept);
			node.draggable = pane.live;
		},
		children: () => [
{ key: 'head', tag: 'span', className: 'head', children: () => [...(pane.address === null ? [] : [statusPart(pane)]), textPart('label', 'label', pane.label)] },
			...(pane.sub ? [textPart('sub', 'sub', pane.sub)] : []),
...(pane.address !== null ? [screenPart(pane.address)] : []),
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
signature: JSON.stringify([row.tooltip, row.open, row.paneId, row.live, row.inTab, row.kept]),
		set: (node) => {
			node.title = row.tooltip;
			node.dataset.address = row.address;
			if (row.paneId !== null) {
				node.dataset.pane = row.paneId;
			}
			node.classList.toggle('open', row.open);
			node.classList.toggle('in-tab', row.inTab);
			node.classList.toggle('kept', row.kept);
			node.draggable = row.live;
		},
children: () => [...(row.tree.length > 0 ? [treePart(row.tree)] : []), statusPart(row), textPart('title', 'title', row.row)],
	};
}

/** A drag that reorders: a tab among the tabs of its space, or a space among the spaces of its machine. */
type OrderedDrag = { kind: 'tab'; machine: string | null; spaceId: string; tabId: string } | { kind: 'space'; machine: string | null; spaceId: string };

/** What is being dragged: a terminal, the row of a tab, or the row of a space. The machine is null for this one. */
type Drag = { kind: 'terminal'; address: string; machine: string | null; tabId: string | null; paneId: string | null } | OrderedDrag;

let drag: Drag | null = null;
/** The state that arrived while a drag was on: the list stays as it was drawn, and this is drawn once the drag ends. */
let held: ViewState | null = null;

/** `machine/t7` → `machine`; `t7` → null (this machine). */
const machineOfAddress = (address: string): string | null => {
	const at = address.indexOf('/');
	return at < 0 ? null : address.slice(0, at);
};

/** The machine a row of the list belongs to; null for this one. */
const machineNear = (node: Element | null): string | null => {
	const machine = node?.closest<HTMLElement>('.machine')?.dataset.machine;
	return machine === undefined || machine === '' ? null : machine;
};

/** Where in a box a point sits: one of the four edges, or the middle. */
function zoneOf(rect: DOMRect, x: number, y: number): 'left' | 'right' | 'up' | 'down' | 'middle' {
	const across = (x - rect.left) / rect.width;
	const down = (y - rect.top) / rect.height;
	if (across < 0.25) {
		return 'left';
	}
	if (across > 0.75) {
		return 'right';
	}
	if (down < 0.25) {
		return 'up';
	}
	if (down > 0.75) {
		return 'down';
	}
	return 'middle';
}

/** Where a drag can land: the box the overlay is drawn in — a line at an insertion boundary instead, when the drag reorders — and what the drop asks for. */
interface Drop {
	line: boolean;
	left: number;
	top: number;
	width: number;
	height: number;
	message: FromWebviewMessage;
}

const ofBox = (rect: DOMRect) => ({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });

/** The half of a box that a split takes: the edge the pointer is at. */
function halfOf(rect: DOMRect, zone: 'left' | 'right' | 'up' | 'down'): { left: number; top: number; width: number; height: number } {
	const side = zone === 'left' || zone === 'right';
	const first = zone === 'left' || zone === 'up';
	return {
		left: side && !first ? rect.left + rect.width / 2 : rect.left,
		top: !side && !first ? rect.top + rect.height / 2 : rect.top,
		width: side ? rect.width / 2 : rect.width,
		height: side ? rect.height : rect.height / 2,
	};
}

/**
 * Where the point is dropped, as the drags of VS Code’s editor area read it: a terminal dragged onto a
 * pane splits it at the edge the pointer is at, or in the middle swaps the two when both are panes of that
 * tab; onto the row of a tab it joins that tab beside its last pane; onto the row of a space it becomes a
 * new tab of that space. A tab is dropped between the rows of its own space, a space between the rows of
 * its machine. Terminals stay on their own machine; a helper line, a machine row and anything folded say no.
 */
function dropAt(event: DragEvent): Drop | null {
	const target = event.target instanceof Element ? event.target : null;
	if (!drag) {
		return null;
	}
	if (drag.kind === 'terminal') {
		const pane = target?.closest<HTMLElement>('.pane[data-address]');
		const line = pane ? null : target?.closest<HTMLElement>('.row[data-address]');
		const paneId = pane?.dataset.pane ?? line?.dataset.pane ?? '';
		const tab = (pane ?? line)?.closest<HTMLElement>('.tab');
		if (paneId && paneId !== drag.paneId && tab?.dataset.tab && tab.dataset.space && (tab.dataset.machine || null) === drag.machine) {
			const rect = (pane ?? line)?.getBoundingClientRect();
			if (!rect) {
				return null;
			}
			const zone = zoneOf(rect, event.clientX, event.clientY);
			const place: Place = { machine: drag.machine, spaceId: tab.dataset.space, tabId: tab.dataset.tab };
			if (zone === 'middle') {
				// The middle of a pane swaps it with the dragged terminal, when both are panes of that tab.
				if (drag.paneId === null || drag.tabId !== tab.dataset.tab) {
					return null;
				}
				return { line: false, ...ofBox(rect), message: { type: 'swapWithPane', address: drag.address, place, paneId } };
			}
			return { line: false, ...halfOf(rect, zone), message: { type: 'moveToPane', address: drag.address, place, paneId, direction: zone } };
		}
		const head = target?.closest<HTMLElement>('.tab-head');
		const headTab = head?.closest<HTMLElement>('.tab');
		if (head && headTab?.dataset.tab && headTab.dataset.space && (headTab.dataset.machine || null) === drag.machine) {
			return { line: false, ...ofBox(head.getBoundingClientRect()), message: { type: 'moveToTab', address: drag.address, place: { machine: drag.machine, spaceId: headTab.dataset.space, tabId: headTab.dataset.tab } } };
		}
		const spaceHead = target?.closest<HTMLElement>('.space-head');
		const space = spaceHead?.closest<HTMLElement>('.space');
		if (spaceHead && space?.dataset.space && machineNear(space) === drag.machine) {
			return { line: false, ...ofBox(spaceHead.getBoundingClientRect()), message: { type: 'moveToNewTab', address: drag.address, machine: drag.machine, spaceId: space.dataset.space } };
		}
		return null;
	}
	if (drag.kind === 'tab') {
		const space = target?.closest<HTMLElement>('.tab')?.closest<HTMLElement>('.space') ?? null;
		if (!space?.dataset.space || space.dataset.space !== drag.spaceId || machineNear(space) !== drag.machine) {
			return null;
		}
		return insertionOf(event, drag, space);
	}
	const machine = target?.closest<HTMLElement>('.space')?.closest<HTMLElement>('.machine') ?? null;
	if (!machine || machineNear(machine) !== drag.machine) {
		return null;
	}
	return insertionOf(event, drag, machine);
}

/** The drop that puts the dragged tab or space between two rows of its own list: a line at the boundary the pointer names. */
function insertionOf(event: DragEvent, drag: OrderedDrag, container: HTMLElement): Drop | null {
	const kind = drag.kind;
	const rows = Array.from(container.querySelectorAll<HTMLElement>(`:scope > .${kind}s > .${kind}`), (row) => row.querySelector<HTMLElement>(`:scope > .${kind}-head`));
	let boundary: DOMRect | null = null;
	let beforeId: string | null = null;
	for (const head of rows) {
		if (!head) {
			continue;
		}
		const rect = head.getBoundingClientRect();
		if (event.clientY < rect.top + rect.height / 2) {
			beforeId = head.closest<HTMLElement>(`.${kind}`)?.dataset[kind] ?? null;
			boundary = rect;
			break;
		}
	}
	if (beforeId === null) {
		const last = rows.filter((row): row is HTMLElement => row !== null).pop();
		boundary = last?.getBoundingClientRect() ?? null;
	}
	if (!boundary) {
		return null;
	}
	return {
		line: true,
		left: boundary.left + 24,
		top: beforeId === null ? boundary.bottom : boundary.top - 1,
		width: Math.max(0, boundary.width - 24),
		height: 2,
		message:
			kind === 'tab'
				? { type: 'moveTab', machine: drag.machine, spaceId: drag.spaceId, tabId: drag.tabId, beforeTabId: beforeId }
				: { type: 'moveSpace', machine: drag.machine, spaceId: drag.spaceId, beforeSpaceId: beforeId },
	};
}

/** Puts the overlay where the drag would land. */
function showDrop(d: Drop): void {
	const node = d.line ? dropLine : dropArea;
	(d.line ? dropArea : dropLine).hidden = true;
	node.hidden = false;
	node.style.left = `${d.left}px`;
	node.style.top = `${d.top}px`;
	node.style.width = `${d.width}px`;
	node.style.height = `${d.height}px`;
}

function hideDrop(): void {
	dropArea.hidden = true;
	dropLine.hidden = true;
}

list.addEventListener('dragstart', (event) => {
	const target = event.target instanceof Element ? event.target : null;
	if (target?.closest('.act')) {
		// The buttons at the right of a row are its actions, not its handle.
		event.preventDefault();
		return;
	}
	const pane = target?.closest<HTMLElement>('.pane[data-address]');
	const row = pane ? null : target?.closest<HTMLElement>('.row[data-address]');
	const tab = target?.closest<HTMLElement>('.tab');
	const space = target?.closest<HTMLElement>('.space');
	if (pane ?? row) {
		const address = (pane ?? row)?.dataset.address ?? '';
		drag = { kind: 'terminal', address, machine: machineOfAddress(address), tabId: tab?.dataset.tab ?? null, paneId: (pane ?? row)?.dataset.pane ?? null };
	} else if (target?.closest('.tab-head') && tab?.dataset.tab && tab.dataset.space) {
		drag = { kind: 'tab', machine: tab.dataset.machine || null, spaceId: tab.dataset.space, tabId: tab.dataset.tab };
	} else if (target?.closest('.space-head') && space?.dataset.space) {
		drag = { kind: 'space', machine: machineNear(space), spaceId: space.dataset.space };
	} else {
		event.preventDefault();
		return;
	}
	event.dataTransfer?.setData('text/plain', '');
	if (event.dataTransfer) {
		event.dataTransfer.effectAllowed = 'move';
	}
});

// `dragenter` too: in a webview the browser reports the drag entering each element far more often than it
// reports `dragover`, and the overlay is to follow the pointer either way. Cancelling either says the drop is allowed.
const over = (event: DragEvent) => {
	if (!drag) {
		return;
	}
	const d = dropAt(event);
	if (!d) {
		hideDrop();
		return;
	}
	event.preventDefault();
	if (event.dataTransfer) {
		event.dataTransfer.dropEffect = 'move';
	}
	showDrop(d);
};
list.addEventListener('dragover', over);
list.addEventListener('dragenter', over);

list.addEventListener('drop', (event) => {
	if (!drag) {
		return;
	}
	const d = dropAt(event);
	if (d) {
		event.preventDefault();
		post(d.message);
	}
});

list.addEventListener('dragleave', (event) => {
	const into = event.relatedTarget;
	if (!(into instanceof Node) || !list.contains(into)) {
		hideDrop();
	}
});

// The drag ends wherever it ends: what arrived meanwhile is drawn now.
document.addEventListener('dragend', () => {
	drag = null;
	hideDrop();
	const waiting = held;
	held = null;
	if (waiting) {
		render(waiting);
	}
});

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

/**
 * A menu of what to do, where the right-click was. An entry asks the sidebar for a change — drawn on a
 * glyph, or on an agent’s logo when it starts one — or opens the entries that follow it, one more choice.
 */
interface Entry {
	label: string;
	/** A codicon the entry is drawn with, when it has no mark. */
	icon?: Glyph;
	/** An agent’s logo, instead of a glyph. */
	mark?: Base;
	/** The whole command, when the label is only its name. */
	title?: string;
	message?: FromWebviewMessage;
	/** The entries that take this one’s place, when it opens a choice rather than making one. */
	open?: () => Entry[];
}

const entry = (label: string, icon: Glyph, message: FromWebviewMessage): Entry => ({ label, icon, message });

/** The agents of the setting, each on its logo: choosing one starts it in a new tab of the space. */
function agentEntries(machine: string | null, spaceId: string): Entry[] {
	const agents = last?.agents ?? [];
	return agents.map((command) => ({ label: agentLabel(command), mark: baseForCommand(command, agents), title: command, message: { type: 'newAgentTerminal', machine, spaceId, command } }));
}

/** The row an open menu was opened on, and where on it the menu was opened. */
let menuOn: { node: HTMLElement; dx: number; dy: number } | null = null;
/** Set right after a redraw, until the browser has finished with it: a scroll meanwhile is its own, not the user's. */
let settling = false;

list.addEventListener('contextmenu', (event) => {
	const hit = event.target instanceof Element ? event.target : null;
	const pane = hit?.closest<HTMLElement>('.pane');
	const row = pane ? null : hit?.closest<HTMLElement>('.row');
	const target = pane ?? row;
	if (target?.dataset.address) {
		event.preventDefault();
		const address = target.dataset.address;
		const remove: Entry = entry('Delete Terminal', 'trash', { type: 'deleteTerminal', address });
		const tabNode = target.closest<HTMLElement>('.tab');
		const paneId = target.dataset.pane ?? '';
		const tabId = tabNode?.dataset.tab;
		const spaceId = tabNode?.dataset.space;
		// A pane can be split only when the layout says which tab of which space holds it.
		const place: Place | null = paneId && tabId && spaceId ? { machine: tabNode?.dataset.machine || null, spaceId, tabId } : null;
		const splits: Entry[] = place ? [entry('Split Right', 'split-horizontal', { type: 'split', place, paneId, direction: 'right' }), entry('Split Down', 'split-vertical', { type: 'split', place, paneId, direction: 'down' })] : [];
		// Only a terminal that is open in VS Code can be detached: closing its tab asks nothing of hc, and a click on the row opens it again.
		const detach: Entry[] = target.classList.contains('open') ? [entry('Detach', 'close', { type: 'detach', address })] : [];
		// A live terminal can be moved into a tab; one the tab holds — a pane of its own, or stacked behind one — can be taken out. A helper follows the terminal that started it, so it can only be moved.
		const moves: Entry[] = target.draggable ? [entry('Move to Tab…', 'arrow-right', { type: 'pickTabToMoveTo', address }), ...((pane !== null || row?.classList.contains('in-tab') === true) ? [entry('Move out of Tab', 'arrow-left', { type: 'moveOutOfTab', address })] : [])] : [];
		// hc's keep is a switch of the person's own, and only a live terminal in no tab carries it: one placed in a tab is kept already, as herdr-app keeps what it places, and Move out of Tab is its way out.
		const keeps: Entry[] = target.draggable && pane === null && row?.classList.contains('in-tab') !== true ? [target.classList.contains('kept') ? entry('Unkeep Terminal', 'pin', { type: 'setKeep', address, keep: false }) : entry('Keep Terminal', 'pin', { type: 'setKeep', address, keep: true })] : [];
		openMenu(event, [...splits, ...detach, ...moves, ...keeps, remove], target);
		return;
	}
	// The row of a machine or of a space offers terminals to start: not common things, so they are not buttons.
	// An agent's lands in a new tab of a space — the row's own, from a space's row, or one asked for, from a machine's.
	const spaceHead = hit?.closest<HTMLElement>('.space-head');
	const machineHead = hit?.closest<HTMLElement>('.machine-head');
	const origin = spaceHead ?? machineHead;
	if (origin && last?.machines.some((candidate) => candidate.machine === machineNear(origin) && candidate.state === 'connected')) {
		event.preventDefault();
		const machine = machineNear(origin);
		const own = spaceHead?.closest<HTMLElement>('.space')?.dataset.space ?? null;
		const machineView = last.machines.find((candidate) => candidate.machine === machine);
		const spaces = own !== null ? [own] : (machineView?.spaces ?? []).filter((candidate) => candidate.spaceId !== null).map((candidate) => candidate.spaceId as string);
		const startAgent: Entry[] =
			spaces.length > 0 && last.agents.length > 0
				? [
						{
							label: 'New Agent Terminal…',
							mark: 'fallback',
							open: () => (spaces.length === 1 ? agentEntries(machine, spaces[0]) : spaces.map((spaceId) => ({ label: machineView?.spaces.find((candidate) => candidate.spaceId === spaceId)?.title ?? spaceId, icon: 'folder-opened', open: () => agentEntries(machine, spaceId) }))),
						},
				  ]
				: [];
		openMenu(event, [...startAgent, entry('New Loose Terminal', 'add', { type: 'newLooseTerminal', machine, spaceId: own })], origin);
	}
});

/** One entry of the menu, as it is drawn and what choosing it does. */
const toItem = (item: Entry): HTMLButtonElement => {
	const node = el('button', 'menu-item');
	node.type = 'button';
	node.setAttribute('role', 'menuitem');
	if (item.title) {
		node.title = item.title;
	}
	node.append(item.mark !== undefined ? markOf(item.mark) : iconOf(item.icon ?? 'add'), el('span', undefined, item.label));
	node.addEventListener('click', () => {
		if (item.open) {
			refillMenu(item.open());
		} else if (item.message) {
			hideMenu();
			post(item.message);
		}
	});
	return node;
};

function openMenu(event: MouseEvent, entries: readonly Entry[], origin: HTMLElement): void {
	const rect = origin.getBoundingClientRect();
	menuOn = { node: origin, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
	menu.replaceChildren(...entries.map(toItem));
	menu.hidden = false;
	placeMenu();
	(menu.querySelector('.menu-item') as HTMLElement | null)?.focus();
}

/** Replaces what the open menu offers, as a choice leads to another: it stays where it was opened. */
function refillMenu(entries: readonly Entry[]): void {
	menu.replaceChildren(...entries.map(toItem));
	(menu.querySelector('.menu-item') as HTMLElement | null)?.focus();
}

/** Puts the open menu where it was opened on its terminal; ends it when that is gone or out of view. */
function placeMenu(): void {
	const on = menuOn;
	if (!on) {
		return;
	}
	const rect = on.node.isConnected ? on.node.getBoundingClientRect() : null;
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
	const { node } = menuOn;
	hideMenu();
	if (node.isConnected) {
		node.focus();
	}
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
	} else if (message.type === 'overview') {
		for (const read of message.shots) {
			overviews.set(read.address, read);
		}
		if (last) {
			render(last);
		}
	} else if (message.type === 'theme') {
		post({ type: 'theme', facts: readTheme() });
	} else if (message.type === 'readClipboard') {
		void readClipboard();
	}
});

/** How long to wait for the focus the view is given, which the clipboard API requires of a document. */
const FOCUS_WAIT_MS = 3000;

/**
 * The images on the clipboard, as the browser gives them, read for the extension host, which cannot
 * read them where the clipboard is not. Asked for only while the view takes the focus.
 */
async function readClipboard(): Promise<void> {
	const until = Date.now() + FOCUS_WAIT_MS;
	while (!document.hasFocus() && Date.now() < until) {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	const images: { mime: string; data: string }[] = [];
	try {
		for (const item of await navigator.clipboard.read()) {
			for (const type of item.types) {
				if (type.startsWith('image/')) {
					const blob = await item.getType(type);
					images.push({ mime: type, data: base64(new Uint8Array(await blob.arrayBuffer())) });
				}
			}
		}
	} catch {
		// refused: nothing is relayed, and VS Code pastes what it can
	}
	post({ type: 'clipboardImages', images });
}

function base64(bytes: Uint8Array): string {
	let text = '';
	for (let at = 0; at < bytes.length; at += 0x8000) {
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	}
	return btoa(text);
}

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
