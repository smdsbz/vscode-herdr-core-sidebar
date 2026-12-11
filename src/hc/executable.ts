import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const NAMES = process.platform === 'win32' ? ['hc.exe', 'herdr-core.exe'] : ['hc', 'herdr-core'];

/**
 * No hc was found anywhere the extension looks: the one failure the sidebar can
 * fix by itself, by installing herdr-core. Any other way of missing hc (an
 * `executable` setting pointing nowhere among them) is a different error.
 */
export class HcNotFoundError extends Error {
	constructor() {
		super('hc was not found on this computer.');
		this.name = 'HcNotFoundError';
	}
}

/**
 * Where `hc` is: the setting, then PATH, then herdr-core's default install
 * folder (a remote extension host's PATH often lacks `~/.local/bin`).
 */
export async function resolveHc(override: string | undefined): Promise<string> {
	const chosen = override?.trim();
	if (chosen) {
		const path = expandHome(chosen);
		if (await isRunnable(path)) {
			return path;
		}
		throw new Error(`herdr-core-sidebar.executable does not point to a runnable file: ${path}`);
	}
	for (const entry of (process.env.PATH ?? '').split(delimiter)) {
		const dir = entry.replace(/^"(.*)"$/, '$1').trim();
		if (!dir) {
			continue;
		}
		for (const name of NAMES) {
			const candidate = join(dir, name);
			if (await isRunnable(candidate)) {
				return candidate;
			}
		}
	}
	for (const candidate of defaultLocations()) {
		if (await isRunnable(candidate)) {
			return candidate;
		}
	}
	throw new HcNotFoundError();
}

function defaultLocations(): string[] {
	if (process.platform === 'win32') {
		const base = process.env.LOCALAPPDATA;
		return base ? [join(base, 'Programs', 'herdr-core', 'hc.exe'), join(base, 'Programs', 'herdr-core', 'herdr-core.exe')] : [];
	}
	const links = process.env.HC_INSTALL_DIR || join(homedir(), '.local', 'bin');
	return [join(links, 'hc'), join(links, 'herdr-core')];
}

function expandHome(path: string): string {
	return /^~(?=$|[\\/])/.test(path) ? path.replace('~', homedir()) : path;
}

async function isRunnable(path: string): Promise<boolean> {
	try {
		if (!(await stat(path)).isFile()) {
			return false;
		}
		if (process.platform !== 'win32') {
			await access(path, constants.X_OK);
		}
		return true;
	} catch {
		return false;
	}
}
