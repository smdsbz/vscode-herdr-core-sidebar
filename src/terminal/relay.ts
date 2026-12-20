import * as vscode from 'vscode';
import type { TerminalManager } from './manager';
import { needsRelay } from './paste';

/** The context key of the keybinding: the terminal in front is one of the sidebar's, and its program runs where the clipboard is not. */
export const RELAY_CONTEXT = 'herdr-core-sidebar.relayPaste';

/** What VS Code's own paste is called: what a terminal of the clipboard's machine gets, as it is. */
const OWN_PASTE = 'workbench.action.terminal.paste';

/** What the view reads off the clipboard: each image by its MIME type and its bytes in base64. */
export interface ClipboardImage {
	mime: string;
	data: string;
}

/**
 * Takes a paste pressed in a terminal of the sidebar whose program runs on another machine than the
 * clipboard is on. Text goes as VS Code's own paste sends it; an image is read by the view, asked of
 * the person, written beside the program and pasted as its path. A terminal of this machine in a local
 * window is left to VS Code alone: the keybinding is not on there.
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
		if (text) {
			this.log(`paste into ${address}: text, as VS Code pastes it`);
			await vscode.commands.executeCommand(OWN_PASTE);
			return;
		}
		this.log(`paste into ${address}: no text, the view reads the clipboard`);
		const images = await this.view.readClipboard();
		this.terminals.show(address);
		if (images.length === 0) {
			this.log(`paste into ${address}: no image either, as VS Code pastes it`);
			await vscode.commands.executeCommand(OWN_PASTE);
			return;
		}
		try {
			await this.terminals.pasteImages(address, images);
		} catch (error) {
			this.log(`paste into ${address}: ${error instanceof Error ? error.message : String(error)}`);
			void vscode.window.showWarningMessage(`could not copy the image to ${address}: ${error instanceof Error ? error.message : String(error)}`);
			this.terminals.show(address);
		}
	}

	/** The keybinding is on only where a paste needs relaying. */
	private arm(): void {
		const address = this.terminals.front();
		void vscode.commands.executeCommand('setContext', RELAY_CONTEXT, address !== null && needsRelay(address, vscode.env.remoteName));
	}
}
