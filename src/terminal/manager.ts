import * as vscode from 'vscode';
import type { Display } from '../hc/connection';
import { agentOf } from '../hc/types';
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

	constructor(
		private readonly watcher: HcWatcher,
		private readonly display: () => Display,
	) {
		this.disposables = [
			vscode.window.onDidCloseTerminal((terminal) => this.forget(terminal)),
			vscode.window.onDidChangeActiveTerminal((terminal) => {
				for (const session of this.sessions.values()) {
					if (session.terminal === terminal) {
						session.pty.activate();
					}
				}
			}),
		];
	}

	open(address: string): void {
		const existing = this.sessions.get(address);
		if (existing && existing.terminal.exitStatus === undefined) {
			existing.terminal.show();
			return;
		}
		const record = this.watcher.store.get(address);
		const pty = new HcTerminalPty(this.watcher, address, Math.max(0, vscode.workspace.getConfiguration('herdr-core-sidebar').get<number>('historyLines', 1000)), this.display);
		const label = record?.name || (record ? agentOf(record) : '') || address;
		const terminal = vscode.window.createTerminal({ name: `${label} (${address})`, pty });
		this.sessions.set(address, { terminal, pty });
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

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	private forget(terminal: vscode.Terminal): void {
		for (const [address, session] of this.sessions) {
			if (session.terminal === terminal) {
				this.sessions.delete(address);
				this.watcher.changed();
			}
		}
	}
}
