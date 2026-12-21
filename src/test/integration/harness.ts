import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { resolveHc } from '../../hc/executable';
import type { Terminal } from '../../hc/types';
import { FOLLOW_COMMAND, SHOW_COMMAND } from '../../terminal/notifier';

/** An hc core of this run's own, so that nothing here touches the core the person uses. */
const SESSION = 'herdr-core-sidebar-tests';

const SH = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : 'sh';

/** A stand-in for an agent: it reports, as OSC 7501, what is written to its control file. */
const AGENT = [
	'ctrl="$1"',
	'last=""',
	'while true; do',
	'\tcur="$(cat "$ctrl" 2>/dev/null)"',
	'\tif [ -n "$cur" ] && [ "$cur" != "$last" ]; then',
	'\t\tlast="$cur"',
	'\t\tstate="${cur%%|*}"',
	'\t\tmsg="${cur#*|}"',
	'\t\treport="state=$state:app=fake-agent"',
	'\t\tif [ "$msg" != "$cur" ] && [ -n "$msg" ]; then',
	'\t\t\treport="$report:msg=$(printf \'%s\' "$msg" | base64 | tr -d \'\\n\')"',
	'\t\tfi',
	'\t\tprintf \'\\033]7501;%s\\033\\\\\' "$report"',
	'\tfi',
	'\tsleep 0.3',
	'done',
	'',
].join('\n');

/** A stand-in that reports once and leaves, as an agent CLI does when its task is done: `ok` exits 0, `fail` exits 3. Both are named alike, so what warns of `fail` is the same word everywhere. A batch file on Windows, which hc starts through cmd; an executable shell script anywhere else, which hc starts by its path alone. */
const LEAVING = (code: number): string =>
	process.platform === 'win32'
		? [
				'@echo off',
				`node -e "process.stdout.write('\\x1b]7501;state=working:app=fake-agent\\x1b\\\\');setTimeout(function(){process.exit(${code})},1000)"`,
			].join('\r\n')
		: ['#!/bin/sh', "printf '\\033]7501;state=working:app=fake-agent\\033\\\\'", 'sleep 1', `exit ${code}`].join('\n');

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check: () => boolean | Promise<boolean>, what: string, timeout = 15000): Promise<void> {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		if (await check()) {
			return;
		}
		await sleep(100);
	}
	throw new Error(`timed out waiting for ${what}`);
}

export type Status = 'working' | 'blocked' | 'error' | 'done' | 'idle';

/** What a stand-in agent is told to report: a status, and what it says with it. */
export type Report = Status | `${Status}|${string}`;

/** A terminal as `hc ls` tells it: its status is one word here, where the core's record has an object. */
type ListedTerminal = Omit<Terminal, 'status'> & { status?: string | null };

/** How often, and how many times at most, a control file is replaced again while Windows refuses it. */
const REPLACE_EVERY_MS = 50;
const REPLACE_TRIES = 40;

/**
 * Makes `from` the file `to`, as a rename does. Windows refuses that, with EPERM, while another process has
 * `to` open, whatever kind of handle it is: a stand-in agent has its control file open for a moment every time
 * it looks, as may anything else that looks at files on the machine. So it is tried again; what is not that
 * refusal, or still is after the last try, is thrown.
 */
async function renameOver(from: string, to: string): Promise<void> {
	for (let tries = 1; ; tries++) {
		try {
			await rename(from, to);
			return;
		} catch (error) {
			if (tries === REPLACE_TRIES || (error as NodeJS.ErrnoException).code !== 'EPERM') {
				throw error;
			}
			await sleep(REPLACE_EVERY_MS);
		}
	}
}

/** Stand-in agents in an hc core of this run's own, told what to report through files. */
export class Agents {
	readonly address: Record<string, string> = {};
	/** The terminals started without a name so far, oldest first. */
	private readonly unnamed: string[] = [];
	/** The stand-ins that report once and leave: what New Agent Terminal is asked to start in the tests. */
	readonly leave: { ok: string; fail: string };

	private readonly reports: Record<string, Report>;

	private constructor(
		private readonly hc: string,
		private readonly dir: string,
		reports: Record<string, Report>,
	) {
		this.reports = reports;
		this.leave = { ok: join(this.dir, 'agent-ok.cmd'), fail: join(this.dir, 'agent-fail.cmd') };
		writeFileSync(this.leave.ok, LEAVING(0));
		writeFileSync(this.leave.fail, LEAVING(3));
		// hc execs the path itself anywhere but Windows, where it runs a batch file through cmd: only the script needs its permission to run.
		if (process.platform !== 'win32') {
			chmodSync(this.leave.ok, 0o755);
			chmodSync(this.leave.fail, 0o755);
		}
	}

	/** A stand-in agent by each name, reporting what it is given. */
	static async start(reports: Record<string, Report>): Promise<Agents> {
		// .vscode-test.mjs sets this: without it, every `hc` here would talk to the person's own core.
		if (process.env.HC_SESSION !== SESSION) {
			throw new Error(`HC_SESSION is not ${SESSION}: the tests would talk to the core the person uses`);
		}
		const agents = new Agents(await resolveHc(undefined), mkdtempSync(join(tmpdir(), 'herdr-core-sidebar-tests-')), reports);
		await agents.reset();
		const script = join(agents.dir, 'fake-agent.sh');
		writeFileSync(script, AGENT);
		for (const [name, report] of Object.entries(reports)) {
			await agents.say(name, report);
			agents.hcRun(['run', '--bg', '--name', name, '--', SH, script, agents.controlOf(name)]);
		}
		await until(() => agents.list(), 'the agents to be listed, having reported');
		return agents;
	}

	/**
	 * A stand-in agent that nobody named, in the given folder: such a terminal is called by what
	 * it reports, else by its app. Returns its address.
	 */
	async nameless(key: string, folder: string, report: Report): Promise<string> {
		await this.say(key, report);
		return this.unnamedIn(folder, [SH, join(this.dir, 'fake-agent.sh'), this.controlOf(key)], 'the agent');
	}

	/** A terminal that runs no agent, in the given folder: it is called by its program. `line` is what the shell runs. Returns its address. */
	program(folder: string, line = 'sleep 1000'): Promise<string> {
		return this.unnamedIn(folder, [SH, '-c', line], 'the program');
	}

	private async unnamedIn(folder: string, command: string[], what: string): Promise<string> {
		this.hcRun(['run', '--bg', '--cwd', folder, '--', ...command]);
		const known = new Set([...Object.values(this.address), ...this.unnamed]);
		let address: string | undefined;
		await until(() => (address = this.terminals().find((t) => !t.name && t.state === 'live' && !known.has(t.address))?.address) !== undefined, `${what} to be listed`);
		this.unnamed.push(address as string);
		return address as string;
	}

	/** What an agent reports next. */
	async say(name: string, report: Report): Promise<void> {
		const file = this.controlOf(name);
		writeFileSync(`${file}.tmp`, report);
		await renameOver(`${file}.tmp`, file);
	}

	/** Ends the agent of that name, or the terminal of that address. */
	kill(name: string): void {
		this.hcRun(['kill', this.address[name] ?? name]);
	}

	/** Leaves no core and no state of this session behind. */
	async stop(): Promise<void> {
		await this.reset();
		rmSync(this.dir, { recursive: true, force: true });
	}

	private controlOf(name: string): string {
		return join(this.dir, `${name}.txt`);
	}

	private hcRun(args: string[]): string {
		return execFileSync(this.hc, args, { env: { ...process.env, HC_SESSION: SESSION }, encoding: 'utf8' });
	}

	/** Notes each agent's address; true once every one is listed with the status it was given. */
	private list(): boolean {
		const listed = this.terminals();
		for (const t of listed) {
			if (t.name) {
				this.address[t.name] = t.address;
			}
		}
		return Object.entries(this.reports).every(([name, report]) => listed.some((t) => t.address === this.address[name] && t.status === report.split('|')[0]));
	}

	private terminals(): ListedTerminal[] {
		const listed = JSON.parse(this.hcRun(['ls'])) as ListedTerminal[] | { terminals: ListedTerminal[] };
		return Array.isArray(listed) ? listed : listed.terminals;
	}

	/** Leaves no core and no state of this session behind. */
	private reset(): Promise<void> {
		return stopCore(this.hc);
	}
}

/**
 * Stops this session's core if it runs, and leaves no state of it behind. Whoever started one, the
 * agents or a watcher connecting to it, calls this once it is done: a core left running holds the
 * session's folder, and with it the next run's reset.
 */
export async function stopCore(hc: string): Promise<void> {
	const run = (args: string[]): string => execFileSync(hc, args, { env: { ...process.env, HC_SESSION: SESSION }, encoding: 'utf8' });
	try {
		run(['server', 'stop']);
	} catch {
		// no core was running
	}
	// Only on Windows does `server status` answer without starting a core: elsewhere asking
	// would start one, so the stopped core is given time to exit instead.
	if (process.platform === 'win32') {
		await until(() => {
			try {
				return !('pid' in (JSON.parse(run(['server', 'status'])) as Record<string, unknown>));
			} catch {
				return true; // the core is not reachable any more
			}
		}, 'the core to stop', 20000);
	} else {
		await sleep(2000);
	}
	rmSync(sessionDir(), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

function sessionDir(): string {
	const base = process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'herdr-core') : join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'herdr-core');
	return join(base, SESSION);
}

export type ToastKind = 'info' | 'warning' | 'error';

/** A notification the extension asked for, with the buttons it offered. */
export interface Toast {
	kind: ToastKind;
	message: string;
	buttons: string[];
}

const KINDS = { info: 'showInformationMessage', warning: 'showWarningMessage', error: 'showErrorMessage' } as const;
type ShowName = (typeof KINDS)[ToastKind];
type Show = (message: string, ...buttons: string[]) => Thenable<string | undefined>;

/** The extension's notifications, recorded instead of shown. A test's `vscode` is that of the extension it belongs to. */
export class Toasts {
	readonly shown: Toast[] = [];
	/** What the next notification resolves to, as the button the person chose. */
	answer: string | ((toast: Toast) => Promise<string | undefined>) | undefined;

	private readonly shows: Record<ShowName, Show>;
	private readonly before: Partial<Record<ShowName, Show>> = {};

	constructor(window: typeof vscode.window) {
		this.shows = window as unknown as Record<ShowName, Show>;
	}

	record(): void {
		for (const [kind, name] of Object.entries(KINDS) as [ToastKind, ShowName][]) {
			this.before[name] = this.shows[name];
			this.shows[name] = (message, ...buttons) => {
				const toast = { kind, message, buttons };
				this.shown.push(toast);
				return Promise.resolve(typeof this.answer === 'function' ? this.answer(toast) : this.answer);
			};
		}
	}

	restore(): void {
		for (const name of Object.values(KINDS)) {
			const show = this.before[name];
			if (show) {
				this.shows[name] = show;
			}
		}
	}
}

/** What the sidebar asks the notifier for. */
export interface Asked {
	id: string;
	title: string;
	body: string;
}

/** The notifier extension's command in its place: what the sidebar asks for is recorded, and answered as the test says. No helper is ever started. */
export class NotifierStub implements vscode.Disposable {
	readonly asked: Asked[] = [];
	/** How to answer: shown, with a click to come back; not shown; or not at all, as when no notifier is installed. */
	mode: 'shown' | 'not shown' | 'absent' = 'shown';
	private readonly registration: vscode.Disposable;

	constructor() {
		this.registration = vscode.commands.registerCommand(SHOW_COMMAND, (ask: Asked): Promise<{ shown: boolean; click: boolean; error?: string }> => {
			this.asked.push(ask);
			if (this.mode === 'absent') {
				return Promise.reject(new Error(`command '${SHOW_COMMAND}' not found`));
			}
			return Promise.resolve(this.mode === 'shown' ? { shown: true, click: true } : { shown: false, click: false, error: 'no display' });
		});
	}

	/** What the notifier runs when the person clicks the notification. */
	click(id: string): Thenable<unknown> {
		return vscode.commands.executeCommand(FOLLOW_COMMAND, id);
	}

	dispose(): void {
		this.registration.dispose();
	}
}

/** The focus of the window, as a test needs it to be. What VS Code really says is put back by `restore`. */
export class WindowFocus {
	private readonly described: PropertyDescriptor | undefined;

	constructor(window: typeof vscode.window) {
		this.described = Object.getOwnPropertyDescriptor(window, 'state');
	}

	/** The extension is told the window has the focus, or that it has not. */
	set(focused: boolean): void {
		Object.defineProperty(vscode.window, 'state', { configurable: true, enumerable: true, get: () => ({ focused }) });
	}

	restore(): void {
		if (this.described) {
			Object.defineProperty(vscode.window, 'state', this.described);
		}
	}
}
