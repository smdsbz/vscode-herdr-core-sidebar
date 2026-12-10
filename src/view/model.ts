import { layoutTab, type Rect, type TabLayout } from '../hc/layout';
import { isInside, type PathCase } from '../hc/paths';
import { SPACE_LABEL, TAB_LABEL, WHERE_LABEL, agentOf, baseName, currentFolder, isRecord, machineOf, statusDot, statusWord, urgentDot, type JsonRecord, type Terminal } from '../hc/types';
import type { GroupView, ItemView, PaneView } from './protocol';

export interface ScopeFolder {
	path: string;
	/** The same folder with symlinks resolved, for shells that report it that way. */
	real: string;
}

export interface ModelInput {
	terminals: readonly Terminal[];
	layoutDocs: ReadonlyMap<string, unknown>;
	machineOrder: readonly string[];
	/** Empty when no project is open: then every terminal is listed. */
	folders: readonly ScopeFolder[];
	caseMode: PathCase;
	open: ReadonlySet<string>;
	home: string;
}

interface TabEntry {
	machine: string | null;
	spaceIndex: number;
	space: JsonRecord;
	tabIndex: number;
	tab: JsonRecord;
	layout: TabLayout;
	/** Its panes, each with its terminal's address as seen from here. */
	panes: { address: string | null; rect: Rect; kind: string }[];
}

/**
 * What the sidebar lists, in order: herdr-app tabs as their layouts, then
 * terminals that carry a tab label but have no known place, then the rest.
 */
export function buildGroups(input: ModelInput): GroupView[] {
	const paths = input.folders.flatMap((folder) => [folder.path, folder.real]);
	const scoped = paths.length > 0;
	const live = input.terminals.filter((t) => t.state === 'live');
	const all = new Map(input.terminals.map((t) => [t.address, t]));

	const listed = (t: Terminal): boolean => {
		if (!scoped) {
			return true;
		}
		if (machineOf(t.address) !== null) {
			return false;
		}
		return isInside(paths, currentFolder(t), input.caseMode) || isInside(paths, t.cwd, input.caseMode);
	};

	const machines: (string | null)[] = [null, ...input.machineOrder];
	for (const t of live) {
		const machine = machineOf(t.address);
		if (machine !== null && !machines.includes(machine)) {
			machines.push(machine);
		}
	}

	const entries: TabEntry[] = [];
	for (const machine of machines) {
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
					panes: layout.panes.map((pane) => ({ rect: pane.rect, kind: pane.content.kind, address: qualify(pane.content.terminal, machine) })),
				});
			});
		});
	}

	// A pane's terminal owns its tab; a terminal an agent started there belongs to the same tab, without a pane.
	const owner = new Map<string, TabEntry>();
	for (const entry of entries) {
		for (const pane of entry.panes) {
			if (pane.address && !owner.has(pane.address)) {
				owner.set(pane.address, entry);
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

	const item = (address: string): Described => describe(address, all.get(address), input.home, input.open.has(address));
	const placed = new Set<string>();
	const groups: GroupView[] = [];
	for (const entry of entries) {
		const paneTerminals = entry.panes.flatMap((pane) => (pane.address ? [all.get(pane.address)] : []));
		const tabHelpers = helpers.get(entry) ?? [];
		const terminals = [...paneTerminals.filter((t): t is Terminal => t !== undefined), ...tabHelpers];
		if (terminals.length === 0) {
			continue;
		}
		const spaceFolder = typeof entry.space.folder === 'string' ? entry.space.folder : '';
		const shown =
			!scoped ||
			(entry.machine === null && spaceFolder !== '' && isInside(paths, spaceFolder, input.caseMode)) ||
			paneTerminals.some((t) => t !== undefined && listed(t)) ||
			tabHelpers.some(listed);
		if (!shown) {
			continue;
		}
		for (const address of terminals.map((t) => t.address)) {
			placed.add(address);
		}
		const panes: PaneView[] = entry.panes.map((pane) =>
			pane.address === null
				? { address: null, ...pane.rect, label: pane.kind, sub: '', dot: 'none', tooltip: `a ${pane.kind} pane`, open: false }
				: { address: pane.address, ...pane.rect, ...item(pane.address) },
		);
		const aside = entry.layout.aside.flatMap((content) => {
			const address = qualify(content.terminal, entry.machine);
			return address ? [address] : [];
		});
		groups.push({
			kind: 'tab',
			key: `tab:${entry.machine ?? ''}:${String(entry.space.id ?? entry.spaceIndex)}:${String(entry.tab.id ?? entry.tabIndex)}`,
			title: tabTitle(entry, terminals, input.home),
			machine: entry.machine,
			settled: entry.tab.settled === true,
			dot: urgentDot(terminals.map(statusDot)),
			panes,
			rows: [...aside, ...tabHelpers.map((t) => t.address)].map((address) => ({ address, machine: null, ...item(address) })),
		});
	}

	for (const machine of machines) {
		const rest = live.filter((t) => machineOf(t.address) === machine && listed(t) && !placed.has(t.address));
		// Terminals that say which tab they are in, though no layout says where.
		const clusters = new Map<string, Terminal[]>();
		const clusterOf = new Map<string, string>();
		for (const t of rest) {
			if (t.labels[TAB_LABEL]) {
				const key = `${t.labels[SPACE_LABEL] ?? ''}\u0000${t.labels[TAB_LABEL]}`;
				clusterOf.set(t.address, key);
				const list = clusters.get(key) ?? [];
				list.push(t);
				clusters.set(key, list);
			}
		}
		for (let grew = true; grew; ) {
			grew = false;
			for (const t of rest) {
				if (!t.parent || clusterOf.has(t.address)) {
					continue;
				}
				const key = clusterOf.get(qualify(t.parent, machine) ?? '');
				if (key) {
					clusterOf.set(t.address, key);
					clusters.get(key)!.push(t);
					grew = true;
				}
			}
		}
		for (const [key, members] of clusters) {
			const where = members.map((t) => t.labels[WHERE_LABEL]).find(Boolean);
			groups.push({
				kind: 'list',
				key: `labelled:${machine ?? ''}:${key}`,
				title: where || `tab ${key.split('\u0000')[1].slice(0, 8)}`,
				machine,
				dot: urgentDot(members.map(statusDot)),
				rows: members.map((t) => ({ address: t.address, machine: null, ...item(t.address) })),
			});
		}
		const loose = rest.filter((t) => !clusterOf.has(t.address));
		if (loose.length > 0) {
			groups.push({ kind: 'list', key: `loose:${machine ?? ''}`, title: '', machine, dot: urgentDot(loose.map(statusDot)), rows: loose.map((t) => ({ address: t.address, machine, ...item(t.address) })) });
		}
	}
	return groups;
}

/** `t7` on `machine` becomes `machine/t7`: the address this core lists it under. */
function qualify(id: string | null | undefined, machine: string | null): string | null {
	if (!id) {
		return null;
	}
	return machine === null || id.includes('/') ? id : `${machine}/${id}`;
}

/** What a terminal shows as itself: in a pane, and on a line. */
interface Described extends ItemView {
	row: string;
}

function describe(address: string, t: Terminal | undefined, home: string, open: boolean): Described {
	let label: string;
	let sub: string;
	let row: string;
	if (!t) {
		label = address;
		sub = 'gone';
		row = address;
	} else if (t.state !== 'live') {
		label = text(t.name) || agentOf(t) || address;
		sub = statusWord(t);
		row = label;
	} else {
		const agent = agentOf(t);
		const folder = folderLabel(currentFolder(t), home);
		label = text(t.name) || text(t.status?.msg) || folder || agent || address;
		sub = label !== folder ? folder : agent !== label ? agent : '';
		row = lineTitle(folder, text(t.name) || text(t.status?.msg) || agent || address);
	}
	return { label, sub, row, dot: statusDot(t), tooltip: tooltip(address, t), open };
}

/** "folder / name", as tab titles read "space / tab"; a name that repeats the folder stands alone. */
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

/** "space / tab", as herdr-app names them: given names, else the `where` label, else the folder and the tab's place. */
function tabTitle(entry: TabEntry, terminals: Terminal[], home: string): string {
	const where = terminals.map((t) => t.labels[WHERE_LABEL]).find(Boolean);
	const parts = where ? where.split(' / ') : [];
	const first = terminals[0];
	const space = text(entry.space.name) || parts[0] || (first ? folderLabel(currentFolder(first), home) : 'space');
	const tab = text(entry.tab.name) || parts[1] || String(entry.tabIndex + 1);
	return `${space} / ${tab}`;
}

function folderLabel(cwd: string, home: string): string {
	const trimmed = cwd.replace(/[\\/]+$/, '');
	if (home && trimmed.toLowerCase() === home.replace(/[\\/]+$/, '').toLowerCase()) {
		return '~';
	}
	return baseName(trimmed) || trimmed;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}
