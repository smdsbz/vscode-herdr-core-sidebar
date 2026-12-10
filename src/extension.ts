import * as vscode from 'vscode';
import { HcWatcher } from './hc/watch';
import { terminalDisplay } from './terminal/display';
import { TerminalManager } from './terminal/manager';
import { TerminalsView, VIEW_ID } from './view/provider';

export function activate(context: vscode.ExtensionContext): void {
	const output = vscode.window.createOutputChannel('herdr-core sidebar');
	const log = (message: string): void => output.appendLine(`${new Date().toISOString()} ${message}`);
	const watcher = new HcWatcher(log);
	const manager: TerminalManager = new TerminalManager(watcher, () => terminalDisplay(view.theme()));
	const view: TerminalsView = new TerminalsView(context.extensionUri, watcher, manager, log);

	context.subscriptions.push(
		output,
		watcher,
		manager,
		vscode.window.registerWebviewViewProvider(VIEW_ID, view),
		vscode.commands.registerCommand('herdr-core-sidebar.refresh', () => watcher.refresh()),
		watcher.onDidChange(() => view.schedule()),
		watcher.onDidChangeState(() => view.schedule()),
		vscode.workspace.onDidChangeWorkspaceFolders(() => view.schedule()),
		vscode.window.onDidChangeActiveColorTheme(() => view.askTheme()),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('herdr-core-sidebar.executable')) {
				watcher.refresh();
			}
			if (
				event.affectsConfiguration('terminal.integrated.foreground') ||
				event.affectsConfiguration('terminal.integrated.background') ||
				event.affectsConfiguration('terminal.integrated.cursorForeground') ||
				event.affectsConfiguration('terminal.integrated.fontSize') ||
				event.affectsConfiguration('terminal.integrated.lineHeight') ||
				event.affectsConfiguration('terminal.integrated.letterSpacing')
			) {
				manager.updateDisplay();
			}
		}),
	);
	watcher.start();
}
