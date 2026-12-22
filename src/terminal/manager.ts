import * as vscode from 'vscode';
import { Buffer } from 'node:buffer';
import { hostname } from 'node:os';
import { basename } from 'node:path';
import type { Display } from '../hc/connection';
import { terminalName } from '../hc/names';
import { homeFolder } from '../hc/paths';
import { SeenLog } from '../hc/seen';
import type { EventParams } from '../hc/store';
import { SEEN_LABEL, machineOf, type Terminal } from '../hc/types';
import type { HcWatcher } from '../hc/watch';
import { fileQuestion, pasteFolder, pastePaths, putBeside, question, writePastedImage, type FileOnDisk } from './paste';
import { HcTerminalPty } from './pty';

interface Session {
	terminal: vscode.Terminal;
	pty: HcTerminalPty;
}

/** One VS Code terminal per core terminal, opened again when picked again. */
export class TerminalManager implements vscode.Disposable {
	private readonly sessions = new Map<string, Session>();
	private readonly disposables: vscode.Disposable[];
	private readonly attachEmitter = new vscode.EventEmitter<string>();
	private readonly detachEmitter = new vscode.EventEmitter<string>();
	private readonly killEmitter = new vscode.EventEmitter<string>();
	/** What the person has seen of each terminal, as every Herdr client shares it. */
	readonly seen = new SeenLog();
	/** The core terminal of the VS Code terminal in front, when it is one of these. */
	private active: string | null = null;

	/** A VS Code terminal was attached to a core terminal. */
	readonly onDidAttach = this.attachEmitter.event;
	/** The VS Code terminal of a core terminal closed. */
	readonly onDidDetach = this.detachEmitter.event;
	/** A core terminal was killed while attached in VS Code. */
	readonly onDidKill = this.killEmitter.event;

	constructor(
		private readonly watcher: HcWatcher,
		private readonly display: () => Display,
		private readonly log: (message: string) => void,
	) {
		this.disposables = [
			this.attachEmitter,
			this.detachEmitter,
			this.killEmitter,
			vscode.window.onDidCloseTerminal((terminal) => this.forget(terminal)),
			vscode.window.onDidChangeActiveTerminal((terminal) => this.activated(terminal)),
			vscode.window.onDidChangeWindowState((state) => {
				if (state.focused) {
					this.look(this.active);
				}
			}),
			watcher.onDidChange(() => this.updateNames()),
			watcher.onTerminalEvent((event) => this.noted(event)),
			watcher.onDidReplaceTerminals(() => {
				this.seen.replaced();
				for (const t of this.watcher.store.all()) {
					if (t.state === 'live') {
						this.seen.listed(t);
					}
				}
			}),
		];
	}

	open(address: string): void {
		const existing = this.sessions.get(address);
		if (existing && existing.terminal.exitStatus === undefined) {
			existing.terminal.show();
			this.look(address);
			return;
		}
		const name = this.nameOf(address);
		// The built-in setting declares neither minimum nor integer; hc's history is an unsigned integer.
		const history = Math.max(0, Math.round(vscode.workspace.getConfiguration('terminal.integrated').get<number>('scrollback', 1000)));
		const pty = new HcTerminalPty(this.watcher, address, history, this.display, name);
		pty.onKilled(() => this.killEmitter.fire(address));
		const terminal = vscode.window.createTerminal({ name, pty });
		this.sessions.set(address, { terminal, pty });
		this.attachEmitter.fire(address);
		terminal.show();
		this.look(address);
		this.watcher.changed();
	}

	/**
	 * Closes the VS Code terminal of a core terminal, as closing its tab by hand does: the core terminal
	 * keeps running, and the line opens it again on a click. Out of the table before the tab goes, so
	 * that until VS Code says it closed, a click on the row shows no terminal that is gone.
	 */
	detach(address: string): void {
		const session = this.sessions.get(address);
		if (!session || session.terminal.exitStatus !== undefined) {
			return;
		}
		this.sessions.delete(address);
		if (this.active === address) {
			this.active = null;
		}
		session.terminal.dispose();
		this.detachEmitter.fire(address);
		this.watcher.changed();
	}

	/** The terminals shown as VS Code terminals right now. */
	openAddresses(): Set<string> {
		const open = new Set<string>();
		for (const [address, session] of this.sessions) {
			if (session.terminal.exitStatus === undefined) {
				open.add(address);
			}
		}
		return open;
	}

	/**
	 * Whether the person is at that terminal: it is the one in front, and the window has the focus.
	 * VS Code does not say where in the window the focus is, so a terminal in front counts as looked at.
	 */
	lookedAt(address: string): boolean {
		return address === this.active && vscode.window.state.focused;
	}

	/**
	 * Whether that terminal is the one in front in this window. Nothing of it is told in this window,
	 * whether or not the window has the focus: when the person looks at this window, it shows what happened.
	 */
	inFront(address: string): boolean {
		return address === this.active;
	}

	/** The core terminal of the sidebar's terminal in front, when one is. */
	front(): string | null {
		return this.active;
	}

	/** Brings that terminal's tab to the front. */
	show(address: string): void {
		this.sessions.get(address)?.terminal.show();
	}

	/**
	 * Relays images pasted into that terminal: asks first, writes them into the paste folder, sends them
	 * beside the terminal when its program runs on a machine added over ssh, and pastes their paths.
	 * Nothing is written unless the person chooses Copy.
	 */
	async pasteImages(address: string, images: readonly { mime: string; data: string }[]): Promise<void> {
		const session = this.sessions.get(address);
		if (!session || session.terminal.exitStatus !== undefined) {
			return;
		}
		const written = images.map((image) => ({ mime: image.mime, bytes: Buffer.from(image.data, 'base64') }));
		const machine = machineOf(address);
		const folder = pasteFolder(vscode.workspace.getConfiguration('herdr-core-sidebar').get<string>('imagePasteDirectory'));
		const where = machine === null ? folder : `${folder} on this machine, then hc's files folder for ${address} on ${machine}`;
		const asked = question(written.map((image) => image.bytes.length), machine ?? hostname(), where, this.nameOf(address));
		const choice = await vscode.window.showInformationMessage(asked.message, { modal: true }, asked.copy);
		if (choice !== asked.copy) {
			this.log(`paste into ${address}: not copied, nothing written`);
			session.terminal.show();
			return;
		}
		const paths: string[] = [];
		for (const image of written) {
			const file = await writePastedImage(folder, image.mime, image.bytes);
			paths.push(machine === null ? file : await putBeside(this.executable(), address, file));
		}
		this.log(`paste into ${address}: ${paths.join(' ')}`);
		session.pty.paste(paths.join(' '));
		session.terminal.show();
	}

	/**
	 * Relays the shell clipboard's files pasted into that terminal: for a machine added over ssh it asks
	 * first, sends each file beside the terminal and pastes their landed paths; for this machine the paths
	 * are pasted as they are, asked of nobody, since nothing is written. Nothing is delivered unless the
	 * person chooses Copy.
	 */
	async pasteFiles(address: string, files: readonly FileOnDisk[], dirs = 0): Promise<void> {
		const session = this.sessions.get(address);
		if (!session || session.terminal.exitStatus !== undefined) {
			return;
		}
		const machine = machineOf(address);
		if (machine === null) {
			this.log(`paste into ${address}: ${files.length} file(s) here, pasted as their paths`);
			session.pty.paste(pastePaths(files.map((file) => file.path)));
			session.terminal.show();
			return;
		}
		const asked = fileQuestion(
			files.map((file) => basename(file.path)),
			files.reduce((sum, file) => sum + file.bytes, 0),
			dirs,
			machine,
			`hc's files folder for ${address} on ${machine}`,
			this.nameOf(address),
		);
		const choice = await vscode.window.showInformationMessage(asked.message, { modal: true }, asked.copy);
		if (choice !== asked.copy) {
			this.log(`paste into ${address}: not copied, nothing written`);
			session.terminal.show();
			return;
		}
		const paths: string[] = [];
		for (const file of files) {
			paths.push(await putBeside(this.executable(), address, file.path));
		}
		this.log(`paste into ${address}: ${paths.join(' ')}`);
		session.pty.paste(pastePaths(paths));
		session.terminal.show();
	}

	private executable(): string {
		const state = this.watcher.state;
		if (state.kind !== 'ready') {
			throw new Error('not connected to herdr-core');
		}
		return state.executable;
	}

	/** The colors or cell size a terminal is drawn with changed. */
	updateDisplay(): void {
		for (const session of this.sessions.values()) {
			session.pty.updateDisplay();
		}
	}

	/** The list changed: every open tab takes the name the list gives its terminal. */
	private updateNames(): void {
		for (const [address, session] of this.sessions) {
			// A terminal gone from the core's list keeps the last name its tab had.
			if (this.watcher.store.get(address)) {
				session.pty.rename(this.nameOf(address));
			}
		}
	}

	/** A tab is called as the list calls its terminal, then its address. */
	private nameOf(address: string): string {
		return `${terminalName(this.watcher.store.get(address), address, homeFolder())} (${address})`;
	}

	dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	private forget(terminal: vscode.Terminal): void {
		for (const [address, session] of this.sessions) {
			if (session.terminal === terminal) {
				this.sessions.delete(address);
				if (this.active === address) {
					this.active = null;
				}
				this.detachEmitter.fire(address);
				this.watcher.changed();
			}
		}
	}

	/** The person switched terminals in VS Code: the one in front is being looked at. */
	private activated(terminal: vscode.Terminal | undefined): void {
		this.active = null;
		for (const [address, session] of this.sessions) {
			if (session.terminal === terminal) {
				session.pty.activate();
				this.active = address;
				this.look(address);
			}
		}
	}

	/** Keeps what is known of each terminal's seen turns; a turn that ends in front of the person is seen at once. */
	private noted(event: EventParams): void {
		const address = event.terminal;
		if (!address) {
			return;
		}
		if (event.type === 'removed') {
			this.seen.forgot(address);
			return;
		}
		const t = this.watcher.store.get(address);
		if (t && (event.type === 'created' || event.type === 'restarted')) {
			this.seen.listed(t);
		} else if (event.type === 'labels') {
			this.seen.told(address, t);
		}
		if (this.lookedAt(address)) {
			this.look(address);
		}
	}

	/**
	 * The person looks at a terminal: the turn it is in is seen from now on, here and in every
	 * client, as herdr-app's `herdr.seen` label says. The label is only ever raised.
	 */
	private look(address: string | null): void {
		const t = address === null ? undefined : this.watcher.store.get(address);
		if (address === null || !t || t.state !== 'live' || !t.status) {
			return;
		}
		const turn = t.turn ?? 0;
		if ((this.seen.of(t) ?? turn) >= turn) {
			return;
		}
		this.seen.saw(address, turn);
		this.watcher.changed();
		this.watcher
			.call<Terminal>('terminal.label', { terminal: address, labels: { [SEEN_LABEL]: String(turn) } })
			.then(
				(labeled) => this.seen.told(address, labeled),
				(error: unknown) => {
					this.seen.failed(address);
					this.log(`could not mark ${address} as seen: ${error instanceof Error ? error.message : String(error)}`);
					this.watcher.changed();
				},
			);
	}
}
