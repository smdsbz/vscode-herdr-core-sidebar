import { HcRpcError } from './connection';
import { stripAnsi } from './install';

/** The arguments of `hc machine add <target> --install`: the CLI flow that copies this hc there. */
export function installArgs(target: string): string[] {
	return ['machine', 'add', target, '--install'];
}

/**
 * One line for a terminal whose shell this extension named, so its syntax is
 * known: PowerShell there, which calls a quoted program with `&`, and sh
 * elsewhere. The word the person gave, a name or an address, is quoted
 * whatever it says, so no shell reads it as more than that word.
 */
export function shellLine(platform: NodeJS.Platform, executable: string, ...args: string[]): string {
	const words = args.slice(0, -1);
	const typed = args[args.length - 1] ?? '';
	if (platform === 'win32') {
		const literal = (word: string): string => `'${word.replace(/'/g, "''")}'`;
		return ['&', literal(executable), ...words, literal(typed)].join(' ');
	}
	const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;
	return [quoted(executable), ...words, quoted(typed)].join(' ');
}

/** Why `hc` failed, as its CLI says it on stderr when it has no terminal: the message of its JSON error, else what it wrote last. */
export function cliFailure(stderr: string): string {
	const text = stripAnsi(stderr).trim();
	const at = text.lastIndexOf('{"error"');
	if (at >= 0) {
		try {
			const message = (JSON.parse(text.slice(at).split(/\r?\n/)[0]) as { error?: { message?: unknown } }).error?.message;
			if (typeof message === 'string' && message) {
				return message;
			}
		} catch {
			/* not one whole error: what was written is said as it is */
		}
	}
	return text.split(/\r?\n/).filter((line) => line.trim()).at(-1) ?? '';
}

/** What a failed `machine.add` asks for: install there, or the terminal where the person answers. */
export function addFailureOf(error: unknown): 'install' | 'terminal' | 'told' {
	if (error instanceof HcRpcError) {
		if (error.kind === 'hc_missing' || error.kind === 'incompatible') {
			return 'install';
		}
		if (error.kind === 'unreachable' || error.kind === 'needs_login') {
			return 'terminal';
		}
	}
	return 'told';
}
