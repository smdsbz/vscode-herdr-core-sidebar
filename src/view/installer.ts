import * as vscode from 'vscode';
import { installCommand, InstallCancelledError, runInstaller } from '../hc/install';

/** How the installer is run; `runInstaller` for real, a fake in tests. */
export type RunInstaller = typeof runInstaller;

/**
 * The one-click install of herdr-core, for the machine the extension host runs
 * on. It runs the official installer script with a progress notice, and the
 * sidebar reconnects by itself once it is done. A failure is thrown to the
 * caller, which tells the person; a cancellation is not a failure and is told
 * of by nobody.
 */
export class HcInstaller {
	private busyNow = false;
	private readonly changeEmitter = new vscode.EventEmitter<void>();

	/** Whether an install is running now: the sidebar's button is disabled then. */
	get busy(): boolean {
		return this.busyNow;
	}

	readonly onDidChange = this.changeEmitter.event;

	constructor(
		private readonly after: () => void,
		private readonly log: (message: string) => void,
		private readonly run: RunInstaller = runInstaller,
	) {}

	dispose(): void {
		this.changeEmitter.dispose();
	}

	/** Runs the installer and, when it succeeded, reconnects the sidebar; resolves when the install is over. */
	async install(): Promise<void> {
		if (this.busyNow) {
			return;
		}
		this.busyNow = true;
		this.changeEmitter.fire();
		try {
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: 'Installing herdr-core (hc)…', cancellable: true },
				(_progress, token) => this.run(installCommand(), token, { line: (text) => this.log(`installer: ${text}`) }),
			);
		} catch (error) {
			// A cancellation is the person's own answer: nothing is told of it, and nothing is reconnected.
			if (!(error instanceof InstallCancelledError)) {
				throw error;
			}
			return;
		} finally {
			this.busyNow = false;
			this.changeEmitter.fire();
		}
		this.after();
		void vscode.window.showInformationMessage('herdr-core (hc) is installed.');
	}
}
