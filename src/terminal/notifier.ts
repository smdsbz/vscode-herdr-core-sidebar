import * as vscode from 'vscode';
import { baseOf } from '../hc/agents';
import type { EventParams } from '../hc/store';
import { terminalLabel } from '../hc/types';
import type { HcWatcher } from '../hc/watch';
import type { TerminalManager } from './manager';
import { closedMessage, exitedMessage, goneMessage, NoticeTracker, noticeMessage } from './notice';

const DISMISS = 'Dismiss';
const GO_TO_TERMINAL = 'Go to terminal';

/**
 * Tells the person, in a toast, when the agent of a terminal attached in VS Code is done, blocked or has
 * failed, and takes them there — unless it is the terminal in front in this window, which shows it itself,
 * whether or not the window has the focus. The toast is closed by Dismiss, by its ×, or by its time running
 * out. A terminal that is killed is said to be closed, wherever the person is.
 */
export class TerminalNotifier implements vscode.Disposable {
	private readonly tracker: NoticeTracker;
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly watcher: HcWatcher,
		private readonly terminals: TerminalManager,
	) {
		this.tracker = new NoticeTracker((address) => watcher.store.get(address)?.status?.state);
		this.disposables = [
			terminals.onDidAttach((address) => this.tracker.attached(address)),
			terminals.onDidDetach((address) => this.tracker.detached(address)),
			terminals.onDidKill((address) => this.closed(address)),
			watcher.onDidReplaceTerminals(() => this.tracker.replaced(terminals.openAddresses())),
			watcher.onTerminalEvent((event) => void this.tell(event)),
		];
	}

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	private async tell(event: EventParams): Promise<void> {
		this.warnOfExit(event);
		const notice = this.tracker.changed(event);
		if (!notice || this.terminals.inFront(notice.address)) {
			return;
		}
		const { address, kind } = notice;
		const record = this.watcher.store.get(address);
		const subject = `${terminalLabel(record, address)} (${address})`;
		const message = noticeMessage(subject, kind, record?.status?.msg);
		const choice = kind === 'done' ? await vscode.window.showInformationMessage(message, GO_TO_TERMINAL, DISMISS) : await vscode.window.showWarningMessage(message, GO_TO_TERMINAL, DISMISS);
		if (choice === GO_TO_TERMINAL) {
			this.goTo(address, subject);
		}
	}

	/** An agent’s terminal that ended by exiting with a code other than zero: one warning that says the code, and none of what it printed. Not the one in front, which shows its end itself. */
	private warnOfExit(event: EventParams): void {
		const address = event.terminal;
		if (event.type !== 'finished' || !address || this.terminals.inFront(address)) {
			return;
		}
		const record = this.watcher.store.get(address);
		const code = record?.exit_code;
		if (record?.reason !== 'exited' || typeof code !== 'number' || code === 0 || baseOf(record, this.agentCommands()) === 'terminal') {
			return;
		}
		void vscode.window.showWarningMessage(exitedMessage(`${terminalLabel(record, address)} (${address})`, code));
	}

	/** A terminal attached in VS Code was killed. Its tab is gone, so this is said even to the person who was at it. */
	private closed(address: string): void {
		const subject = `${terminalLabel(this.watcher.store.get(address), address)} (${address})`;
		void vscode.window.showInformationMessage(closedMessage(subject));
	}

	/** To the terminal as it is open in VS Code; opened again, if that one was closed meanwhile. */
	private goTo(address: string, subject: string): void {
		const record = this.watcher.store.get(address);
		if (!record || record.state !== 'live') {
			void vscode.window.showErrorMessage(goneMessage(subject));
			return;
		}
		this.terminals.open(address);
	}

	/** The commands of the agent CLIs, as the setting lists them. */
	private agentCommands(): string[] {
		return vscode.workspace.getConfiguration('herdr-core-sidebar').get<string[]>('agentExecutables', []);
	}
}
