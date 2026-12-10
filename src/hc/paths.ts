export type PathCase = 'sensitive' | 'insensitive';

export function caseModeFor(platform: NodeJS.Platform): PathCase {
	return platform === 'win32' || platform === 'darwin' ? 'insensitive' : 'sensitive';
}

/** One separator, no trailing slash (a root keeps its only one), optionally one case. */
export function normalizePath(p: string, caseMode: PathCase): string {
	let flat = p.replace(/\\/g, '/');
	if (flat.length > 1) {
		flat = flat.replace(/\/+$/, '');
	}
	return caseMode === 'insensitive' ? flat.toLowerCase() : flat;
}

/** Whether `path` is one of `folders` or lies inside one. */
export function isInside(folders: readonly string[], path: string, caseMode: PathCase): boolean {
	const target = normalizePath(path, caseMode);
	return folders.some((folder) => {
		const base = normalizePath(folder, caseMode);
		return base !== '' && (target === base || target.startsWith(base.endsWith('/') ? base : `${base}/`));
	});
}

/** A folder as a name, as herdr-app names a space after one: its last part, `~` for the home folder. */
export function folderName(path: string, home: string): string {
	const trimmed = path.replace(/[\\/]+$/, '');
	if (!trimmed || trimmed.toLowerCase() === home.replace(/[\\/]+$/, '').toLowerCase()) {
		return trimmed ? '~' : path.slice(0, 1) || '~';
	}
	const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
	return cut < 0 ? trimmed : trimmed.slice(cut + 1);
}

/** The home folder, as the process the extension runs in sees it. */
export function homeFolder(): string {
	return process.env.USERPROFILE || process.env.HOME || '';
}
