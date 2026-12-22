import * as vscode from 'vscode';
import type { TerminalManager } from './manager';
import { CLIPBOARD_COMMAND } from './notifier';
import { ClipboardFilesAnswer, PasteDecision, needsRelay, normalizeFiles, pasteDecision, pathLikeText } from './paste';

/** The context key of the keybinding: the terminal in front is one of the sidebar's, and its program runs where the clipboard is not. */
export const RELAY_CONTEXT = 'herdr-core-sidebar.relayPaste';

/** What VS Code's own paste is called: what a terminal of the clipboard's machine gets, as it is. */
const OWN_PASTE = 'workbench.action.terminal.paste';

/** How long the notifier's helper may take about the shell clipboard before the paste goes on without it. */
const CLIPBOARD_WAIT_MS = 5_000;

/** What the view reads off the clipboard: each image by its MIME type and its bytes in base64. */
export interface ClipboardImage {
	mime: string;
	data: string;
}

/**
 * Takes a paste pressed in a terminal of the sidebar whose program runs on another machine than the
 * clipboard is on. Text goes as VS Code's own paste sends it — unless it is lines of local paths, which
 * is what "copy as path" writes, and the shell clipboard really holds those files. An image is read by
 * the view, asked of the person, written beside the program and pasted as its path. Files are read by
 * the notifier's helper, asked of the person, sent beside the program and pasted as their paths; when
 * the helper cannot read them, the person is told and VS Code's own paste goes on. A terminal of this
 * machine in a local window is left to VS Code alone: the keybinding is not on there.
 */
export class PasteRelay implements vscode.Disposable {
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly terminals: TerminalManager,
		private readonly view: { readClipboard(): Promise<ClipboardImage[]> },
		private readonly log: (message: string) => void,
	) {
		this.disposables = [vscode.window.onDidChangeActiveTerminal(() => this.arm())];
		this.arm();
	}

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	/** What the keybinding and the Command Palette run. */
	async paste(): Promise<void> {
		const address = this.terminals.front();
		if (address === null) {
			await vscode.commands.executeCommand(OWN_PASTE);
			return;
		}
		const text = await vscode.env.clipboard.readText();
		if (!text) {
			this.log(`paste into ${address}: no text, the view reads the clipboard`);
			const images = await this.view.readClipboard();
			this.terminals.show(address);
			if (images.length > 0) {
				await this.deliverImages(address, images);
				return;
			}
		} else if (!pathLikeText(text)) {
			this.log(`paste into ${address}: text, as VS Code pastes it`);
			await vscode.commands.executeCommand(OWN_PASTE);
			return;
		}
		const decision = pasteDecision(text, await this.filesOf(address));
		if (decision.kind === 'files') {
			await this.deliverFiles(address, decision);
			return;
		}
		if (decision.warning) {
			this.log(`paste into ${address}: ${decision.warning}`);
			void vscode.window.showWarningMessage(`${decision.warning}; VS Code pastes instead`);
		} else {
			this.log(`paste into ${address}: as VS Code pastes it`);
		}
		await vscode.commands.executeCommand(OWN_PASTE);
		if (!text) {
			this.terminals.show(address);
		}
	}

	/** The keybinding is on only where a paste needs relaying. */
	private arm(): void {
		const address = this.terminals.front();
		void vscode.commands.executeCommand('setContext', RELAY_CONTEXT, address !== null && needsRelay(address, vscode.env.remoteName));
	}

	/** The image flow of the image paste, with the failure said to the person and to the log. */
	private async deliverImages(address: string, images: readonly ClipboardImage[]): Promise<void> {
		try {
			await this.terminals.pasteImages(address, images);
		} catch (error) {
			this.warn(address, `could not copy the image to ${address}`, error);
		}
	}

	/** The files flow: asked of the person, sent beside the terminal and pasted as their paths, with the failure said. */
	private async deliverFiles(address: string, decision: Extract<PasteDecision, { kind: 'files' }>): Promise<void> {
		this.log(`paste into ${address}: ${decision.files.length} file(s) on the clipboard, ${decision.dirs} folder(s) beside them`);
		try {
			await this.terminals.pasteFiles(address, decision.files, decision.dirs);
		} catch (error) {
			this.warn(address, `could not deliver the clipboard's files to ${address}`, error);
		}
	}

	/** What the notifier's helper says about the shell clipboard, or the reason it said nothing in time. */
	private async filesOf(address: string): Promise<ClipboardFilesAnswer> {
		let giveUp: NodeJS.Timeout | undefined;
		const answer = await Promise.race([
			vscode.commands.executeCommand<unknown>(CLIPBOARD_COMMAND).then(
				(value) => normalizeFiles(value),
				(error: unknown) => ({ files: [], dirs: 0, error: error instanceof Error ? error.message : String(error) }),
			),
			new Promise<ClipboardFilesAnswer>((resolve) => (giveUp = setTimeout(() => resolve({ files: [], dirs: 0, error: 'the notifier did not answer in time' }), CLIPBOARD_WAIT_MS))),
		]);
		clearTimeout(giveUp);
		this.log(`paste into ${address}: the clipboard helper said ${answer.files.length} file(s), ${answer.dirs} folder(s)${answer.error ? `, ${answer.error}` : ''}`);
		return answer;
	}

	/** A failed delivery is said to the person and to the log; nothing of it stays silent. */
	private warn(address: string, what: string, error: unknown): void {
		const why = error instanceof Error ? error.message : String(error);
		this.log(`paste into ${address}: ${why}`);
		void vscode.window.showWarningMessage(`${what}: ${why}`);
		this.terminals.show(address);
	}
}
