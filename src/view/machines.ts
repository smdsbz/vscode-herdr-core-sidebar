import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { InstallCancelledError, type CancelToken } from '../hc/install';
import { cliFailure, installArgs, shellLine } from '../hc/machines';
import type { MachineInfo } from '../hc/types';
import type { HcWatcher } from '../hc/watch';

/** The stderr a failed `hc` wrote last, for the error that says why. */
const STDERR_CAP = 8 * 1024;

/** The shell of the terminals this opens: its syntax is what the typed line is written in. */
const OWN_SHELL = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';

/**
 * The machines the core has added, as the sidebar changes them: adding one by
 * its address, copying hc to one that lacks it, and the terminal where the
 * person answers hc's own questions about one. Everything here needs the
 * connection, so it all refuses to work while there is none.
 */
export class HcMachines implements vscode.Disposable {
	/** The terminals this opened for hc's own questions, to know them when they close. */
	private readonly opened = new Set<vscode.Terminal>();
	private readonly disposables: vscode.Disposable[];

	constructor(private readonly watcher: HcWatcher) {
		this.disposables = [vscode.window.onDidCloseTerminal((terminal) => this.closed(terminal))];
	}

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	/** The version of the hc this sidebar talks to; empty while there is none. */
	get version(): string {
		const state = this.watcher.state;
		return state.kind === 'ready' ? state.version : '';
	}

	/** Adds the machine, called by the core as it names it, and returns it as the core lists it now. */
	async add(target: string): Promise<MachineInfo> {
		const added = await this.watcher.call<{ name?: unknown }>('machine.add', { target });
		return this.listed(typeof added.name === 'string' ? added.name : target);
	}

	/**
	 * Copies this hc to the machine and adds it, the way `hc machine add
	 * <target> --install` does over ssh, which asks nothing of anyone. Resolves
	 * with the machine once hc came back zero; rejects with what hc said
	 * otherwise, or with an `InstallCancelledError` when cancelled.
	 */
	async installThere(target: string, token: CancelToken): Promise<MachineInfo> {
		const known = new Set(this.watcher.machines.map((machine) => machine.name));
		const executable = this.executable();
		await new Promise<void>((resolve, reject) => {
			const child = spawn(executable, installArgs(target), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
			let stderr = '';
			child.stderr?.on('data', (chunk: Buffer) => {
				stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_CAP);
			});
			const stopper = setInterval(() => {
				if (token.isCancellationRequested) {
					child.kill();
				}
			}, 200);
			const done = (error?: Error): void => {
				clearInterval(stopper);
				if (error) {
					reject(error);
				} else {
					resolve();
				}
			};
			child.on('error', (cause: Error) => done(new Error(`could not run ${executable}: ${cause.message}`)));
			child.on('exit', (code) => {
				if (token.isCancellationRequested) {
					done(new InstallCancelledError());
					return;
				}
				if (code !== 0) {
					done(new Error(cliFailure(stderr) || `hc machine add --install exited with code ${code ?? 'null'}`));
					return;
				}
				done();
			});
		});
		await this.watcher.refreshMachines();
		const machine = this.watcher.machines.find((candidate) => !known.has(candidate.name));
		if (!machine) {
			throw new Error(`herdr-core did not list ${target} after installing hc there`);
		}
		return machine;
	}

	/**
	 * Opens a terminal of the shell this extension names, and types the hc line
	 * into it: its syntax is known then, whatever the person's own terminal is.
	 * It is for the questions only a person can answer, a password or a new
	 * host key among them.
	 */
	inTerminal(...args: string[]): void {
		const executable = this.executable();
		const terminal = vscode.window.createTerminal({ name: terminalName(args), shellPath: OWN_SHELL });
		this.opened.add(terminal);
		terminal.sendText(shellLine(process.platform, executable, ...args), true);
		terminal.show();
	}

	private executable(): string {
		const state = this.watcher.state;
		if (state.kind !== 'ready') {
			throw new Error('not connected to herdr-core');
		}
		return state.executable;
	}

	/** Reads the machines again and returns the one so named, as the core lists it now. */
	private async listed(name: string): Promise<MachineInfo> {
		await this.watcher.refreshMachines();
		const machine = this.watcher.machines.find((candidate) => candidate.name === name);
		if (!machine) {
			throw new Error(`herdr-core did not list ${name} after adding it`);
		}
		return machine;
	}

	/** A terminal of ours closed: its questions are over, so the machines are read again. */
	private closed(terminal: vscode.Terminal): void {
		if (this.opened.delete(terminal)) {
			void this.watcher.refreshMachines();
		}
	}
}

/** What the tab is called: the hc command the person is to answer in it. */
function terminalName(args: string[]): string {
	return `hc ${args.slice(0, 2).join(' ')}`;
}
