import * as vscode from 'vscode';
import { homedir } from 'node:os';
import { findSpace, findTab, tabsOf, terminalsOf } from '../hc/document';
import type { LayoutEditor, Place } from '../hc/editor';
import { HcRpcError } from '../hc/connection';
import { InstallCancelledError } from '../hc/install';
import { addFailureOf } from '../hc/machines';
import { isRecord, machineOf, type JsonRecord, type MachineInfo } from '../hc/types';
import { asTyped } from '../terminal/notice';
import type { FromWebviewMessage, MachineView, ViewState } from './protocol';
import type { HcInstaller } from './installer';

/** What the sidebar asks of the added machines; `HcMachines` for real, a stand-in in tests. */
export interface MachineTools {
	/** The version of the hc this sidebar talks to, for what a modal says an install would copy. */
	readonly version: string;
	add(target: string): Promise<MachineInfo>;
	/** Copies hc to the machine and adds it, as `hc machine add --install` does. */
	installThere(target: string, token: vscode.CancellationToken): Promise<MachineInfo>;
	inTerminal(...args: string[]): void;
}

/** The messages that change the layout. */
export type ChangeMessage = Exclude<FromWebviewMessage, { type: 'open' | 'detach' | 'refresh' | 'theme' | 'ready' }>;

/**
 * What the sidebar's buttons and menus ask for. It asks first where the answer
 * matters, then makes the change: anything that ends more than the one terminal
 * it names is confirmed.
 */
export class SidebarActions {
	private busy = false;

	constructor(
		private readonly editor: LayoutEditor,
		private readonly layoutDocs: ReadonlyMap<string, unknown>,
		private readonly shown: () => ViewState | null,
		private readonly installer: HcInstaller,
		private readonly machines: MachineTools,
	) {}

	async run(message: ChangeMessage): Promise<void> {
		if (this.busy) {
			return;
		}
		this.busy = true;
		try {
			await this.perform(message);
		} catch (error) {
			void vscode.window.showErrorMessage(`herdr-core sidebar: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.busy = false;
		}
	}

	private async perform(message: ChangeMessage): Promise<void> {
		switch (message.type) {
			case 'newSpace':
				return this.newSpace(message.machine);
			case 'newTab':
				return this.newTab(message.place);
			case 'split':
				return this.editor.split(message.place, message.paneId, message.direction);
			case 'renameSpace':
				return this.rename('space', message.place);
			case 'renameTab':
				return this.rename('tab', message.place);
			case 'deleteTab':
				return this.deleteTab(message.place);
			case 'deleteSpace':
				return this.deleteSpace(message.place);
			case 'deleteTerminal':
				return this.deleteTerminal(message.address);
			case 'install':
				return this.installer.install();
			case 'addMachine':
				return this.addMachine();
			case 'loginMachine':
				return this.machines.inTerminal('machine', 'login', message.machine);
			case 'newLooseTerminal':
				return this.newLoose(message.machine, message.spaceId);
			case 'newAgentTerminal':
				return this.editor.createAgentTab(message);
			case 'moveToPane':
				return this.editor.moveToPane(message.address, message.place, message.paneId, message.direction);
			case 'swapWithPane':
				return this.editor.swapWithPane(message.address, message.place, message.paneId);
			case 'moveToTab':
				return this.editor.moveToTab(message.address, message.place);
			case 'moveToNewTab':
				return this.editor.moveToNewTab(message.address, message.machine, message.spaceId);
			case 'moveOutOfTab':
				return this.editor.moveOutOfTab(message.address);
			case 'setKeep':
				return this.editor.setKeep(message.address, message.keep);
			case 'pickTabToMoveTo':
				return this.pickTabFor(message.address);
			case 'moveTab':
				return this.editor.reorderTab({ machine: message.machine, spaceId: message.spaceId }, message.tabId, message.beforeTabId);
			case 'moveSpace':
				return this.editor.reorderSpace(message.machine, message.spaceId, message.beforeSpaceId);
		}
	}

	/**
	 * Adds a machine by the address ssh reaches it at. hc's answers decide what
	 * is offered next: to copy hc there when it lacks one, or the terminal where
	 * hc asks its questions, since ssh here must not wait for an answer.
	 */
	private async addMachine(): Promise<void> {
		const target = await vscode.window.showInputBox({
			title: 'Add a machine',
			prompt: 'How ssh reaches it: user@host, a Host from your SSH config, or host:port.',
			placeHolder: 'user@host',
			ignoreFocusOut: true,
		});
		const address = target?.trim();
		if (!address) {
			return;
		}
		let added: MachineInfo;
		try {
			added = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Adding ${asTyped(address)}…` }, () => this.machines.add(address));
		} catch (error) {
			this.tellOfFailedAdd(address, error);
			return;
		}
		void vscode.window.showInformationMessage(`Added ${added.name}.`);
	}

	/** What went wrong adding a machine decides what is offered: to install, or the terminal that asks. */
	private tellOfFailedAdd(address: string, error: unknown): void {
		const said = error instanceof Error ? error.message : String(error);
		switch (addFailureOf(error)) {
			case 'install':
				void this.offerInstall(address, error);
				return;
			case 'terminal':
				void vscode.window.showErrorMessage(`Could not add ${asTyped(address)}: ${said}`, 'Run in a terminal').then((chosen) => {
					if (chosen === 'Run in a terminal') {
						this.machines.inTerminal('machine', 'add', address);
					}
				});
				return;
			case 'told':
				void vscode.window.showErrorMessage(`Could not add ${asTyped(address)}: ${said}`);
				return;
		}
	}

	/** Asks about copying this hc to the machine, as hc's own `machine add --install` would; that adds the machine too. */
	private async offerInstall(address: string, error: unknown): Promise<void> {
		const fresh = error instanceof HcRpcError && error.kind === 'incompatible';
		const question = fresh ? `Update herdr-core on ${asTyped(address)}?` : `Install herdr-core on ${asTyped(address)}?`;
		const detail = fresh
			? `The hc there is too old to talk to. This hc (${this.machines.version}) is copied over ssh; its terminals keep running.`
			: `hc is not installed there. This hc (${this.machines.version}) is copied over ssh, and started there.`;
		const chosen = await vscode.window.showInformationMessage(question, { modal: true, detail }, fresh ? 'Update hc' : 'Install hc');
		if (chosen !== 'Install hc' && chosen !== 'Update hc') {
			return;
		}
		let added: MachineInfo;
		try {
			added = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Installing hc on ${asTyped(address)}…`, cancellable: true }, (_progress, token) =>
				this.machines.installThere(address, token),
			);
		} catch (cause) {
			// A cancellation is the person's own answer: nothing is told of it.
			if (cause instanceof InstallCancelledError) {
				return;
			}
			void vscode.window.showErrorMessage(`Could not install hc on ${asTyped(address)}: ${cause instanceof Error ? cause.message : String(cause)}`, 'Run in a terminal').then((run) => {
				if (run === 'Run in a terminal') {
					this.machines.inTerminal('machine', 'add', address);
				}
			});
			return;
		}
		void vscode.window.showInformationMessage(`Added ${added.name}.`);
	}

	/** A space starts with one terminal: in the project folder on this machine, elsewhere in that machine's home. */
	private async newSpace(machine: string | null): Promise<void> {
		const name = await vscode.window.showInputBox({
			title: `New space on ${machine ?? 'this computer'}`,
			prompt: 'Name of the new space. Leave it empty to name it after the folder its first terminal starts in.',
			placeHolder: 'Space name',
			ignoreFocusOut: true,
		});
		if (name === undefined) {
			return;
		}
		const folder = machine === null ? (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || homedir()) : '';
		await this.editor.createSpace({ machine, name: name.trim(), folder });
	}

	/** A tab starts with one terminal, in the folder of its space; no name leaves it called by its number. */
	private async newTab(place: Place): Promise<void> {
		const name = await vscode.window.showInputBox({
			title: `New tab in "${this.names(place).space}"`,
			prompt: 'Name of the new tab. Leave it empty to call it by its number.',
			placeHolder: 'Tab name',
			ignoreFocusOut: true,
		});
		if (name === undefined) {
			return;
		}
		await this.editor.createTab(place, name.trim());
	}

	/** A terminal of no tab: from a space’s menu it starts in the space’s folder and hangs under that space; from a machine’s, where a space of that machine starts. */
	private async newLoose(machine: string | null, spaceId: string | null): Promise<void> {
		let folder = '';
		if (spaceId !== null) {
			const doc = this.layoutDocs.get(machine ?? '');
			const space = isRecord(doc) ? findSpace(doc, spaceId) : null;
			folder = space && typeof space.folder === 'string' ? space.folder : '';
		} else if (machine === null) {
			folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || homedir();
		}
		await this.editor.createLoose({ machine, folder, spaceId });
	}

	/** Asks for the space and then the tab, and moves the terminal into it: the way without a mouse. */
	private async pickTabFor(address: string): Promise<void> {
		const machine = machineOf(address);
		const spaces = (this.shown()?.machines.find((candidate) => candidate.machine === machine)?.spaces ?? []).filter((space) => space.spaceId !== null);
		if (spaces.length === 0) {
			void vscode.window.showInformationMessage(`There is no space on ${machine ?? 'this computer'} to move the terminal into.`);
			return;
		}
		const space = await vscode.window.showQuickPick(
			spaces.map((candidate) => ({ label: candidate.title, description: `${candidate.tabs.length} tab${candidate.tabs.length === 1 ? '' : 's'}`, spaceId: candidate.spaceId as string, tabs: candidate.tabs.filter((tab) => tab.tabId !== null) })),
			{ title: 'Move the terminal into which space?' },
		);
		if (!space) {
			return;
		}
		const tab = await vscode.window.showQuickPick(
			[
				...space.tabs.map((candidate) => ({ label: candidate.title, tabId: candidate.tabId as string })),
				{ label: 'A new tab', tabId: null as string | null },
			],
			{ title: `Move the terminal into which tab of "${space.label}"?` },
		);
		if (!tab) {
			return;
		}
		if (tab.tabId === null) {
			await this.editor.moveToNewTab(address, machine, space.spaceId);
		} else {
			await this.editor.moveToTab(address, { machine, spaceId: space.spaceId, tabId: tab.tabId });
		}
	}

	private async rename(kind: 'space' | 'tab', place: Place): Promise<void> {
		const record = this.record(kind, place);
		if (!record) {
			throw new Error(`the ${kind} is gone`);
		}
		const name = await vscode.window.showInputBox({
			title: `Rename ${kind}`,
			prompt: kind === 'space' ? 'Leave it empty to name the space after where its first terminal is.' : 'Leave it empty to call the tab by its number.',
			value: typeof record.name === 'string' ? record.name : '',
			ignoreFocusOut: true,
		});
		if (name === undefined) {
			return;
		}
		if (kind === 'space') {
			await this.editor.renameSpace(place, name.trim());
		} else {
			await this.editor.renameTab(place, name.trim());
		}
	}

	private async deleteTab(place: Place): Promise<void> {
		const tab = this.record('tab', place);
		const space = this.record('space', place);
		if (!tab || !space) {
			throw new Error('the tab is gone');
		}
		const names = this.names(place);
		const last = tabsOf(space).length <= 1;
		const agreed = await this.confirm(
			last ? `Delete the tab "${names.tab}" and its space "${names.space}"?` : `Delete the tab "${names.tab}"?`,
			`Its ${ending(terminalsOf(tab.root).length, 'terminal')}${last ? ', and the space goes with its last tab' : ''}.`,
		);
		if (agreed) {
			await this.editor.deleteTab(place);
		}
	}

	private async deleteSpace(place: Place): Promise<void> {
		const space = this.record('space', place);
		if (!space) {
			throw new Error('the space is gone');
		}
		const tabs = tabsOf(space);
		const terminals = tabs.reduce((sum, tab) => sum + terminalsOf(tab.root).length, 0) + (place.spaceId === null ? [] : this.editor.looseTerminalsOf(place.machine, place.spaceId)).length;
		const agreed = await this.confirm(`Delete the space "${this.names(place).space}"?`, `Its ${counted(tabs.length, 'tab')} and ${ending(terminals, 'terminal')}.`);
		if (agreed) {
			await this.editor.deleteSpace(place);
		}
	}

	/** One terminal ends without asking, unless its tab or space goes with it. */
	private async deleteTerminal(address: string): Promise<void> {
		const closure = this.editor.closure(address);
		if (closure?.tab) {
			const place = this.placeOf(address);
			const names = place ? this.names(place) : { space: 'the space', tab: 'the tab' };
			const agreed = await this.confirm(
				closure.space ? `Delete the last terminal in the space "${names.space}"?` : `Delete the last terminal in the tab "${names.tab}"?`,
				closure.space ? 'Its tab is deleted with it, and the space with its last tab.' : 'The tab is deleted with it.',
			);
			if (!agreed) {
				return;
			}
		}
		await this.editor.deleteTerminal(address);
	}

	private async confirm(message: string, detail: string): Promise<boolean> {
		return (await vscode.window.showWarningMessage(message, { modal: true, detail }, 'Delete')) === 'Delete';
	}

	/** The tab and space a pane's terminal is in, as the list last showed them. */
	private placeOf(address: string): Place | null {
		const state = this.shown();
		if (!state) {
			return null;
		}
		for (const machine of state.machines) {
			for (const space of machine.spaces) {
				for (const tab of space.tabs) {
					if (tab.panes.some((pane) => pane.address === address) || tab.rows.some((row) => row.address === address)) {
						return { machine: machine.machine, spaceId: space.spaceId, tabId: tab.tabId };
					}
				}
			}
		}
		return null;
	}

	/** What the list calls a tab and its space, for messages; falls back to the layout. */
	private names(place: Place): { space: string; tab: string } {
		const state = this.shown();
		const machine: MachineView | undefined = state?.machines.find((candidate) => candidate.machine === place.machine);
		const space = machine?.spaces.find((candidate) => candidate.spaceId === place.spaceId && candidate.tabs.some((tab) => tab.tabId === place.tabId));
		const tab = space?.tabs.find((candidate) => candidate.tabId === place.tabId);
		const spaceRecord = this.record('space', place);
		return {
			space: space?.title ?? (typeof spaceRecord?.name === 'string' && spaceRecord.name ? spaceRecord.name : 'space'),
			tab: tab?.title ?? String(place.tabId ?? 'tab'),
		};
	}

	private record(kind: 'space' | 'tab', place: Place): JsonRecord | null {
		const doc = this.layoutDocs.get(place.machine ?? '');
		if (!isRecord(doc)) {
			return null;
		}
		if (kind === 'space') {
			return place.spaceId === null ? null : findSpace(doc, place.spaceId);
		}
		return place.tabId === null || place.tabId === undefined ? null : (findTab(doc, place.tabId)?.tab ?? null);
	}
}

/** "1 terminal ends", "3 terminals end". */
function ending(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? ' ends' : 's end'}`;
}

/** "1 tab", "2 tabs". */
function counted(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
