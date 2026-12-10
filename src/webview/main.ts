import type { FromWebviewMessage, GroupView, PaneView, RowView, ThemeFacts, ToWebviewMessage, ViewState } from '../view/protocol';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

const root = document.getElementById('root');
if (!root) {
	throw new Error('the view has no root element');
}
const summary = el('div', 'summary');
const list = el('div', 'groups');
const notice = el('div', 'notice');
root.append(summary, list);

/** Each group's element, kept while the group exists so the list does not flicker under the pointer. */
const shown = new Map<string, HTMLElement>();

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

	const wanted = new Set(state.groups.map((group) => group.key));
	for (const [key, node] of shown) {
		if (!wanted.has(key)) {
			node.remove();
			shown.delete(key);
		}
	}
	for (const group of state.groups) {
		let node = shown.get(group.key);
		if (!node) {
			node = el('section', `group ${group.kind}`);
			shown.set(group.key, node);
		}
		const groupSignature = JSON.stringify(group);
		if (node.dataset.signature !== groupSignature) {
			node.dataset.signature = groupSignature;
			node.replaceChildren(...build(group));
		}
		list.append(node);
	}
	if (state.groups.length === 0) {
		const text = connection.state === 'error' ? '' : connection.state === 'connecting' ? 'Waiting for hc…' : state.scope ? `No live hc terminals under ${state.scope}.` : 'No live hc terminals.';
		if (notice.textContent !== text) {
			notice.textContent = text;
		}
		list.append(notice);
	} else {
		notice.remove();
	}
}

function build(group: GroupView): Node[] {
	const nodes: Node[] = [];
	// Loose terminals have no heading: each of their lines names its own machine, like a tab's heading does.
	if (group.kind === 'tab' ? group.title || group.machine : group.title) {
		const head = el('header', 'group-head');
		head.append(el('span', `dot ${group.dot}`), el('span', 'title', group.title));
		if (group.kind === 'tab' && group.settled) {
			head.append(el('span', 'settled', 'settled'));
		}
		if (group.machine) {
			head.append(el('span', 'badge', group.machine));
		}
		nodes.push(head);
	}
	if (group.kind === 'tab') {
		const thumb = el('div', 'thumb');
		for (const pane of group.panes) {
			thumb.append(paneNode(pane));
		}
		nodes.push(thumb);
	}
	if (group.rows.length > 0) {
		const rows = el('div', 'rows');
		for (const row of group.rows) {
			rows.append(rowNode(row));
		}
		nodes.push(rows);
	}
	return nodes;
}

function paneNode(pane: PaneView): HTMLElement {
	const node = pane.address === null ? el('div', 'pane') : el('button', 'pane');
	node.style.left = pct(pane.x);
	node.style.top = pct(pane.y);
	node.style.width = pct(pane.w);
	node.style.height = pct(pane.h);
	node.title = pane.tooltip;
	if (pane.address !== null) {
		node.dataset.address = pane.address;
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

function rowNode(row: RowView): HTMLElement {
	const node = el('button', 'row');
	node.title = row.tooltip;
	node.dataset.address = row.address;
	node.classList.toggle('open', row.open);
	node.append(el('span', `dot ${row.dot}`), el('span', 'title', row.row));
	if (row.machine) {
		node.append(el('span', 'badge', row.machine));
	}
	return node;
}

list.addEventListener('click', (event) => {
	const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-address]') : null;
	if (target?.dataset.address) {
		post({ type: 'open', address: target.dataset.address });
	}
});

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
