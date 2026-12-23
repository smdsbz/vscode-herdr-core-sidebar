import { baseOf } from '../hc/agents';
import { terminalsOf } from '../hc/document';
import { layoutTab, type Rect, type TabLayout } from '../hc/layout';
import { reportOf, spaceName, tabName, terminalName } from '../hc/names';
import { folderName, isInside, type PathCase } from '../hc/paths';
import { SPACE_LABEL, WHERE_LABEL, agentOf, currentFolder, isRecord, machineOf, seenTurn, statusDot, statusWord, type JsonRecord, type MachineInfo, type Terminal } from '../hc/types';
import type { Guide, ItemView, MachineView, PaneView, RowView, SpaceView, TabView } from './protocol';

export interface ScopeFolder {
	path: string;
	/** The same folder with symlinks resolved, for shells that report it that way. */
	real: string;
}

export interface ModelInput {
	terminals: readonly Terminal[];
	layoutDocs: ReadonlyMap<string, unknown>;
	/** The machines hc has added, in its order. */
	machines: readonly MachineInfo[];
	/** False until hc answers: there is nothing to list then. */
	connected: boolean;
	/** The open project's folders. Empty when no project is open: then no space is folded by default. */
	folders: readonly ScopeFolder[];
	caseMode: PathCase;
	open: ReadonlySet<string>;
	home: string;
/** The commands of the agent CLIs: a terminal that runs one is an agent's. */
agents: readonly string[];
	/** The last turn a person looked at each terminal; null when nothing is known. The `herdr.seen` label alone, when left out. */
	seen?: (t: Terminal) => number | null;
}

interface TabEntry {
	machine: string | null;
	spaceIndex: number;
	space: JsonRecord;
	tabIndex: number;
	tab: JsonRecord;
	layout: TabLayout;
	/** Its panes, each with its terminal's address as seen from here. */
	panes: { id: string | null; rect: Rect; kind: string; address: string | null }[];
	/** Every terminal of its panes, on screen or not, in the order of the arrangement: the tab's terminals, as herdr-app counts them. */
	addresses: string[];
}

/**
 * What the sidebar lists, as herdr-app arranges it: machines, each with its
 * spaces, each with tabs drawn as their layouts, then the terminals that are in
 * no space. Every machine and every terminal is in it, the open project or not;
 * `related` says what of it the project touches, which is what starts expanded.
 */
export function buildMachines(input: ModelInput): MachineView[] {
	const paths = input.folders.flatMap((folder) => [folder.path, folder.real]);
	const scoped = paths.length > 0;
	const live = input.terminals.filter((t) => t.state === 'live');
	const all = new Map(input.terminals.map((t) => [t.address, t]));
	const seen = input.seen ?? seenTurn;

	/** Whether a terminal is related to the open project: one of this computer, in one of its folders now or when it was started. Every terminal is while no project is open. */
	const related = (t: Terminal): boolean => {
		if (!scoped) {
			return true;
		}
		if (machineOf(t.address) !== null) {
			return false;
		}
		return isInside(paths, currentFolder(t), input.caseMode) || isInside(paths, t.cwd, input.caseMode);
	};
	if (!input.connected) {
		return [];
	}

	const order: (string | null)[] = [null];
	for (const machine of input.machines) {
		if (!order.includes(machine.name)) {
			order.push(machine.name);
		}
	}
	for (const t of live) {
		const machine = machineOf(t.address);
		if (machine !== null && !order.includes(machine)) {
			order.push(machine);
		}
	}

	const entries: TabEntry[] = [];
	for (const machine of order) {
		const doc = input.layoutDocs.get(machine ?? '');
		const spaces: unknown[] = isRecord(doc) && Array.isArray(doc.spaces) ? doc.spaces : [];
		spaces.forEach((space, spaceIndex) => {
			if (!isRecord(space) || !Array.isArray(space.tabs)) {
				return;
			}
			space.tabs.forEach((tab, tabIndex) => {
				if (!isRecord(tab)) {
					return;
				}
				const layout = layoutTab(tab.root);
				entries.push({
					machine,
					spaceIndex,
					space,
					tabIndex,
					tab,
					layout,
					panes: layout.panes.map((pane) => ({ id: pane.id, rect: pane.rect, kind: pane.content.kind, address: qualify(pane.content.terminal, machine) })),
					addresses: terminalsOf(tab.root).flatMap((id) => qualify(id, machine) ?? []),
				});
			});
		});
	}

	// A pane's terminal owns its tab, on screen or not; a terminal an agent started there belongs to the same tab, without a pane.
	const owner = new Map<string, TabEntry>();
	for (const entry of entries) {
		for (const address of entry.addresses) {
			if (!owner.has(address)) {
				owner.set(address, entry);
			}
		}
	}
	const helpers = new Map<TabEntry, Terminal[]>();
	for (let grew = true; grew; ) {
		grew = false;
		for (const t of live) {
			if (!t.parent || owner.has(t.address)) {
				continue;
			}
			const tab = owner.get(qualify(t.parent, machineOf(t.address)) ?? '');
			if (tab) {
				owner.set(t.address, tab);
				const list = helpers.get(tab) ?? [];
				list.push(t);
				helpers.set(tab, list);
				grew = true;
			}
		}
	}

const item = (address: string): Described => describe(address, all.get(address), input.home, input.open.has(address), seen, input.agents);
	const views: MachineView[] = [];
	for (const machine of order) {
		const info = machine === null ? null : input.machines.find((candidate) => candidate.name === machine);
		const placed = new Set<string>();
		const spaces: SpaceView[] = [];
		const bySpace = new Map<JsonRecord, { tabs: TabView[]; terminals: Terminal[]; index: number; related: boolean }>();
		for (const entry of entries) {
			if (entry.machine !== machine) {
				continue;
			}
			const paneTerminals = entry.addresses.map((address) => all.get(address));
			const tabHelpers = helpers.get(entry) ?? [];
			const terminals = [...paneTerminals.filter((t): t is Terminal => t !== undefined), ...tabHelpers];
			if (terminals.length === 0) {
				continue;
			}
			const spaceFolder = typeof entry.space.folder === 'string' ? entry.space.folder : '';
			// What had a tab listed while a project was open: its space was made in the project, or one of its terminals is inside it.
			const inProject = !scoped || (machine === null && spaceFolder !== '' && isInside(paths, spaceFolder, input.caseMode)) || terminals.some(related);
			const aside = entry.layout.aside.flatMap((content) => {
				const address = qualify(content.terminal, machine);
				return address ? [address] : [];
			});
			// Every terminal a tab lists is placed, the stacked and hidden ones too: none is a line of its machine as well.
			for (const t of terminals) {
				placed.add(t.address);
			}
			const panes: PaneView[] = entry.panes.map((pane) =>
				pane.address === null
? { address: null, paneId: pane.id, ...pane.rect, label: pane.kind, sub: '', dot: 'none', base: 'terminal', live: false, kept: false, tooltip: `a ${pane.kind} pane`, open: false }
					: { address: pane.address, paneId: pane.id, ...pane.rect, ...item(pane.address) },
			);
			// Only a split shows where its terminals sit: a tab with one pane on screen is lines, that terminal first.
			const drawn = panes.length > 1;
const tab: TabView = {
				key: `${String(entry.space.id ?? entry.spaceIndex)}\u0000${String(entry.tab.id ?? entry.tabIndex)}`,
				spaceId: idOf(entry.space),
				tabId: idOf(entry.tab),
				title: tabName(entry.tab, terminals, entry.tabIndex),
				panes: drawn ? panes : [],
				rows: tabLines(
					[
						...(drawn ? [] : panes.flatMap((pane) => (pane.address === null ? [] : [{ address: pane.address, paneId: pane.paneId }]))),
						...aside.map((address) => ({ address, paneId: null })),
					],
					tabHelpers,
					drawn ? panes.flatMap((pane) => (pane.address === null ? [] : [pane.address])) : [],
				).map((line) => ({ ...line, ...item(line.address) })),
			};
			const group = bySpace.get(entry.space) ?? { tabs: [], terminals: [], index: entry.spaceIndex, related: false };
			group.tabs.push(tab);
			group.related = group.related || inProject;
			group.terminals.push(...terminals);
			bySpace.set(entry.space, group);
		}
const doc = input.layoutDocs.get(machine ?? '');
const docSpaces: JsonRecord[] = isRecord(doc) && Array.isArray(doc.spaces) ? doc.spaces.filter(isRecord) : [];

const rest = live.filter((t) => machineOf(t.address) === machine && !placed.has(t.address));

// A loose line can belong to a space: the one it was started under, by its `herdr.space` label — the one herdr-app reads too — while that space is still in the layout.
const home = new Map<JsonRecord, Terminal[]>();
const own = rest.filter((t) => {
	const id = t.labels[SPACE_LABEL];
	const space = id ? docSpaces.find((candidate) => idOf(candidate) === id) : undefined;
	if (!space) {
		return false;
	}
	const lines = home.get(space) ?? [];
	lines.push(t);
	home.set(space, lines);
	return true;
});
const loose = (space: JsonRecord): RowView[] =>
	(home.get(space) ?? []).sort((a, b) => b.created_ms - a.created_ms).map((t) => ({ address: t.address, paneId: null, tree: [], inTab: false, ...item(t.address) }));

// The spaces in the layout's order; one whose tabs are all gone is still listed while a line of its own lives.
for (const space of docSpaces) {
	const group = bySpace.get(space);
	const mine = home.get(space) ?? [];
	if (!group && mine.length === 0) {
		continue;
	}
	const folder = typeof space.folder === 'string' ? space.folder : '';
	const terminals = group?.terminals ?? mine;
	spaces.push({
		key: `${machine ?? ''}\u0000${String(space.id ?? docSpaces.indexOf(space))}`,
		spaceId: idOf(space),
		title: spaceName(space, terminals, input.home),
		// What had a tab or a line listed while a project was open: its space was made in the project, or a terminal of it is inside it.
		related: !scoped || (machine === null && folder !== '' && isInside(paths, folder, input.caseMode)) || terminals.some(related),
		tabs: group?.tabs ?? [],
		rows: loose(space),
	});
}

// Nobody sorts these by hand: the newest first, whatever a drag did with where the terminals live.
const rows = [...rest.filter((t) => !own.includes(t))].sort((a, b) => b.created_ms - a.created_ms).map((t) => ({ address: t.address, paneId: null, tree: [], inTab: false, ...item(t.address) }));

		views.push({
			machine,
			title: machine ?? 'This computer',
			// This one is always within reach; a machine no listing names is one the core cannot reach now.
			state: machine === null ? 'connected' : info?.state ?? 'unreachable',
			why: machine === null ? null : info?.why ?? null,
			// The project is on this computer; on another machine it takes a related space or a related terminal of its own.
			related: !scoped || machine === null || spaces.some((space) => space.related) || rest.some(related),
			spaces,
			rows,
		});
	}
	return views;
}

/** What the line at the top calls the open project: each of its folders by its full path. Empty when none is open. */
export function projectLine(folders: readonly ScopeFolder[]): string {
	return folders.map((folder) => folder.path).join(', ');
}

/** `t7` on `machine` becomes `machine/t7`: the address this core lists it under. */
function qualify(id: string | null | undefined, machine: string | null): string | null {
	if (!id) {
		return null;
	}
	return machine === null || id.includes('/') ? id : `${machine}/${id}`;
}

/** A line of a tab, before it is described: the tree lines in front of it, and the pane it can be split from. */
interface TabLine {
	address: string;
	paneId: string | null;
	tree: Guide[];

/** Whether the tab holds it — its own line or one stacked behind a pane — so the menu can take it out. A helper’s line is not: it follows its parent. */
inTab: boolean;
}

/**
 * The lines of a tab, top to bottom. `own` are its panes' terminals that are lines, in their order, each
 * followed by the helpers under it; `boxes` are the terminals its thumbnail draws, in their order. A helper
 * hangs under the terminal that started it, and from the thumbnail itself when that is a box.
 */
function tabLines(
	own: readonly { address: string; paneId: string | null }[],
	helpers: readonly Terminal[],
	boxes: readonly string[],
): TabLine[] {
	const starterOf = (t: Terminal): string => qualify(t.parent, machineOf(t.address)) ?? '';
	const started = new Map<string, Terminal[]>();
	for (const t of helpers) {
		const starter = starterOf(t);
		started.set(starter, [...(started.get(starter) ?? []), t].sort((a, b) => a.created_ms - b.created_ms));
	}
	const lines: TabLine[] = [];
	const hang = (parent: string, lead: Guide[]): void => {
		const kids = started.get(parent) ?? [];
		kids.forEach((kid, at) => {
			const last = at === kids.length - 1;
lines.push({ address: kid.address, paneId: null, tree: [...lead, last ? 'end' : 'branch'], inTab: false });
			hang(kid.address, [...lead, last ? 'none' : 'stem']);
		});
	};
	for (const line of own) {
lines.push({ ...line, tree: ['stem'], inTab: true });
		hang(line.address, ['stem']);
	}
	const roots = helpers
		.filter((t) => boxes.includes(starterOf(t)))
		.sort((a, b) => boxes.indexOf(starterOf(a)) - boxes.indexOf(starterOf(b)) || a.created_ms - b.created_ms);
	roots.forEach((root, at) => {
		const last = at === roots.length - 1;
lines.push({ address: root.address, paneId: null, tree: [last ? 'end' : 'branch'], inTab: false });
		hang(root.address, [last ? 'none' : 'stem']);
	});
	return lines;
}

/** What a terminal shows as itself: in a pane, and on a line. */
interface Described extends ItemView {
	row: string;
}

function describe(address: string, t: Terminal | undefined, home: string, open: boolean, seen: (t: Terminal) => number | null, agents: readonly string[]): Described {
	let label: string;
	let sub: string;
	let row: string;
	if (!t) {
		label = address;
		sub = 'gone';
		row = address;
	} else if (t.state !== 'live') {
		label = terminalName(t, address, home);
		sub = statusWord(t);
		row = label;
	} else {
		const agent = agentOf(t);
		const cwd = currentFolder(t);
		const folder = cwd ? folderName(cwd, home) : '';
		label = terminalName(t, address, home);
		sub = label !== folder ? folder : agent !== label ? agent : '';
		row = lineTitle(folder, text(t.name) || reportOf(t) || agent || address);
	}
return { label, sub, row, dot: statusDot(t, t ? seen(t) : null), base: baseOf(t, agents), live: t?.state === 'live', kept: t?.keep === true, tooltip: tooltip(address, t), open };
}

/** "folder / name", as herdr-app's titles read "space / tab"; a name that repeats the folder stands alone. */
function lineTitle(folder: string, name: string): string {
	return folder && folder !== name ? `${folder} / ${name}` : name;
}

function tooltip(address: string, t: Terminal | undefined): string {
	if (!t) {
		return `${address}\nnot in the core's list`;
	}
	const lines = [address];
	if (t.name) {
		lines.push(t.name);
	}
	lines.push(t.state === 'live' ? statusWord(t) : `finished: ${statusWord(t)}`);
	if (t.keep === true) {
		lines.push('kept: hc brings it back after a loss');
	}
	const detail = [text(t.status?.kind), text(t.status?.msg)].filter(Boolean).join(' — ');
	if (detail) {
		lines.push(detail);
	}
	lines.push(agentOf(t));
	const where = t.labels[WHERE_LABEL];
	if (where) {
		lines.push(where);
	}
	lines.push(currentFolder(t));
	return lines.join('\n');
}

function idOf(record: JsonRecord): string | null {
	return typeof record.id === 'string' && record.id ? record.id : null;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}
