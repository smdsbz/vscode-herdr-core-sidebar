import { folderName } from './paths';
import { WHERE_LABEL, currentFolder, type JsonRecord, type Terminal } from './types';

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

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}
