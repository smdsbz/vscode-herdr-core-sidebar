import * as vscode from 'vscode';
import type { EventParams } from '../hc/store';
import { terminalLabel } from '../hc/types';
import type { HcWatcher } from '../hc/watch';
import type { TerminalManager } from './manager';
import { goneMessage, NoticeTracker, noticeMessage } from './notice';

const DISMISS = 'Dismiss';
const GO_TO_TERMINAL = 'Go to terminal';

/**
 * Tells the person, in a toast, when the agent of a terminal attached in VS Code is done, blocked or has
 * failed, and takes them there — unless they are at that terminal already, and see it happen. The toast
 * is closed by Dismiss, by its ×, or by its time running out.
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
		const notice = this.tracker.changed(event);
		if (!notice || this.terminals.lookedAt(notice.address)) {
			return;
		}
		const { address, kind } = notice;
		const record = this.watcher.store.get(address);
		const subject = `${terminalLabel(record, address)} (${address})`;
		const message = noticeMessage(subject, kind, record?.status?.msg);
		const choice = kind === 'done' ? await vscode.window.showInformationMessage(message, DISMISS, GO_TO_TERMINAL) : await vscode.window.showWarningMessage(message, DISMISS, GO_TO_TERMINAL);
		if (choice === GO_TO_TERMINAL) {
			this.goTo(address, subject);
		}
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
}
