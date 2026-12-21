import * as vscode from 'vscode';
import { LayoutEditor } from './hc/editor';
import { HcWatcher } from './hc/watch';
import { terminalDisplay } from './terminal/display';
import { TerminalManager } from './terminal/manager';
import { TerminalNotifier, FOLLOW_COMMAND } from './terminal/notifier';
import { PasteRelay } from './terminal/relay';
import { HcInstaller } from './view/installer';
import { HcMachines } from './view/machines';
import type { ThemeFacts } from './view/protocol';
import { TerminalsView, VIEW_ID } from './view/provider';

export function activate(context: vscode.ExtensionContext): void {
	const output = vscode.window.createOutputChannel('herdr-core sidebar');
	const log = (message: string): void => output.appendLine(`${new Date().toISOString()} ${message}`);
	const theme: { facts: ThemeFacts } = { facts: { fg: null, bg: null, cursor: null } };
	const display = () => terminalDisplay(theme.facts);
	const watcher = new HcWatcher(log);
	const manager = new TerminalManager(watcher, display, log);
	const notifier = new TerminalNotifier(watcher, manager, log);
	const editor = new LayoutEditor(watcher, display, log);
	const machines = new HcMachines(watcher);
	const installer = new HcInstaller(() => watcher.refresh(), log);
	const view = new TerminalsView(context.extensionUri, watcher, manager, editor, theme, installer, machines, log);
	const relay = new PasteRelay(manager, view, log);

	context.subscriptions.push(
		output,
		watcher,
		manager,
		notifier,
		editor,
		machines,
		installer,
		relay,
		// Kept while hidden, which costs memory: opened again, the list is there at once instead of after a remount.
		vscode.window.registerWebviewViewProvider(VIEW_ID, view, { webviewOptions: { retainContextWhenHidden: true } }),
		vscode.commands.registerCommand('herdr-core-sidebar.refresh', () => watcher.refresh()),
		vscode.commands.registerCommand('herdr-core-sidebar.addMachine', () => view.addMachine()),
		// What clicking a row does, by address. Not in the Command Palette: it takes the address.
		vscode.commands.registerCommand('herdr-core-sidebar.openTerminal', (address: string) => manager.open(address)),
		// What the notifier extension runs when the person clicks a notification of the operating system.
		vscode.commands.registerCommand(FOLLOW_COMMAND, (address: string) => notifier.followUp(address)),
		// What the terminal's paste keys run where a paste needs relaying; in the palette only then.
		vscode.commands.registerCommand('herdr-core-sidebar.paste', () => relay.paste()),
		watcher.onDidChange(() => view.schedule()),
		watcher.onDidChangeState(() => view.schedule()),
		installer.onDidChange(() => view.schedule()),
		vscode.workspace.onDidChangeWorkspaceFolders(() => view.schedule()),
		vscode.window.onDidChangeActiveColorTheme(() => view.askTheme()),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('herdr-core-sidebar.executable')) {
				watcher.refresh();
			}
			// What a line shows by itself: the agent its terminal runs, and whether the disc of a working turn turns.
			if (event.affectsConfiguration('herdr-core-sidebar.agentExecutables') || event.affectsConfiguration('workbench.reduceMotion')) {
				view.schedule();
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
