import * as vscode from 'vscode';
import { HcConnection, type Display, type HcStream, type StreamCallbacks } from './connection';
import { resolveHc, HcNotFoundError } from './executable';
import { isRecord, LAYOUT_DOC, type MachineInfo, type MachineState, type Terminal } from './types';
import { TerminalStore, type EventParams } from './store';

export type WatchState =
	| { readonly kind: 'connecting' }
	| { readonly kind: 'ready'; readonly version: string; readonly coreName: string; readonly executable: string }
	/** `missing` when no hc was found: the one error the sidebar can fix by installing herdr-core. */
	| { readonly kind: 'error'; readonly message: string; readonly missing?: true };

export interface AttachParams {
	terminal: string;
	cols: number;
	rows: number;
	history: number;
	display: Display;
}

/** Something holding an attach stream that must be reopened when the core comes back. */
export interface Reattacheable {
	reconnect(): void;
}

const DOC_SETTLE_MS = 50;
/** Once an attempt to connect failed: waited this long before the next one, and there are this many next ones at most. */
const RETRY_MS = 5_000;
const MAX_RETRIES = 5;
/** Waited once a connection that was made has ended, before connecting again. */
const LOST_MS = 1_000;
const MACHINE_POLL_MS = 15_000;

/**
 * One `hc connect` session, kept alive: the terminal table, each machine's
 * `herdr-app` layout document, and attach streams for terminals shown here.
 */
export class HcWatcher {
	readonly store = new TerminalStore();
	/** The `herdr-app` document of each machine: '' for this one, else the machine's name. */
	readonly layoutDocs = new Map<string, unknown>();
	/** The machines this core has added, in its order. This one is not among them. */
	machines: MachineInfo[] = [];
	/** The added machines the core reaches now. */
	private connected = new Set<string>();

	private readonly changeEmitter = new vscode.EventEmitter<void>();
	private readonly stateEmitter = new vscode.EventEmitter<WatchState>();
	private readonly eventEmitter = new vscode.EventEmitter<EventParams>();
	private readonly replaceEmitter = new vscode.EventEmitter<void>();
	private readonly settleEmitter = new vscode.EventEmitter<readonly string[]>();
	private readonly sessions = new Set<Reattacheable>();

	readonly onDidChange = this.changeEmitter.event;
	readonly onDidChangeState = this.stateEmitter.event;
	readonly onTerminalEvent = this.eventEmitter.event;
	/** The terminal table was replaced by a fresh snapshot: nothing observed before it is current. */
	readonly onDidReplaceTerminals = this.replaceEmitter.event;
	/** The layout documents were read anew: after a connection, a missed round, a machine arriving or a change elsewhere. */
	readonly onDidSettleDocs = this.settleEmitter.event;

	private connection: HcConnection | null = null;
	private events: { stream: HcStream | null; line: Buffer; owed: number } | null = null;
	private pendingDocs = new Set<string>();
	private docTimer: NodeJS.Timeout | undefined;
	private machinesTimer: NodeJS.Timeout | undefined;
	private current: WatchState = { kind: 'connecting' };
	private started = false;
	private disposed = false;
	private wake: (() => void) | null = null;
	private reconnectNow = false;
	/** Attempts that failed one after the other; a refresh, or a connection that was made, starts them over. */
	private failures = 0;

	constructor(private readonly log: (message: string) => void) {}

	get state(): WatchState {
		return this.current;
	}

	start(): void {
		if (this.started) {
			return;
		}
		this.started = true;
		void this.run();
	}

	/** Drops the session and connects again: a new core, a new `hc`, or just a clean read. It is also what connects again once the attempts were given up. */
	refresh(): void {
		this.log('refreshing');
		this.reconnectNow = true;
		this.failures = 0;
		this.wake?.();
		this.connection?.dispose();
	}

	dispose(): void {
		this.disposed = true;
		this.wake?.();
		if (this.docTimer) {
			clearTimeout(this.docTimer);
		}
		clearInterval(this.machinesTimer);
		this.connection?.dispose();
		this.changeEmitter.dispose();
		this.stateEmitter.dispose();
		this.eventEmitter.dispose();
		this.replaceEmitter.dispose();
		this.settleEmitter.dispose();
	}

	/** Opens an attach stream on the live connection; rejects while there is none. */
	async attach(params: AttachParams, callbacks: StreamCallbacks): Promise<HcStream> {
		const conn = this.connection;
		if (!conn || this.current.kind !== 'ready') {
			throw new Error('not connected to herdr-core');
		}
		const { stream } = await conn.openStream<{ channel: number }>('terminal.attach', params, callbacks);
		return stream;
	}

	register(session: Reattacheable): void {
		this.sessions.add(session);
	}

	unregister(session: Reattacheable): void {
		this.sessions.delete(session);
	}

	/** A request on the live connection; rejects while there is none. */
	call<T>(method: string, params?: object): Promise<T> {
		if (!this.connection || this.current.kind !== 'ready') {
			return Promise.reject(new Error('not connected to herdr-core'));
		}
		return this.connection.call<T>(method, params);
	}

	/** Whether the core we talk to offers an RPC method. */
	hasMethod(method: string): boolean {
		return this.connection?.hello.methods.includes(method) ?? false;
	}

	changed(): void {
		this.changeEmitter.fire();
	}

	/**
	 * Connects, and connects again while the core cannot be reached: five seconds after each failure,
	 * five retries at the most. Then the last error stays until a refresh asks to connect again.
	 */
	private async run(): Promise<void> {
		let wait: number | null = 0;
		while (!this.disposed) {
			await this.pause(wait);
			if (this.disposed) {
				return;
			}
			this.reconnectNow = false;
			let failed = false;
			let lost = false;
			try {
				lost = await this.connectOnce();
			} catch (error) {
				failed = true;
				if (!this.disposed) {
					const message = error instanceof Error ? error.message : String(error);
					this.log(`connection failed: ${message}`);
					this.setState(error instanceof HcNotFoundError ? { kind: 'error', message, missing: true } : { kind: 'error', message });
				}
			}
			if (this.disposed) {
				return;
			}
			if (this.reconnectNow) {
				// A refresh cut this attempt short: the next one is the first of its own round, right now.
				wait = 0;
			} else if (failed) {
				this.failures += 1;
				wait = this.failures > MAX_RETRIES ? null : RETRY_MS;
			} else {
				this.failures = 0;
				wait = lost ? LOST_MS : 0;
			}
		}
	}

	/** Resolves true once a ready connection has later been lost. */
	private async connectOnce(): Promise<boolean> {
		this.setState({ kind: 'connecting' });
		const executable = await resolveHc(vscode.workspace.getConfiguration('herdr-core-sidebar').get<string>('executable'));
		const conn = await HcConnection.open(executable);
		if (this.disposed) {
			conn.dispose();
			return false;
		}
		this.connection = conn;
		this.machinesTimer = setInterval(() => void this.pollMachines(conn), MACHINE_POLL_MS);
		try {
			await this.subscribe(conn);
			this.layoutDocs.clear();
			await this.readMachines(conn);
			await this.fetchDocs(['', ...this.connected]);
			if (this.connection !== conn) {
				return false;
			}
			this.setState({ kind: 'ready', version: conn.hello.version, coreName: conn.hello.core.name, executable });
			this.log(`connected: hc ${conn.hello.version}, core "${conn.hello.core.name}", ${executable}`);
			for (const session of this.sessions) {
				session.reconnect();
			}
			this.changeEmitter.fire();
			// The layouts and the terminal table agree from here: the first reading of them together.
			// (The settle of `fetchDocs` above came before this state, when nothing may be asked of the core.)
			this.settleEmitter.fire(['', ...this.connected]);
			await conn.closed;
			return true;
		} finally {
			clearInterval(this.machinesTimer);
			if (this.connection === conn) {
				this.connection = null;
				this.events = null;
			}
		}
	}

	/** Machines come and go without an event of their own: herdr-app asks about as often. */
	private async pollMachines(conn: HcConnection): Promise<void> {
		const before = JSON.stringify(this.machines);
		try {
			await this.readMachines(conn);
		} catch (error) {
			this.log(`could not list machines: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		if (this.connection === conn && JSON.stringify(this.machines) !== before) {
			this.changeEmitter.fire();
		}
	}

	/** The machines were changed by something outside this session: read them again and show it. */
	async refreshMachines(): Promise<void> {
		const conn = this.connection;
		if (!conn || this.current.kind !== 'ready') {
			return;
		}
		try {
			await this.readMachines(conn);
		} catch (error) {
			this.log(`could not list machines: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		this.changeEmitter.fire();
	}

	private async readMachines(conn: HcConnection): Promise<void> {
		const result = await conn.call<{ machines: MachineRecord[] }>('machine.list', {});
		if (this.connection !== conn) {
			return;
		}
		const before = this.connected;
		this.machines = (result.machines ?? []).map((m) => ({
			name: m.name,
			target: typeof m.target === 'string' ? m.target : m.name,
			state: STATES.includes(m.state as MachineState) ? (m.state as MachineState) : 'unreachable',
			why: typeof m.why === 'string' && m.why ? m.why : null,
			temporary: m.temporary === true,
		}));
		this.connected = new Set(this.machines.filter((m) => m.state === 'connected').map((m) => m.name));
		// A machine that is back brings its layout with it.
		const arrived = [...this.connected].filter((name) => !before.has(name));
		if (arrived.length > 0) {
			await this.fetchDocs(arrived);
		}
	}

	private async subscribe(conn: HcConnection): Promise<void> {
		const entry = { stream: null as HcStream | null, line: Buffer.alloc(0), owed: 0 };
		this.events = entry;
		// A line that comes in with the reply tells of a later moment than the snapshot does. Applied before the
		// snapshot is in, it is dropped for a terminal the table does not have yet, or wiped by the snapshot.
		const waiting: Buffer[] = [];
		let current = false;
		const { result, stream } = await conn.openStream<{ seq: number; terminals?: Terminal[]; channel: number }>('events.subscribe', {}, {
			data: (chunk) => (current ? this.onEventBytes(entry, chunk) : waiting.push(chunk)),
			close: () => this.onEventsGone(entry),
			drop: () => this.onEventsGone(entry),
		});
		entry.stream = stream;
		this.store.replace(result.terminals ?? []);
		current = true;
		this.replaceEmitter.fire();
		for (const chunk of waiting) {
			this.onEventBytes(entry, chunk);
		}
		this.flushCredit(entry);
	}

	/** Without its event stream a live connection would go stale, so it starts over. */
	private onEventsGone(entry: object): void {
		if (this.events === entry) {
			this.events = null;
			this.connection?.dispose();
		}
	}

	private onEventBytes(entry: { stream: HcStream | null; line: Buffer; owed: number }, chunk: Buffer): void {
		entry.owed += chunk.length;
		entry.line = Buffer.concat([entry.line, chunk]);
		for (;;) {
			const at = entry.line.indexOf(0x0a);
			if (at < 0) {
				break;
			}
			const line = entry.line.subarray(0, at).toString('utf8');
			entry.line = entry.line.subarray(at + 1);
			if (!line.trim()) {
				continue;
			}
			try {
				this.onNotification(JSON.parse(line) as Record<string, unknown>);
			} catch {
				this.log('dropped a notification that was not JSON');
			}
		}
		this.flushCredit(entry);
	}

	private flushCredit(entry: { stream: HcStream | null; owed: number }): void {
		if (entry.stream && entry.owed > 0) {
			entry.stream.credit(entry.owed);
			entry.owed = 0;
		}
	}

	private onNotification(message: Record<string, unknown>): void {
		const params = message.params;
		if (message.method === 'missed') {
			// We fell behind: take the fresh table, and reread layouts changed meanwhile.
			this.store.replace(isRecord(params) && Array.isArray(params.terminals) ? (params.terminals as Terminal[]) : []);
			this.replaceEmitter.fire();
			void this.fetchDocs(['', ...this.connected]);
			this.changeEmitter.fire();
			return;
		}
		if (message.method !== 'event' || !isRecord(params)) {
			return;
		}
		if (params.type === 'doc') {
			if (isRecord(params.data) && params.data.name === LAYOUT_DOC) {
				this.scheduleDoc(typeof params.machine === 'string' ? params.machine : '');
			}
			return;
		}
		const event: EventParams = {
			seq: typeof params.seq === 'number' ? params.seq : undefined,
			type: String(params.type),
			terminal: typeof params.terminal === 'string' ? params.terminal : undefined,
			machine: typeof params.machine === 'string' ? params.machine : null,
			data: params.data,
		};
		this.store.apply(event);
		this.eventEmitter.fire(event);
		this.changeEmitter.fire();
	}

	/** A document changed: reread it shortly, so a burst of changes is one read. */
	private scheduleDoc(machine: string): void {
		this.pendingDocs.add(machine);
		if (this.docTimer) {
			return;
		}
		this.docTimer = setTimeout(() => {
			this.docTimer = undefined;
			const due = [...this.pendingDocs];
			this.pendingDocs.clear();
			void this.fetchDocs(due);
		}, DOC_SETTLE_MS);
	}

	private async fetchDocs(machines: readonly string[]): Promise<void> {
		const conn = this.connection;
		if (!conn) {
			return;
		}
		await Promise.all(
			machines.map(async (machine) => {
				try {
					const doc = await conn.call<{ value: unknown; version: number }>('doc.get', { name: LAYOUT_DOC, ...(machine ? { on: machine } : {}) });
					if (this.connection === conn) {
						this.layoutDocs.set(machine, doc.value ?? null);
					}
				} catch (error) {
					// A machine that is not connected keeps its last known layout.
					this.log(`could not read the ${LAYOUT_DOC} document${machine ? ` of ${machine}` : ''}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}),
		);
		this.changeEmitter.fire();
		// The moment the layouts and the terminal table agree: what the layouts hold that is not live any more can leave them.
		// Not before the connection says it is ready: the first reading together is told by `connectOnce` instead.
		if (this.current.kind === 'ready') {
			this.settleEmitter.fire(machines);
		}
	}

	private setState(state: WatchState): void {
		const before = JSON.stringify(this.current);
		this.current = state;
		if (JSON.stringify(state) !== before) {
			this.stateEmitter.fire(state);
		}
		this.changeEmitter.fire();
	}

	/** Waits `ms`, less when woken; with null, it waits for the wake alone. */
	private pause(ms: number | null): Promise<void> {
		return new Promise((resolve) => {
			const timer = ms === null ? undefined : setTimeout(() => done(), ms);
			const done = (): void => {
				clearTimeout(timer);
				this.wake = null;
				resolve();
			};
			this.wake = done;
		});
	}
}

/** A machine as `machine.list` tells it. */
interface MachineRecord {
	name: string;
	target?: string;
	state: string;
	why?: string | null;
	temporary?: boolean;
}

const STATES: readonly string[] = ['connecting', 'connected', 'needs_login', 'unreachable'];
