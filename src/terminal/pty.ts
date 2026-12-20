import * as vscode from 'vscode';
import { Buffer } from 'node:buffer';
import { HcRpcError, type Display, type HcStream, type StreamCallbacks } from '../hc/connection';
import { isRecord } from '../hc/types';
import type { EventParams } from '../hc/store';
import { type Reattacheable, type HcWatcher } from '../hc/watch';
import { PasteMode, asPaste } from './paste';

/** What xterm.js sends when a program asked for focus reports. */
const FOCUS_IN = '\x1b[I';
const FOCUS_OUT = '\x1b[O';

/** One attach stream and what is still owed for it. Callbacks of an older attempt are ignored. */
interface Attempt {
	stream: HcStream | null;
	ended: boolean;
	owed: number;
}

/**
 * A VS Code terminal that is a viewer of one core terminal: the core's stream
 * is written to xterm.js, keys go back as DATA, and resizing or typing makes
 * this viewer the one that sets the terminal's size.
 */
export class HcTerminalPty implements vscode.Pseudoterminal, Reattacheable {
	private readonly writeEmitter = new vscode.EventEmitter<string>();
	private readonly nameEmitter = new vscode.EventEmitter<string>();
	private readonly closeEmitter = new vscode.EventEmitter<number | void>();
	private readonly killEmitter = new vscode.EventEmitter<void>();
	readonly onDidWrite = this.writeEmitter.event;
	readonly onDidChangeName = this.nameEmitter.event;
	readonly onDidClose = this.closeEmitter.event;
	/** The core terminal was killed while this viewer was attached. */
	readonly onKilled = this.killEmitter.event;

	private readonly decoder = new TextDecoder('utf-8');
	private readonly mode = new PasteMode();
	private readonly events: vscode.Disposable;
	private attempt: Attempt | null = null;
	private attaching = false;
	private again = false;
	private attachedBefore = false;
	private opened = false;
	private closed = false;
	private cols = 80;
	private rows = 24;
	/** Another viewer changed the grid since this one last painted it. */
	private repair = false;
	private waitingForShell = false;
	/** The name the tab has: the one it was created with, else the last one given while open. */
	private name: string;
	/** A name came before VS Code opened the terminal, which is when it starts listening. */
	private unsaid = false;

	constructor(
		private readonly watcher: HcWatcher,
		readonly address: string,
		private readonly history: number,
		private readonly display: () => Display,
		name: string,
	) {
		this.name = name;
		this.events = watcher.onTerminalEvent((event) => this.onTerminalEvent(event));
		watcher.register(this);
	}

	open(initialDimensions: vscode.TerminalDimensions | undefined): void {
		if (initialDimensions) {
			this.setSize(initialDimensions.columns, initialDimensions.rows);
		}
		this.opened = true;
		if (this.unsaid) {
			this.unsaid = false;
			this.nameEmitter.fire(this.name);
		}
		void this.attachLoop();
	}

	setDimensions(dimensions: vscode.TerminalDimensions): void {
		const changed = this.setSize(dimensions.columns, dimensions.rows);
		if (changed) {
			this.attempt?.stream?.resize(this.cols, this.rows);
		}
	}

	handleInput(data: string): void {
		if (this.closed) {
			return;
		}
		const stream = this.attempt?.stream;
		if (data === FOCUS_IN || data === FOCUS_OUT) {
			stream?.focus(data === FOCUS_IN);
			return;
		}
		if (!stream) {
			this.notice('not connected to herdr-core; this input was dropped');
			return;
		}
		stream.write(Buffer.from(data, 'utf8'));
		if (this.repair && !this.attaching) {
			this.repair = false;
			void this.attachLoop();
		}
	}

	/** Sends text as a paste goes to the program: in brackets while it asked for them, else as typed. */
	paste(text: string): void {
		this.handleInput(asPaste(this.mode, text));
	}

	close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.detach();
		this.attempt?.stream?.close();
		this.attempt = null;
	}

	/** The core is back: open the stream again, and repaint. */
	reconnect(): void {
		if (this.closed) {
			return;
		}
		void this.attachLoop();
	}

	/** The person switched to this terminal in VS Code: show it at this viewer's size. */
	activate(): void {
		if (this.closed || !this.repair || !this.attempt?.stream || this.attaching) {
			return;
		}
		this.repair = false;
		void this.attachLoop();
	}

	/** The colors this terminal shows changed. */
	updateDisplay(): void {
		this.attempt?.stream?.facts(this.display());
	}

	/** Gives the tab a new name; one VS Code cannot hear yet is given when it opens the terminal. */
	rename(name: string): void {
		if (this.closed || name === this.name) {
			return;
		}
		this.name = name;
		if (this.opened) {
			this.nameEmitter.fire(name);
		} else {
			this.unsaid = true;
		}
	}

	private setSize(cols: number, rows: number): boolean {
		const nextCols = Math.max(1, Math.min(65535, Math.floor(cols)));
		const nextRows = Math.max(1, Math.min(65535, Math.floor(rows)));
		const changed = nextCols !== this.cols || nextRows !== this.rows;
		this.cols = nextCols;
		this.rows = nextRows;
		return changed;
	}

	private async attachLoop(): Promise<void> {
		if (this.closed || !this.opened) {
			return;
		}
		if (this.attaching) {
			this.again = true;
			return;
		}
		this.attaching = true;
		try {
			do {
				this.again = false;
				await this.attachOnce();
			} while (this.again && !this.closed);
		} finally {
			this.attaching = false;
		}
	}

	private async attachOnce(): Promise<void> {
		const previous = this.attempt;
		if (previous?.stream) {
			previous.stream.close();
		}
		this.waitingForShell = false;
		const first = !this.attachedBefore;
		const attempt: Attempt = { stream: null, ended: false, owed: 0 };
		this.attempt = attempt;
		const callbacks: StreamCallbacks = {
			data: (chunk) => {
				if (attempt !== this.attempt || this.closed) {
					return;
				}
				const text = this.decoder.decode(chunk, { stream: true });
				this.mode.feed(text);
				this.writeEmitter.fire(text);
				if (attempt.stream) {
					attempt.stream.credit(chunk.length);
				} else {
					attempt.owed += chunk.length;
				}
			},
			close: (reason) => {
				if (attempt !== this.attempt) {
					return;
				}
				attempt.ended = true;
				attempt.stream = null;
				this.onStreamEnd(reason);
			},
			drop: () => {
				if (attempt !== this.attempt) {
					return;
				}
				attempt.ended = true;
				attempt.stream = null;
				this.onStreamDropped();
			},
		};
		try {
			const stream = await this.watcher.attach(
				{ terminal: this.address, cols: this.cols, rows: this.rows, history: first ? this.history : 0, display: this.display() },
				callbacks,
			);
			if (attempt.ended || this.closed || attempt !== this.attempt) {
				stream.close();
				return;
			}
			attempt.stream = stream;
			this.attachedBefore = true;
			this.repair = false;
			if (attempt.owed > 0) {
				stream.credit(attempt.owed);
				attempt.owed = 0;
			}
		} catch (error) {
			if (attempt !== this.attempt || this.closed) {
				return;
			}
			this.attempt = null;
			if (this.watcher.state.kind !== 'ready') {
				return; // the connection went away meanwhile; `reconnect` opens the stream again
			}
			const kind = error instanceof HcRpcError ? error.kind : '';
			if (kind === 'unavailable') {
				this.waitingForShell = true;
				this.notice(`${this.address} is lost; waiting for its replacement shell`);
				return;
			}
			if (kind === 'finished' || kind === 'not_found') {
				this.notice(`${error instanceof Error ? error.message : String(error)}`);
				this.finish(0);
				return;
			}
			this.notice(`could not attach to ${this.address}: ${error instanceof Error ? error.message : String(error)}`);
			this.finish(1);
		}
	}

	private onStreamEnd(reason: Record<string, unknown> | null): void {
		this.attempt = null;
		if (this.closed) {
			return;
		}
		const why = typeof reason?.reason === 'string' ? reason.reason : 'ended';
		const record = this.watcher.store.get(this.address);
		// A kept terminal stays live without its program and reports `restarted`; its stream ends like a lost one's.
		if (why !== 'exited' && why !== 'killed' && record?.state === 'live') {
			this.waitingForShell = true;
			this.notice(`${this.address}: ${why}; waiting for it to come back`);
			return;
		}
		const code = typeof reason?.exit_code === 'number' ? reason.exit_code : (record?.exit_code ?? 0);
		if (why !== 'exited') {
			this.notice(`${this.address} ended (${why})`);
		}
		if (why === 'killed') {
			this.killEmitter.fire();
		}
		// Without a code the tab just closes: VS Code turns any other code into an error of its own.
		this.finish(why === 'exited' || why === 'killed' ? undefined : code);
	}

	private onStreamDropped(): void {
		this.attempt = null;
		if (!this.closed && this.attachedBefore) {
			this.notice('lost herdr-core; reconnecting');
		}
	}

	private onTerminalEvent(event: EventParams): void {
		if (event.terminal !== this.address || this.closed) {
			return;
		}
		if (event.type === 'size') {
			const data = isRecord(event.data) ? event.data : {};
			this.repair = data.cols !== this.cols || data.rows !== this.rows;
		} else if (event.type === 'restarted' && this.waitingForShell) {
			this.waitingForShell = false;
			void this.attachLoop();
		} else if ((event.type === 'finished' || event.type === 'removed') && this.waitingForShell) {
			this.waitingForShell = false;
			this.notice(`${this.address} is gone`);
			this.finish(0);
		}
	}

	private finish(code?: number): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.detach();
		this.decoder.decode();
		this.closeEmitter.fire(code);
	}

	private detach(): void {
		this.events.dispose();
		this.watcher.unregister(this);
	}

	private notice(text: string): void {
		this.writeEmitter.fire(`\r\n\x1b[90m[hc] ${text}\x1b[0m\r\n`);
	}
}
