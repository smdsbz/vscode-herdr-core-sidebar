import * as vscode from 'vscode';
import { Buffer } from 'node:buffer';
import { homedir } from 'node:os';
import { HcRpcError, type Display } from './connection';
import { addSpace, addTab, findPane, findPaneOfTerminal, findSpace, findTab, freshId, lastPaneOf, moveSpace, moveTab, newSpace, newTab, paneBlock, paneCount, removePane, removeSpace, removeTab, spacesOf, splitPane, swapPanes, tabsOf, terminalOf, terminalsOf } from './document';
import { folderName } from './paths';
import { isRecord, LAYOUT_DOC, SPACE_LABEL, TAB_LABEL, WHERE_LABEL, currentFolder, machineOf, type JsonRecord, type Terminal } from './types';
import type { HcWatcher } from './watch';

/** Where a change is made: a tab of a space on a machine. The machine is null for this one. */
export interface Place {
	machine: string | null;
	spaceId: string | null;
	tabId?: string | null;
}

/** What closing a pane takes with it. */
export interface Closure {
	/** Its tab closes: the pane was its last one. */
	tab: boolean;
	/** Its space closes: that was the space's last tab. */
	space: boolean;
}

/** How often to read again when another client wrote the layout first. */
const MAX_ATTEMPTS = 4;

/**
 * Changes to the layout herdr-app keeps in hc: spaces, tabs and panes, made the
 * way herdr-app makes them. Each change starts the terminal first, then puts it
 * in the machine's document; a terminal it could not place is ended again.
 */
export class LayoutEditor {
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly watcher: HcWatcher,
		private readonly display: () => Display,
		private readonly log: (message: string) => void,
	) {
		// A terminal that ends leaves the layout with its pane; the layouts are read against the terminal table anew.
		this.disposables = [
			watcher.onTerminalEvent((event) => {
				if ((event.type === 'finished' || event.type === 'removed') && event.terminal) {
					void this.retire(event.terminal);
				}
			}),
			watcher.onDidSettleDocs((machines) => {
				void this.reconcile(machines);
			}),
		];
	}

	/** Ends what this editor watches for. */
	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	/** What closing the pane that shows this terminal takes with it; null when no layout gives it a pane. */
	closure(address: string): Closure | null {
		const machine = machineOf(address);
		const found = findPaneOfTerminal(this.cached(machine), local(address, machine));
		if (!found) {
			return null;
		}
		const last = paneCount(found.tab.root) <= 1;
		return { tab: last, space: last && tabsOf(found.space).length <= 1 };
	}

	/** A space with one tab and one terminal, as herdr-app's New space makes it. */
	async createSpace(options: { machine: string | null; name: string; folder: string }): Promise<void> {
		const spaceId = freshId('sp');
		const tabId = freshId('tb');
		const paneId = freshId('p');
		const launched = await this.launch(options.machine, spaceId, tabId, options.folder);
		try {
			await this.update(options.machine, (doc) => {
				if (findSpace(doc, spaceId)) {
					return;
				}
				addSpace(doc, newSpace(spaceId, options.name, launched.cwd, newTab(tabId, '', paneId, local(launched.address, options.machine))));
			});
			const title = options.name || (await this.placeName(launched.cwd, options.machine));
			await this.setWhere(launched.address, `${title} / 1`);
		} catch (error) {
			void this.end([launched.address]);
			throw error;
		}
	}

	/** A tab with one terminal, added last in its space; no name leaves it called by its number. */
	async createTab(place: Place, name: string): Promise<void> {
		if (!place.spaceId) {
			throw new Error('the layout gives this space no id');
		}
		const space = findSpace(this.cached(place.machine), place.spaceId);
		if (!space) {
			throw new Error('the space is gone');
		}
		const tabId = freshId('tb');
		const paneId = freshId('p');
		const launched = await this.launch(place.machine, place.spaceId, tabId, text(space.folder));
		try {
			await this.update(place.machine, (doc) => {
				const current = findSpace(doc, place.spaceId as string);
				if (!current) {
					throw new Error('the space is gone');
				}
				addTab(current, newTab(tabId, name, paneId, local(launched.address, place.machine)));
			});
			await this.writeWhere(place.machine);
		} catch (error) {
			void this.end([launched.address]);
			throw error;
		}
	}

/**
 * A terminal of no tab, started as `hc run` starts one: no `keep` and no pane of the layout yet, so it is a
 * line of its machine. From a space's menu it also carries that space's `herdr.space` label — the one
 * herdr-app reads — so the sidebar lists it under the space meanwhile, and where herdr-app runs it grows
 * into a new tab at the end of that space. Says its address.
 */
async createLoose(options: { machine: string | null; folder: string; spaceId?: string | null }): Promise<string> {
		const result = await this.watcher.call<{ address?: string }>('terminal.run', {
			argv: [],
cwd: options.folder || null,
			labels: { 'herdr.seen': '0', ...(options.spaceId ? { [SPACE_LABEL]: options.spaceId } : {}) },
			no_parent: true,
			display: this.display(),
			...onOf(options.machine),
		});
		if (!result.address) {
			throw new Error('hc started no terminal');
		}
		return result.address;
	}

	/**
	 * A tab with one terminal that runs an agent CLI, added last in its space, as herdr-app’s plus menu
	 * places one. The terminal starts with no labels of the layout and with `keep`, and its pane is written
	 * into the document before its labels are, so no moment is left in which herdr-app would adopt a
	 * labelled terminal that has no pane into a tab of its own.
	 */
	async createAgentTab(options: { machine: string | null; spaceId: string; command: string }): Promise<void> {
		const space = findSpace(this.cached(options.machine), options.spaceId);
		if (!space) {
			throw new Error('the space is gone');
		}
		const tabId = freshId('tb');
		const paneId = freshId('p');
		const result = await this.watcher.call<{ address?: string }>('terminal.run', {
			argv: [options.command],
			cwd: text(space.folder) || null,
			labels: { 'herdr.seen': '0' },
			keep: true,
			no_parent: true,
			display: this.display(),
			...onOf(options.machine),
		});
		const address = result.address;
		if (!address) {
			throw new Error('hc started no terminal');
		}
		try {
			await this.update(options.machine, (doc) => {
				const current = findSpace(doc, options.spaceId);
				if (!current) {
					throw new Error('the space is gone');
				}
				addTab(current, newTab(tabId, '', paneId, local(address, options.machine)));
			});
			await this.enterTab(address, options.machine, { machine: options.machine, spaceId: options.spaceId, tabId });
		} catch (error) {
			void this.end([address]);
			throw error;
		}
	}

	/**
	 * Moves the terminal beside the pane: its own pane, when it has one, leaves the layout, and a new pane
	 * with the terminal takes half of the target, to its left, right, above or below. The document is
	 * written before the labels, the order that leaves no moment in which herdr-app would adopt the
	 * terminal into a tab of its old labels: while both are in flight it is in a pane already.
	 */
	async moveToPane(address: string, place: Place, paneId: string, direction: 'left' | 'right' | 'up' | 'down'): Promise<void> {
		const machine = this.sameMachine(address, place.machine);
		const bare = local(address, machine);
		await this.update(machine, (doc) => {
			this.takeOutOf(doc, bare);
			const tab = findTab(doc, place.tabId as string)?.tab;
			if (!tab) {
				throw new Error('the tab is gone');
			}
			const along = direction === 'left' || direction === 'right' ? 'row' : 'column';
			const before = direction === 'left' || direction === 'up';
			if (!splitPane(tab, paneId, along, paneBlock(freshId('p'), bare), freshId('s'), before)) {
				throw new Error('the pane to move beside is gone');
			}
		});
		await this.enterTab(address, machine, place);
	}

	/** Moves the terminal into the tab, beside its last pane, as herdr-app places a terminal it adopts into a tab. */
	async moveToTab(address: string, place: Place): Promise<void> {
		const machine = this.sameMachine(address, place.machine);
		const bare = local(address, machine);
		await this.update(machine, (doc) => {
			this.takeOutOf(doc, bare);
			const tab = findTab(doc, place.tabId as string)?.tab;
			if (!tab) {
				throw new Error('the tab is gone');
			}
			const last = lastPaneOf(tab.root);
			const pane = paneBlock(freshId('p'), bare);
			if (last && typeof last.id === 'string') {
				if (!splitPane(tab, last.id, 'row', pane, freshId('s'))) {
					throw new Error('the tab has no pane to sit beside');
				}
				return;
			}
			tab.root = { id: typeof tab.id === 'string' && tab.id ? tab.id : freshId('s'), type: 'row', children: [pane] };
		});
		await this.enterTab(address, machine, place);
	}

	/** Moves the terminal into a new tab at the end of the space. */
	async moveToNewTab(address: string, machine: string | null, spaceId: string): Promise<void> {
		this.sameMachine(address, machine);
		const bare = local(address, machine);
		const tabId = freshId('tb');
		await this.update(machine, (doc) => {
			this.takeOutOf(doc, bare);
			const space = findSpace(doc, spaceId);
			if (!space) {
				throw new Error('the space is gone');
			}
			addTab(space, newTab(tabId, '', freshId('p'), bare));
		});
		await this.enterTab(address, machine, { machine, spaceId, tabId });
	}

	/** Exchanges the places of two terminals of one tab: the panes stay where and as large as they are. */
	async swapWithPane(address: string, place: Place, paneId: string): Promise<void> {
		const machine = this.sameMachine(address, place.machine);
		const bare = local(address, machine);
		await this.update(machine, (doc) => {
			const mine = findPaneOfTerminal(doc, bare);
			if (!mine || typeof mine.node.id !== 'string' || !swapPanes(doc, mine.node.id, paneId)) {
				throw new Error('the pane to swap with is gone');
			}
		});
	}

	/**
 * Takes the terminal out of its tab: its tab label and `keep` go first, so nothing adopts it back while its
 * pane is still in the document, then the pane leaves, its tab and space going when they are left empty.
 * Its space label stays: the terminal is a line under that space again, sorted by when it was made.
 */
async moveOutOfTab(address: string): Promise<void> {
		const machine = machineOf(address);
		await this.watcher.call('terminal.label', { terminal: address, labels: { [TAB_LABEL]: '', [WHERE_LABEL]: '' } });
		await this.watcher.call('terminal.keep', { terminal: address, keep: false });
		await this.update(machine, (doc) => {
			this.takeOutOf(doc, local(address, machine));
		});
		await this.writeWhere(machine);
	}

	/**
	 * Turns hc's keep for this terminal: a kept one is brought back after a loss,
	 * and taking keep from one that was lost and waits for recovery ends it. Where
	 * the terminal sits decides the rest, as herdr-app's Keep and Park do: a move
	 * into a tab keeps, a move out or a detach lets it go.
	 */
	async setKeep(address: string, keep: boolean): Promise<void> {
		await this.watcher.call('terminal.keep', { terminal: address, keep });
	}

	/** Moves the tab within its space: in front of the named tab, or to the end when null. */
	async reorderTab(place: { machine: string | null; spaceId: string }, tabId: string, beforeTabId: string | null): Promise<void> {
		await this.update(place.machine, (doc) => {
			const space = findSpace(doc, place.spaceId);
			if (!space) {
				throw new Error('the space is gone');
			}
			moveTab(space, tabId, beforeTabId);
		});
		await this.writeWhere(place.machine);
	}

	/** Moves the space within its machine: in front of the named space, or to the end when null. */
	async reorderSpace(machine: string | null, spaceId: string, beforeSpaceId: string | null): Promise<void> {
		await this.update(machine, (doc) => {
			moveSpace(doc, spaceId, beforeSpaceId);
		});
	}

	/** A move keeps a terminal on its own machine: a pane of another machine’s tab is never made. */
	private sameMachine(address: string, machine: string | null): string | null {
		if (machineOf(address) !== machine) {
			throw new Error(`a terminal stays on its own machine: ${address}`);
		}
		return machine;
	}

	/** Takes the terminal’s pane out of the layout, its tab and space going when they are left empty. */
	private takeOutOf(doc: JsonRecord, bare: string): void {
		const found = findPaneOfTerminal(doc, bare);
		if (found && typeof found.node.id === 'string') {
			removePane(doc, found.node.id);
		}
	}

	/** Writes the labels that put the terminal in the tab and turns `keep` on, as herdr-app’s `keep` does, then tells every terminal where it is. */
	private async enterTab(address: string, machine: string | null, place: Place): Promise<void> {
		const known = this.record(address);
		if (known?.labels[SPACE_LABEL] !== place.spaceId || known?.labels[TAB_LABEL] !== (place.tabId ?? undefined)) {
			await this.watcher.call('terminal.label', { terminal: address, labels: { [SPACE_LABEL]: place.spaceId as string, [TAB_LABEL]: place.tabId as string } });
		}
		if (known?.keep !== true) {
			await this.watcher.call('terminal.keep', { terminal: address, keep: true });
		}
		await this.writeWhere(machine);
	}

	/** A terminal beside the pane, to its right or below it, each taking half. */
	async split(place: Place, paneId: string, direction: 'right' | 'down'): Promise<void> {
		if (!place.spaceId || !place.tabId) {
			throw new Error('the layout gives this tab no id');
		}
		const found = findPane(this.cached(place.machine), paneId);
		if (!found) {
			throw new Error('the pane to split is gone');
		}
		const address = terminalOf(found.node);
		// As in herdr-app, the new terminal starts where the one it splits from is now.
		const target = address === null ? undefined : this.record(qualify(address, place.machine));
		const folder = (target ? currentFolder(target) : '') || text(found.space.folder);
		const pane = freshId('p');
		const launched = await this.launch(place.machine, place.spaceId, place.tabId, folder);
		try {
			await this.update(place.machine, (doc) => {
				const tab = findTab(doc, place.tabId as string)?.tab;
				if (!tab) {
					throw new Error('the tab is gone');
				}
				const bare = local(launched.address, place.machine);
				if (terminalsOf(tab.root).includes(bare)) {
					return;
				}
				if (!splitPane(tab, paneId, direction === 'right' ? 'row' : 'column', paneBlock(pane, bare), freshId('s'))) {
					throw new Error('the pane to split is gone');
				}
			});
			await this.writeWhere(place.machine);
		} catch (error) {
			void this.end([launched.address]);
			throw error;
		}
	}

	/**
	 * Ends the terminal and the sub-agents it started. Its pane leaves the layout
	 * too, with its tab when it was the last pane, and the space when it was the last tab.
	 */
	async deleteTerminal(address: string): Promise<void> {
		await this.kill(this.killTree([address]));
		// A stacked or hidden pane goes from the layout too; a terminal without one leaves nothing to remove.
		if (!this.hasPane(address)) {
			return;
		}
		const machine = machineOf(address);
		const bare = local(address, machine);
		await this.update(machine, (doc) => {
			const found = findPaneOfTerminal(doc, bare);
			if (found && typeof found.node.id === 'string') {
				removePane(doc, found.node.id);
			}
		});
	}

	async deleteTab(place: Place): Promise<void> {
		if (!place.tabId) {
			throw new Error('the layout gives this tab no id');
		}
		const found = findTab((await this.read(place.machine)).doc, place.tabId);
		if (!found) {
			throw new Error('the tab is gone');
		}
		await this.kill(this.killTree(terminalsOf(found.tab.root).map((address) => qualify(address, place.machine))));
		await this.update(place.machine, (doc) => {
			removeTab(doc, place.tabId as string);
		});
	}

	/** The live terminals started under this space and in no tab now: the delete question counts them, the delete ends them with the space. One that moved into a tab carries its tab's label, wherever it was born. */
	looseTerminalsOf(machine: string | null, spaceId: string): string[] {
		return this.watcher.store.all().filter((t) => t.state === 'live' && machineOf(t.address) === machine && t.labels[SPACE_LABEL] === spaceId && !t.labels[TAB_LABEL]).map((t) => t.address);
	}

	async deleteSpace(place: Place): Promise<void> {
		if (!place.spaceId) {
			throw new Error('the layout gives this space no id');
		}
		const space = findSpace((await this.read(place.machine)).doc, place.spaceId);
		if (!space) {
			throw new Error('the space is gone');
		}
await this.kill(
	this.killTree([
		...tabsOf(space).flatMap((tab) => terminalsOf(tab.root).map((address) => qualify(address, place.machine))),
		...this.looseTerminalsOf(place.machine, place.spaceId),
	]),
);
		await this.update(place.machine, (doc) => {
			const current = findSpace(doc, place.spaceId as string);
			if (current) {
				removeSpace(doc, current);
			}
		});
	}

	/** Names the space; no name leaves it named after where its first terminal is. */
	async renameSpace(place: Place, name: string): Promise<void> {
		if (!place.spaceId) {
			throw new Error('the layout gives this space no id');
		}
		await this.update(place.machine, (doc) => {
			const space = findSpace(doc, place.spaceId as string);
			if (!space) {
				throw new Error('the space is gone');
			}
			space.name = name;
		});
		await this.writeWhere(place.machine);
	}

	/** Names the tab; no name leaves it called by its number. */
	async renameTab(place: Place, name: string): Promise<void> {
		if (!place.tabId) {
			throw new Error('the layout gives this tab no id');
		}
		await this.update(place.machine, (doc) => {
			const tab = findTab(doc, place.tabId as string)?.tab;
			if (!tab) {
				throw new Error('the tab is gone');
			}
			tab.name = name;
		});
		await this.writeWhere(place.machine);
	}

	/** A terminal that ended, whoever started it and however it ended: its pane leaves the layout, its tab going with it when it was the last one and its space with its last tab, as herdr-app closes a pane when its program ends. */
	async retire(address: string): Promise<void> {
		const machine = machineOf(address);
		if (!this.hasPane(address)) {
			return;
		}
		try {
			await this.update(machine, (doc) => {
				this.takeOutOf(doc, local(address, machine));
			});
			await this.writeWhere(machine);
		} catch (error) {
			this.log(`could not take ${address} out of the layout: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** The layouts against the terminal table, once the documents were read anew: a pane whose terminal is not live any more leaves, as herdr-app tends each of its rounds. */
	async reconcile(machines: readonly string[]): Promise<void> {
		await Promise.all(
			machines.map(async (name) => {
				const machine = name === '' ? null : name;
				const gone: string[] = [];
				for (const space of spacesOf(this.cached(machine))) {
					for (const tab of tabsOf(space)) {
						for (const bare of terminalsOf(tab.root)) {
							const record = this.record(qualify(bare, machine));
							if (!record || record.state !== 'live') {
								gone.push(bare);
							}
						}
					}
				}
				if (gone.length === 0) {
					return;
				}
				try {
					await this.update(machine, (doc) => {
						for (const bare of gone) {
							this.takeOutOf(doc, bare);
						}
					});
					await this.writeWhere(machine);
				} catch (error) {
					this.log(`could not reconcile the layout of ${machine ?? 'this machine'}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}),
		);
	}

	private cached(machine: string | null): JsonRecord {
		const doc = this.watcher.layoutDocs.get(machine ?? '');
		return isRecord(doc) ? doc : {};
	}

	private record(address: string | null): Terminal | undefined {
		return address === null ? undefined : this.watcher.store.get(address);
	}

	private async read(machine: string | null): Promise<{ doc: JsonRecord; version: number }> {
		const result = await this.watcher.call<{ value: unknown; version: number }>('doc.get', { name: LAYOUT_DOC, ...onOf(machine) });
		return { doc: isRecord(result.value) ? (structuredClone(result.value) as JsonRecord) : {}, version: result.version };
	}

	/**
	 * Reads the machine's document, changes it and writes it back. When another
	 * client wrote first, theirs is the document to change, so it is read again.
	 * A layout that already is what was asked for is left as it is.
	 */
	private async update(machine: string | null, change: (doc: JsonRecord) => void): Promise<void> {
		for (let attempt = 0; ; attempt++) {
			const { doc, version } = await this.read(machine);
			const before = JSON.stringify(doc);
			change(doc);
			if (JSON.stringify(doc) === before) {
				return;
			}
			try {
				await this.watcher.call('doc.set', { name: LAYOUT_DOC, ...onOf(machine), version, value: doc });
			} catch (error) {
				if (error instanceof HcRpcError && error.kind === 'conflict' && attempt < MAX_ATTEMPTS) {
					this.log(`the layout of ${machine ?? 'this machine'} changed elsewhere: reading it again`);
					continue;
				}
				throw error;
			}
			this.watcher.layoutDocs.set(machine ?? '', doc);
			this.watcher.changed();
			return;
		}
	}

	/** Starts the machine's shell in a terminal that herdr-app will place where its labels say. */
	private async launch(machine: string | null, spaceId: string, tabId: string, folder: string): Promise<{ address: string; cwd: string }> {
		const result = await this.watcher.call<{ address?: string; cwd?: string }>('terminal.run', {
			argv: [],
			cwd: folder || null,
			labels: { [SPACE_LABEL]: spaceId, [TAB_LABEL]: tabId, 'herdr.seen': '0' },
			keep: true,
			no_parent: true,
			display: this.display(),
			...onOf(machine),
		});
		if (!result.address) {
			throw new Error('hc started no terminal');
		}
		return { address: result.address, cwd: result.cwd ?? folder };
	}

	/**
	 * A terminal and the sub-agents it ends with: the children of each doomed
	 * terminal that have no pane and no space of their own, as herdr-app closes a pane.
	 */
	private killTree(roots: readonly string[]): string[] {
		const doomed = [...roots];
		for (let at = 0; at < doomed.length; at++) {
			for (const t of this.watcher.store.all()) {
				if (!t.parent || doomed.includes(t.address) || t.labels[SPACE_LABEL] || this.hasPane(t.address)) {
					continue;
				}
				const parent = qualify(t.parent, machineOf(t.address));
				if (parent === doomed[at]) {
					doomed.push(t.address);
				}
			}
		}
		return doomed;
	}

	private hasPane(address: string): boolean {
		const machine = machineOf(address);
		const bare = local(address, machine);
		return spacesOf(this.cached(machine)).some((space) => tabsOf(space).some((tab) => terminalsOf(tab.root).includes(bare)));
	}

	private async kill(addresses: readonly string[]): Promise<void> {
		const missed: string[] = [];
		await Promise.all(
			addresses.map(async (address) => {
				try {
					await this.watcher.call('terminal.kill', { terminal: address });
				} catch (error) {
					if (error instanceof HcRpcError && error.kind === 'not_found') {
						return;
					}
					missed.push(address);
					this.log(`could not end ${address}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}),
		);
		if (missed.length > 0) {
			throw new Error(`could not end ${missed.join(', ')}`);
		}
	}

	/** Ends terminals this extension started but could not place. */
	private async end(addresses: readonly string[]): Promise<void> {
		try {
			await this.kill(addresses);
		} catch (error) {
			this.log(error instanceof Error ? error.message : String(error));
		}
	}

	/**
	 * Tells hc in words where each terminal of the machine lives, as herdr-app
	 * does when names change: "<space> / <tab>". Names are taken from the layout
	 * and the terminals' folders, never from the labels, which may be last time's.
	 */
	private async writeWhere(machine: string | null): Promise<void> {
		const names = new Map<string, Promise<string>>();
		for (const space of spacesOf(this.cached(machine))) {
			const tabs = tabsOf(space);
			const folder = this.folderOf(space, machine);
			let naming = names.get(folder);
			if (naming === undefined) {
				naming = this.placeName(folder, machine);
				names.set(folder, naming);
			}
			const title = text(space.name) || (await naming);
			for (const [index, tab] of tabs.entries()) {
				const where = `${title} / ${text(tab.name) || index + 1}`;
				await Promise.all(
					terminalsOf(tab.root).map((address) => {
						const target = qualify(address, machine);
						return this.record(target)?.labels[WHERE_LABEL] === where ? undefined : this.setWhere(target, where);
					}),
				);
			}
		}
	}

	/** Where a space is now: its first terminal's folder, else the folder it was made in. */
	private folderOf(space: JsonRecord, machine: string | null): string {
		for (const tab of tabsOf(space)) {
			for (const address of terminalsOf(tab.root)) {
				const record = this.record(qualify(address, machine));
				if (record) {
					return currentFolder(record);
				}
			}
		}
		return text(space.folder);
	}

	/**
	 * What a space nobody named is called, as herdr-app names it: after the repo
	 * its first terminal is in (a worktree's own folder), else after that folder.
	 */
	private async placeName(folder: string, machine: string | null): Promise<string> {
		let name = folder ? folderName(folder, homedir()) : '~';
		try {
			const result = await this.watcher.call<{ code: number | null; stdout?: string; timed_out?: boolean }>('machine.exec', {
				argv: ['git', 'rev-parse', '--show-toplevel'],
				cwd: folder || null,
				timeout: 5,
				...onOf(machine),
			});
			const top = Buffer.from(result.stdout ?? '', 'base64').toString('utf8').trim();
			if (result.code === 0 && !result.timed_out && top) {
				name = folderName(top, homedir());
			}
		} catch (error) {
			// No git there, or it could not be asked: the folder is the name.
			this.log(`no repo found for ${folder || 'the home folder'} on ${machine ?? 'this machine'}: ${error instanceof Error ? error.message : String(error)}`);
		}
		return name;
	}

	private async setWhere(address: string, where: string): Promise<void> {
		try {
			await this.watcher.call('terminal.label', { terminal: address, labels: { [WHERE_LABEL]: where } });
		} catch (error) {
			this.log(`could not tell hc where ${address} is: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
}

function onOf(machine: string | null): { on?: string } {
	return machine === null ? {} : { on: machine };
}

/** `machine/t7` as the document has it: `t7`. */
function local(address: string, machine: string | null): string {
	return machine !== null && address.startsWith(`${machine}/`) ? address.slice(machine.length + 1) : address;
}

/** `t7` on `machine` becomes `machine/t7`: the address this core lists it under. */
function qualify(address: string, machine: string | null): string {
	return machine !== null && !address.includes('/') ? `${machine}/${address}` : address;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}
