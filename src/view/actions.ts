import * as vscode from 'vscode';
import { homedir } from 'node:os';
import { findSpace, findTab, tabsOf, terminalsOf } from '../hc/document';
import type { LayoutEditor, Place } from '../hc/editor';
import { isRecord, type JsonRecord } from '../hc/types';
import type { FromWebviewMessage, MachineView, ViewState } from './protocol';

/** The messages that change the layout. */
export type ChangeMessage = Exclude<FromWebviewMessage, { type: 'open' | 'refresh' | 'theme' | 'ready' }>;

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
		}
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
		const terminals = tabs.reduce((sum, tab) => sum + terminalsOf(tab.root).length, 0);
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
