import * as vscode from 'vscode';
import { baseOf } from '../hc/agents';
import type { EventParams } from '../hc/store';
import { terminalLabel } from '../hc/types';
import type { HcWatcher } from '../hc/watch';
import type { TerminalManager } from './manager';
import { closedMessage, exitedMessage, goneMessage, noticeMessage, noticeParts, NoticeTracker, type NoticeParts } from './notice';

const DISMISS = 'Dismiss';
const GO_TO_TERMINAL = 'Go to terminal';
/** What the log says when the notifier extension showed the notification. */
const SHOWN = 'notification of the operating system shown';
/** The notifier extension's command that reads the shell clipboard's files on the person's machine, run from here wherever this extension runs: VS Code routes it to the notifier's host, and its answer carries the files. */
export const CLIPBOARD_COMMAND = '_herdr-core-sidebar-notifier.clipboardFiles';
/** The notifier extension's command, run from here wherever this extension runs: VS Code routes it to the extension host the notifier runs in, the person's own. */
export const SHOW_COMMAND = '_herdr-core-sidebar-notifier.show';
/** This extension's command that the notifier runs when the person clicks the notification. */
export const FOLLOW_COMMAND = '_herdr-core-sidebar.openFromNotification';

/** One thing to tell: about which terminal, as a notification of the operating system (a title over a body) and as one of the window (a line, offering to go to the terminal or not). */
interface Telling {
	subject: string;
	title: string;
	body: string;
	message: string;
	severity: 'info' | 'warning';
	toTerminal: boolean;
}

/**
 * Tells the person when the agent of a terminal attached in VS Code is done, blocked or has failed, and takes them
 * there — unless the person is at that terminal, the one in front of a window that has the focus: it shows it
 * itself. With the setting on, it is a notification of the operating system, shown by the notifier extension on
 * the computer the person is at, for the terminal in front of a window that has not the focus too; a click brings
 * VS Code to the front and opens the terminal. Without the setting, or when no notification of the operating system
 * could be shown, it is a notification of the window, closed by Dismiss, by its ×, or by its time running out, and
 * the terminal in front is told nothing there, whether or not the window has the focus. A terminal that is killed
 * is said to be closed, wherever the person is.
 */
export class TerminalNotifier implements vscode.Disposable {
	private readonly tracker: NoticeTracker;
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly watcher: HcWatcher,
		private readonly terminals: TerminalManager,
		private readonly log: (message: string) => void = () => {},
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

	/** The person clicked the notification of the operating system: to the terminal, and the window to the front. */
	followUp(address: string): void {
		const record = this.watcher.store.get(address);
		this.goTo(address, `${terminalLabel(record, address)} (${address})`);
		// VS Code's own command for that, not a public one: when it is gone, the terminal is opened all the same.
		void vscode.commands.executeCommand('workbench.action.focusWindow').then(undefined, () => {});
	}

	/**
	 * Tells of the change in an agent's status, unless the person is at that terminal: the one in front of a
	 * window that has the focus shows it itself. The one in front of a window that has not the focus is told
	 * as a notification of the operating system only, as any other terminal is: the person is not at the
	 * window then, and the window's own message would be of no use to them.
	 */
	private async tell(event: EventParams): Promise<void> {
		this.warnOfExit(event);
		const notice = this.tracker.changed(event);
		if (!notice || this.terminals.lookedAt(notice.address)) {
			return;
		}
		const { address, kind } = notice;
		const record = this.watcher.store.get(address);
		const subject = `${terminalLabel(record, address)} (${address})`;
		const said = record?.status?.msg;
		const parts = noticeParts(subject, kind, said);
		await this.raise({ subject, ...parts, message: noticeMessage(subject, kind, said), severity: kind === 'done' ? 'info' : 'warning', toTerminal: true }, address, !this.terminals.inFront(address));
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
		const subject = `${terminalLabel(record, address)} (${address})`;
		void this.raise({ subject, title: subject, body: `exited with code ${code}.`, message: exitedMessage(subject, code), severity: 'warning', toTerminal: false }, address);
	}

	/** A terminal attached in VS Code was killed. Its tab is gone, so this is said even to the person who was at it. */
	private closed(address: string): void {
		const subject = `${terminalLabel(this.watcher.store.get(address), address)} (${address})`;
		void this.raise({ subject, title: subject, body: 'was closed.', message: closedMessage(subject), severity: 'info', toTerminal: false }, address);
	}

	/** As a notification of the operating system when the setting is on and the notifier shows one; else as one of the window, unless `inWindow` says that the window is not to be told. Each telling is one line of the log, saying which it was and, when no notification was shown, why. */
	private async raise(telling: Telling, address: string, inWindow = true): Promise<void> {
		const outcome = !this.enabled() ? 'not shown: the setting is off' : await this.system(telling, address);
		const inTheWindow = outcome !== SHOWN && inWindow;
		this.log(`${telling.subject}: ${outcome}${inTheWindow ? '; window message' : ''}`);
		if (!inTheWindow) {
			return;
		}
		const show = telling.severity === 'info' ? vscode.window.showInformationMessage : vscode.window.showWarningMessage;
		const choice = telling.toTerminal ? await show(telling.message, GO_TO_TERMINAL, DISMISS) : await show(telling.message);
		if (choice === GO_TO_TERMINAL) {
			this.goTo(address, telling.subject);
		}
	}

	private enabled(): boolean {
		return vscode.workspace.getConfiguration('herdr-core-sidebar').get<boolean>('notifier.enable', true);
	}

	/** Whether the notifier extension showed it: `SHOWN` when it did, else why it did not. When there is none to answer, or it answers nothing, nothing was shown. */
	private async system(parts: NoticeParts, address: string): Promise<string> {
		try {
			const answer = await vscode.commands.executeCommand<{ shown?: boolean; error?: string }>(SHOW_COMMAND, { id: address, title: parts.title, body: parts.body });
			return answer?.shown === true ? SHOWN : `not shown: the notifier answered shown=false: ${answer?.error ?? 'nothing'}`;
		} catch (error) {
			return `not shown: ${error instanceof Error ? error.message : String(error)}`;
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

	/** The commands of the agent CLIs, as the setting lists them. */
	private agentCommands(): string[] {
		return vscode.workspace.getConfiguration('herdr-core-sidebar').get<string[]>('agentExecutables', []);
	}
}
