import * as vscode from 'vscode';
import type { Display } from '../hc/connection';
import { terminalName } from '../hc/names';
import { homeFolder } from '../hc/paths';
import type { HcWatcher } from '../hc/watch';
import { HcTerminalPty } from './pty';

interface Session {
	terminal: vscode.Terminal;
	pty: HcTerminalPty;
}

/** One VS Code terminal per core terminal, opened again when picked again. */
export class TerminalManager implements vscode.Disposable {
	private readonly sessions = new Map<string, Session>();
	private readonly disposables: vscode.Disposable[];
	private readonly attachEmitter = new vscode.EventEmitter<string>();
	private readonly detachEmitter = new vscode.EventEmitter<string>();

	/** A VS Code terminal was attached to a core terminal. */
	readonly onDidAttach = this.attachEmitter.event;
	/** The VS Code terminal of a core terminal closed. */
	readonly onDidDetach = this.detachEmitter.event;

	constructor(
		private readonly watcher: HcWatcher,
		private readonly display: () => Display,
	) {
		this.disposables = [
			this.attachEmitter,
			this.detachEmitter,
			vscode.window.onDidCloseTerminal((terminal) => this.forget(terminal)),
			vscode.window.onDidChangeActiveTerminal((terminal) => {
				for (const session of this.sessions.values()) {
					if (session.terminal === terminal) {
						session.pty.activate();
					}
				}
			}),
			watcher.onDidChange(() => this.updateNames()),
		];
	}

	open(address: string): void {
		const existing = this.sessions.get(address);
		if (existing && existing.terminal.exitStatus === undefined) {
			existing.terminal.show();
			return;
		}
		const name = this.nameOf(address);
		const pty = new HcTerminalPty(this.watcher, address, Math.max(0, vscode.workspace.getConfiguration('herdr-core-sidebar').get<number>('historyLines', 1000)), this.display, name);
		const terminal = vscode.window.createTerminal({ name, pty });
		this.sessions.set(address, { terminal, pty });
		this.attachEmitter.fire(address);
		terminal.show();
		this.watcher.changed();
	}

	/** The terminals shown as VS Code terminals right now. */
	openAddresses(): Set<string> {
		const open = new Set<string>();
		for (const [address, session] of this.sessions) {
			if (session.terminal.exitStatus === undefined) {
				open.add(address);
			}
		}
		return open;
	}

	/** The colors or cell size a terminal is drawn with changed. */
	updateDisplay(): void {
		for (const session of this.sessions.values()) {
			session.pty.updateDisplay();
		}
	}

	/** The list changed: every open tab takes the name the list gives its terminal. */
	private updateNames(): void {
		for (const [address, session] of this.sessions) {
			// A terminal gone from the core's list keeps the last name its tab had.
			if (this.watcher.store.get(address)) {
				session.pty.rename(this.nameOf(address));
			}
		}
	}

	/** A tab is called as the list calls its terminal, then its address. */
	private nameOf(address: string): string {
		return `${terminalName(this.watcher.store.get(address), address, homeFolder())} (${address})`;
	}

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	private forget(terminal: vscode.Terminal): void {
		for (const [address, session] of this.sessions) {
			if (session.terminal === terminal) {
				this.sessions.delete(address);
				this.detachEmitter.fire(address);
				this.watcher.changed();
			}
		}
	}
}
