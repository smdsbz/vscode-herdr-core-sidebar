import * as vscode from 'vscode';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { parseHexColor } from '../hc/color';
import { caseModeFor, homeFolder } from '../hc/paths';
import type { LayoutEditor } from '../hc/editor';
import type { TerminalManager } from '../terminal/manager';
import type { HcWatcher } from '../hc/watch';
import { SidebarActions, type MachineTools } from './actions';
import { buildMachines, projectLine, type ScopeFolder } from './model';
import { OverviewPoller } from './overview';
import type { HcInstaller } from './installer';
import type { FromWebviewMessage, ThemeFacts, ToWebviewMessage, ViewState } from './protocol';

export const VIEW_ID = 'herdr-core-sidebar.terminals';
const SETTLE_MS = 100;
/** How long the view may take to answer what the clipboard holds; past it, nothing is relayed. */
const CLIPBOARD_TIMEOUT_MS = 5000;

/** The sidebar list: machines, their spaces with tabs as thumbnails, then terminals without a place. */
export class TerminalsView implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | null = null;
	private timer: NodeJS.Timeout | undefined;
	private last: ViewState | null = null;
	private readonly actions: SidebarActions;
	private readonly overviews: OverviewPoller;
	private clipboardRead: Promise<{ mime: string; data: string }[]> | null = null;
	private clipboardDone: ((images: { mime: string; data: string }[]) => void) | null = null;
	private clipboardTimer: NodeJS.Timeout | undefined;
	private webviewReady: Promise<void> = Promise.resolve();
	private toldReady: (() => void) | null = null;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly watcher: HcWatcher,
		private readonly terminals: TerminalManager,
		editor: LayoutEditor,
		private readonly theme: { facts: ThemeFacts },
		private readonly installer: HcInstaller,
		machines: MachineTools,
		private readonly log: (message: string) => void,
	) {
		this.actions = new SidebarActions(editor, watcher.layoutDocs, () => this.last, installer, machines);
		this.overviews = new OverviewPoller(
			watcher,
			(message) => {
				void this.view?.webview.postMessage(message);
				// 概览可能在首次 state 之前到达：补一次 state，webview 才会画
				this.schedule();
			},
			() => this.view?.visible ?? false,
			(message) => this.log(message),
		);
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		this.webviewReady = new Promise((resolve) => (this.toldReady = resolve));
		this.log(`view resolved (visible=${view.visible})`);
		view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist'), vscode.Uri.joinPath(this.extensionUri, 'media')] };
		view.webview.html = this.html(view.webview);
		view.webview.onDidReceiveMessage((message: FromWebviewMessage) => this.onMessage(message));
		view.onDidChangeVisibility(() => {
			this.log(`view visibility -> ${view.visible}`);
			if (view.visible) {
				// The webview is kept while the view is hidden: told it was opened again, it starts over as a remount once made it.
				void view.webview.postMessage({ type: 'opened' } satisfies ToWebviewMessage);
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

	/**
	 * The images on the clipboard, read by the webview, which is where the clipboard is: a remote
	 * extension host cannot read them. The view takes the focus for the read, as the clipboard API
	 * requires a focused document; the caller gives the focus back.
	 */
	async readClipboard(): Promise<{ mime: string; data: string }[]> {
		if (this.clipboardRead) {
			return this.clipboardRead;
		}
		if (!this.view) {
			// Never shown since the extension started: showing the view is what resolves it.
			await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
		}
		await this.webviewReady;
		const view = this.view;
		if (!view) {
			return [];
		}
		view.show(false);
		this.clipboardRead = new Promise((resolve) => {
			this.clipboardDone = resolve;
			this.clipboardTimer = setTimeout(() => this.finishClipboard([]), CLIPBOARD_TIMEOUT_MS);
			void view.webview.postMessage({ type: 'readClipboard' } satisfies ToWebviewMessage).then(undefined, () => this.finishClipboard([]));
		});
		return this.clipboardRead;
	}

	/** What the view-title button asks for: the sidebar asks for the address. */
	addMachine(): void {
		void this.actions.run({ type: 'addMachine' });
	}

	dispose(): void {
		if (this.timer) {
			clearTimeout(this.timer);
		}
		this.finishClipboard([]);
		this.overviews.dispose();
		this.view = null;
		this.last = null;
	}

	private push(force = false): void {
		const view = this.view;
		if (!view || (!view.visible && !force)) {
			return;
		}
		const folders = scopeFolders();
		const state = this.watcher.state;
		const connection: ViewState['connection'] = {
			...this.connectionOf(state),
			installing: this.installer.busy,
		};
		const agents = agentCommands();
		const stateView: ViewState = {
			connection,
scope: projectLine(folders),
reduceMotion: reduceMotion(),
			agents,
			machines: buildMachines({
				terminals: this.watcher.store.all(),
				layoutDocs: this.watcher.layoutDocs,
				machines: this.watcher.machines,
				connected: state.kind === 'ready',
				folders,
				caseMode: caseModeFor(process.platform),
				open: this.terminals.openAddresses(),
				home: homeFolder(),
				agents,
				seen: (t) => this.terminals.seen.of(t),
			}),
		};
		this.last = stateView;
		this.log(`state pushed: ${Buffer.byteLength(JSON.stringify(stateView))} bytes`);
		void view.webview.postMessage({ type: 'state', state: stateView } satisfies ToWebviewMessage);
	}

	private connectionOf(state: HcWatcher['state']): ViewState['connection'] {
		if (state.kind === 'ready') {
			return { state: 'ready', detail: `hc ${state.version} · ${state.coreName}` };
		}
		if (state.kind === 'error') {
			return { state: 'error', detail: state.message, ...(state.missing ? { missing: true } : {}) };
		}
		return { state: 'connecting', detail: '' };
	}

	private onMessage(message: FromWebviewMessage): void {
		switch (message.type) {
			case 'open':
				this.terminals.open(message.address);
				break;
			case 'detach':
				this.terminals.detach(message.address);
				break;
			case 'refresh':
				this.watcher.refresh();
				break;
			case 'watchOverviews':
				this.overviews.watch(message.addresses);
				break;
			case 'ready':
				// The webview's script just started (or started again after being remounted): it has no list yet.
				this.log('webview ready');
				this.push(true);
				this.toldReady?.();
				this.toldReady = null;
				break;
			case 'clipboardImages':
				this.finishClipboard(message.images);
				break;
			case 'theme':
				{
					const facts = {
						fg: parseHexColor(message.facts?.fg) ?? null,
						bg: parseHexColor(message.facts?.bg) ?? null,
						cursor: parseHexColor(message.facts?.cursor) ?? null,
					};
					if (JSON.stringify(facts) !== JSON.stringify(this.theme.facts)) {
						this.log(`terminal colors: fg=${facts.fg} bg=${facts.bg} cursor=${facts.cursor}`);
					}
					this.theme.facts = facts;
					this.terminals.updateDisplay();
				}
				break;
			default:
				void this.actions.run(message);
		}
	}

	/** Ends the read in progress with what came, once. */
	private finishClipboard(images: { mime: string; data: string }[]): void {
		if (this.clipboardTimer) {
			clearTimeout(this.clipboardTimer);
			this.clipboardTimer = undefined;
		}
		const done = this.clipboardDone;
		this.clipboardDone = null;
		this.clipboardRead = null;
		done?.(images);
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

/** The commands of the agent CLIs, as the setting lists them. */
function agentCommands(): string[] {
	return vscode.workspace.getConfiguration('herdr-core-sidebar').get<string[]>('agentExecutables', []);
}

/** Whether VS Code reduces motion: `on` always, `auto` as the system says, `off` never. */
function reduceMotion(): ViewState['reduceMotion'] {
	return vscode.workspace.getConfiguration('workbench').get<ViewState['reduceMotion']>('reduceMotion', 'auto');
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
