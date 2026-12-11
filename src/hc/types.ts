export type Dot = 'none' | 'working' | 'blocked' | 'error' | 'done' | 'idle';

export interface Status {
	state: string;
	app?: string;
	msg?: string;
	title?: string;
	kind?: string | null;
	progress?: number | null;
	[key: string]: unknown;
}

export interface Foreground {
	pid: number;
	name: string;
	argv: string[];
	cwd: string;
}

/** A core terminal record, as `terminal.get` and event snapshots carry it. */
export interface Terminal {
	address: string;
	labels: Record<string, string>;
	argv: string[];
	/** Where the terminal was started. */
	cwd: string;
	state: 'live' | 'finished';
	created_ms: number;
	screen: string;
	cols: number;
	rows: number;
	name?: string | null;
	title?: string;
	status?: Status | null;
	status_ms?: number | null;
	turn?: number;
	reported?: boolean;
	records?: Record<string, Status>;
	/** What runs in it now; null once it has finished. */
	foreground?: Foreground | null;
	/** The terminal that started it. */
	parent?: string | null;
	keep?: boolean;
	pid?: number | null;
	reason?: string | null;
	exit_code?: number | null;
	signal?: number | null;
	finished_ms?: number | null;
}

/** Labels herdr-app puts on the terminals it starts. */
export const SPACE_LABEL = 'herdr.space';
export const TAB_LABEL = 'herdr.tab';
export const WHERE_LABEL = 'where';
/** The last turn a person looked at a terminal, as every Herdr client shares it (herdr-app's `docs/labels.md`). */
export const SEEN_LABEL = 'herdr.seen';
/** The core document herdr-app keeps each machine's spaces, tabs and splits in. */
export const LAYOUT_DOC = 'herdr-app';

/** How the core reaches an added machine, as `machine.list` tells it. */
export type MachineState = 'connecting' | 'connected' | 'needs_login' | 'unreachable';

/** A machine this core has added. */
export interface MachineInfo {
	name: string;
	/** The address ssh reaches it at. */
	target: string;
	/** Whether and how the core reaches it now. */
	state: MachineState;
	/** The one-line reason the core gives for its state, when it gives one. */
	why: string | null;
	/** Added with `--temp` for one task: herdr-app gives it no spaces. */
	temporary: boolean;
}

export type JsonRecord = { [key: string]: unknown };

export function isRecord(value: unknown): value is JsonRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `machine/t7` → `machine`; `t7` → null (this machine). */
export function machineOf(address: string): string | null {
	const at = address.indexOf('/');
	return at < 0 ? null : address.slice(0, at);
}

/** The folder the terminal is in now, falling back to where it started. */
export function currentFolder(t: Terminal): string {
	return t.foreground?.cwd || t.cwd;
}

/** The app it reports as, else its program's name. */
export function agentOf(t: Terminal): string {
	const reported = t.status?.app;
	if (reported) {
		return reported;
	}
	return baseName(t.argv?.[0] ?? '');
}

export function baseName(p: string): string {
	const trimmed = p.replace(/[\\/]+$/, '');
	const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
	return cut < 0 ? trimmed : trimmed.slice(cut + 1);
}

/** What a notification calls a terminal: its name, else the app it reports as or runs, else its address. */
export function terminalLabel(t: Terminal | undefined, address: string): string {
	return t?.name || (t ? agentOf(t) : '') || address;
}

/** `hc`'s status word for a terminal: its own, else live or how it ended. */
export function statusWord(t: Terminal): string {
	if (t.state !== 'live') {
		if (typeof t.exit_code === 'number') {
			return `exit ${t.exit_code}`;
		}
		if (typeof t.signal === 'number') {
			return `signal ${t.signal}`;
		}
		return 'ended';
	}
	return t.status?.state ?? 'running';
}

/** What a terminal's `herdr.seen` label says; null when no client shares it, or it is no turn. */
export function seenTurn(t: Terminal | undefined): number | null {
	const value = t?.labels?.[SEEN_LABEL];
	if (typeof value !== 'string' || value.trim() === '') {
		return null;
	}
	const turn = Number(value);
	return Number.isSafeInteger(turn) && turn >= 0 ? turn : null;
}

/**
 * The dot of a terminal: what its program said, with what the person has seen of it. `blocked`,
 * `error` and `working` are shown as said. Any other word is `done` while a turn has ended that
 * nobody looked at, else `idle`, as herdr-app shows it: `seen` is the last turn a person looked
 * at, and null when nothing is known, which is not held against the terminal.
 */
export function statusDot(t: Terminal | undefined, seen: number | null = seenTurn(t)): Dot {
	if (!t || t.state !== 'live') {
		return 'none';
	}
	switch (t.status?.state) {
		case 'working':
			return 'working';
		case 'blocked':
			return 'blocked';
		case 'error':
			return 'error';
		case undefined:
			return 'none';
	}
	return seen !== null && (t.turn ?? 0) > seen ? 'done' : 'idle';
}

/** The most urgent of several states, as herdr-app ranks a tab: blocked > error > done > working > idle. */
export function urgentDot(dots: Iterable<Dot>): Dot {
	let best: Dot = 'none';
	let rank = 0;
	for (const dot of dots) {
		const r = URGENCY[dot];
		if (r > rank) {
			best = dot;
			rank = r;
		}
	}
	return best;
}

const URGENCY: Record<Dot, number> = {
	blocked: 5,
	error: 4,
	done: 3,
	working: 2,
	idle: 1,
	none: 0,
};
