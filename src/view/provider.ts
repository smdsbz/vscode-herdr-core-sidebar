import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { parseHexColor } from '../hc/color';
import { caseModeFor } from '../hc/paths';
import type { TerminalManager } from '../terminal/manager';
import type { HcWatcher } from '../hc/watch';
import { buildGroups, type ScopeFolder } from './model';
import type { FromWebviewMessage, ThemeFacts, ToWebviewMessage, ViewState } from './protocol';

export const VIEW_ID = 'herdr-core-sidebar.terminals';
const SETTLE_MS = 100;

/** The sidebar list: one thumbnail per herdr-app tab, then the terminals without a place. */
export class TerminalsView implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | null = null;
	private timer: NodeJS.Timeout | undefined;
	private facts: ThemeFacts = { fg: null, bg: null, cursor: null };

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly watcher: HcWatcher,
		private readonly terminals: TerminalManager,
		private readonly log: (message: string) => void,
	) {}

	readonly theme = (): ThemeFacts => this.facts;

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		this.log(`view resolved (visible=${view.visible})`);
		view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist'), vscode.Uri.joinPath(this.extensionUri, 'media')] };
		view.webview.html = this.html(view.webview);
		view.webview.onDidReceiveMessage((message: FromWebviewMessage) => this.onMessage(message));
		view.onDidChangeVisibility(() => {
			this.log(`view visibility -> ${view.visible}`);
			if (view.visible) {
				this.push();
			}
		});
		this.push();
	}

	/** Recompute the list shortly: events arrive several times a second. */
	schedule(): void {
		if (this.timer) {
			return;
		}
		this.timer = setTimeout(() => {
			this.timer = undefined;
			this.push();
		}, SETTLE_MS);
	}

	/** Ask the webview for the colors its theme gives a terminal. */
	askTheme(): void {
		void this.view?.webview.postMessage({ type: 'theme' } satisfies ToWebviewMessage);
	}

	dispose(): void {
		if (this.timer) {
			clearTimeout(this.timer);
		}
		this.view = null;
	}

	private push(force = false): void {
		const view = this.view;
		if (!view || (!view.visible && !force)) {
			return;
		}
		const folders = scopeFolders();
		const state = this.watcher.state;
		const connection: ViewState['connection'] =
			state.kind === 'ready' ? { state: 'ready', detail: `hc ${state.version} · ${state.coreName}` } : state.kind === 'error' ? { state: 'error', detail: state.message } : { state: 'connecting', detail: '' };
		const scope = folders.map((folder) => basename(folder.path) || folder.path).join(', ');
		const stateView: ViewState = {
			connection,
			scope,
			groups: buildGroups({
				terminals: this.watcher.store.all(),
				layoutDocs: this.watcher.layoutDocs,
				machineOrder: this.watcher.machineOrder,
				folders,
				caseMode: caseModeFor(process.platform),
				open: this.terminals.openAddresses(),
				home: process.env.USERPROFILE || process.env.HOME || '',
			}),
		};
		void view.webview.postMessage({ type: 'state', state: stateView } satisfies ToWebviewMessage);
	}

	private onMessage(message: FromWebviewMessage): void {
		switch (message.type) {
			case 'open':
				this.terminals.open(message.address);
				break;
			case 'refresh':
				this.watcher.refresh();
				break;
			case 'ready':
				// The webview's script just started (or started again after being remounted): it has no list yet.
				this.push(true);
				break;
			case 'theme':
				{
					const facts = {
						fg: parseHexColor(message.facts?.fg) ?? null,
						bg: parseHexColor(message.facts?.bg) ?? null,
						cursor: parseHexColor(message.facts?.cursor) ?? null,
					};
					if (JSON.stringify(facts) !== JSON.stringify(this.facts)) {
						this.log(`terminal colors: fg=${facts.fg} bg=${facts.bg} cursor=${facts.cursor}`);
					}
					this.facts = facts;
					this.terminals.updateDisplay();
				}
				break;
		}
	}

	private html(webview: vscode.Webview): string {
		const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'view.js'));
		const style = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'view.css'));
		const nonce = randomBytes(16).toString('base64');
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="stylesheet" href="${style}">
</head>
<body>
	<div id="root"></div>
	<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
	}
}

/** The project's folders; none when no project is open. */
function scopeFolders(): ScopeFolder[] {
	return (vscode.workspace.workspaceFolders ?? []).map((folder) => {
		const path = folder.uri.fsPath;
		let real = path;
		try {
			real = realpathSync.native(path);
		} catch {
			// a folder that cannot be read now: its path is all we have
		}
		return { path, real };
	});
}
