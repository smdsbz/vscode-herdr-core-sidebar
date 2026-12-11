import { folderName } from './paths';
import { WHERE_LABEL, agentOf, currentFolder, type JsonRecord, type Terminal } from './types';

/** "space / tab", as the `where` label herdr-app writes on a terminal reads. */
export function whereParts(terminals: readonly Terminal[]): string[] {
	const where = terminals.map((t) => t.labels[WHERE_LABEL]).find(Boolean);
	return where ? where.split(' / ') : [];
}

/**
 * What a space is called, as herdr-app names it: the name someone gave it, else
 * where its first terminal is now, else the folder it was made in.
 */
export function spaceName(space: JsonRecord, terminals: readonly Terminal[], home: string): string {
	const folder = terminals[0] ? currentFolder(terminals[0]) : text(space.folder);
	return text(space.name) || whereParts(terminals)[0] || (folder ? folderName(folder, home) : '') || '~';
}

/** What a tab is called: its name, else its number. */
export function tabName(tab: JsonRecord, terminals: readonly Terminal[], index: number): string {
	return text(tab.name) || whereParts(terminals)[1] || String(index + 1);
}

/**
 * What a terminal is called in the list, and so on its VS Code tab: its name, else what its agent
 * reports, else the app it reports as or runs, else the folder it is in, else its address. A
 * finished one is called by its name, else its app, else its address.
 */
export function terminalName(t: Terminal | undefined, address: string, home: string): string {
	if (!t) {
		return address;
	}
	const name = text(t.name);
	const app = agentOf(t);
	if (t.state !== 'live') {
		return name || app || address;
	}
	const folder = currentFolder(t);
	return name || reportOf(t) || app || (folder ? folderName(folder, home) : '') || address;
}

/** What an agent reports, as a terminal is called by it: "<app> · <msg>"; nothing when it said nothing. */
export function reportOf(t: Terminal): string {
	const msg = text(t.status?.msg);
	return msg ? [agentOf(t), msg].filter(Boolean).join(' · ') : '';
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}
