import { type ChildProcess, spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { FrameKind, FrameReader, encodeFrame, type Frame } from './framing';

export interface HelloResult {
	generation: number;
	version: string;
	framed: boolean;
	features: string[];
	methods: string[];
	core: { id: string; name: string };
}

export class HcRpcError extends Error {
	constructor(
		readonly code: number,
		message: string,
		readonly kind = '',
		readonly hint = '',
	) {
		super(hint ? `${message} (${hint})` : message);
		this.name = 'HcRpcError';
	}
}

export interface Display {
	fg: string | null;
	bg: string | null;
	cursor: string | null;
	cell: [number, number] | null;
}

export interface StreamCallbacks {
	data(chunk: Buffer): void;
	/** The core ended the stream: the JSON reason of its CLOSE frame, or null when it sent none. */
	close(reason: Record<string, unknown> | null): void;
	/** The whole connection went away, so the stream is gone without a CLOSE. */
	drop(): void;
	resize?(cols: number, rows: number): void;
}

/** One framed channel: an attach stream, or the line stream of an events subscription. */
export class HcStream {
	constructor(
		private readonly send: (frame: Buffer) => void,
		readonly channel: number,
	) {}

	write(bytes: Buffer): void {
		this.send(encodeFrame(this.channel, FrameKind.Data, bytes));
	}

	/** Bytes this side has written out; the core may send that many more. */
	credit(bytes: number): void {
		const payload = Buffer.alloc(4);
		payload.writeUInt32LE(Math.max(0, Math.floor(bytes)) >>> 0, 0);
		this.send(encodeFrame(this.channel, FrameKind.Credit, payload));
	}

	resize(cols: number, rows: number): void {
		const payload = Buffer.alloc(4);
		payload.writeUInt16LE(Math.max(0, Math.min(cols, 65535)), 0);
		payload.writeUInt16LE(Math.max(0, Math.min(rows, 65535)), 2);
		this.send(encodeFrame(this.channel, FrameKind.Resize, payload));
	}

	focus(focused: boolean): void {
		this.send(encodeFrame(this.channel, FrameKind.Focus, Buffer.from([focused ? 1 : 0])));
	}

	facts(display: Display): void {
		this.send(encodeFrame(this.channel, FrameKind.Facts, Buffer.from(JSON.stringify(display), 'utf8')));
	}

	close(): void {
		this.send(encodeFrame(this.channel, FrameKind.Close, Buffer.alloc(0)));
	}
}

interface Pending {
	resolve(value: unknown): void;
	reject(error: Error): void;
}

const HELLO_TIMEOUT_MS = 30_000;
const STDERR_CAP = 16 * 1024;

/**
 * A framed `hc connect` session: JSON-RPC 2.0 on channel 0, streams on their own
 * channels.
 */
export class HcConnection {
	private stderr = '';

	private constructor(
		readonly executable: string,
		readonly hello: HelloResult,
		private readonly child: ChildProcess,
		stderr: () => string,
	) {
		this.stderr = stderr();
		child.stderr?.on('data', (chunk: Buffer) => {
			this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_CAP);
		});
	}

	static open(executable: string): Promise<HcConnection> {
		return new Promise((resolve, reject) => {
			const child = spawn(executable, ['connect'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
			let stderr = '';
			let settled = false;
			const fail = (error: Error): void => {
				if (!settled) {
					settled = true;
					child.kill();
				}
				reject(error);
			};
			child.stdin?.on('error', () => {
				/* a dead core closes stdin; its exit reports that */
			});
			child.stderr?.on('data', (chunk: Buffer) => {
				stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_CAP);
			});
			child.on('error', fail);
			child.on('exit', (code) => {
				const detail = stderr.trim();
				fail(new Error(`hc connect exited with code ${code ?? 'null'}${detail ? `: ${detail}` : ''}`));
			});

			let buffered = Buffer.alloc(0);
			const onData = (chunk: Buffer): void => {
				buffered = Buffer.concat([buffered, chunk]);
				const at = buffered.indexOf(0x0a);
				if (at < 0) {
					return;
				}
				const line = buffered.subarray(0, at).toString('utf8');
				const rest = Buffer.from(buffered.subarray(at + 1));
				buffered = Buffer.alloc(0);
				try {
					const reply = JSON.parse(line) as { result?: HelloResult; error?: { message?: string; data?: { hint?: string } } };
					if (!reply.result || reply.error) {
						throw new Error(reply.error?.message ?? 'hc sent no hello reply');
					}
					const hello = reply.result;
					if (!hello.framed || !Array.isArray(hello.features) || !hello.features.includes('attach') || !hello.features.includes('events')) {
						throw new Error(`herdr-core ${hello.version} cannot be used: it needs the framed protocol with attach and events`);
					}
					settled = true;
					clearTimeout(timer);
					child.stdout.off('data', onData);
					const conn = new HcConnection(executable, hello, child, () => stderr);
					conn.wire(child, rest);
					resolve(conn);
				} catch (error) {
					fail(error instanceof Error ? error : new Error(String(error)));
				}
			};
			child.stdout.on('data', onData);
			const timer = setTimeout(() => fail(new Error(`hc connect did not answer hello within ${HELLO_TIMEOUT_MS / 1000} s`)), HELLO_TIMEOUT_MS);
			child.stdin.write('{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n');
		});
	}

	private readonly reader = new FrameReader();
	private readonly pending = new Map<number, Pending>();
	private readonly streams = new Map<number, StreamCallbacks>();
	/** Frames that arrived on a channel before anything was registered to read it. */
	private readonly early = new Map<number, Frame[]>();
	private control = Buffer.alloc(0);
	private nextId = 1;
	private gone: Error | null = null;
	private notify: ((message: Record<string, unknown>) => void) | null = null;
	private exitWaiters: Array<() => void> = [];

	/** Notifications: JSON-RPC messages that come unsolicited on channel 0. */
	set onNotification(handler: ((message: Record<string, unknown>) => void) | null) {
		this.notify = handler;
	}

	call<T>(method: string, params?: object): Promise<T> {
		if (this.gone) {
			return Promise.reject(this.gone);
		}
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
			this.write(encodeFrame(0, FrameKind.Data, Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} }), 'utf8')));
		});
	}

	/**
	 * Calls `method`, then reads the channel its result names. Frames the core
	 * already sent on it are replayed first.
	 */
	async openStream<T extends { channel: number }>(method: string, params: object, callbacks: StreamCallbacks): Promise<{ result: T; stream: HcStream }> {
		const result = await this.call<T>(method, params);
		if (this.gone) {
			throw this.gone;
		}
		const channel = result.channel;
		this.streams.set(channel, callbacks);
		const early = this.early.get(channel);
		if (early) {
			this.early.delete(channel);
			for (const frame of early) {
				if (this.streams.get(channel) === callbacks) {
					this.deliver(callbacks, frame);
				}
			}
		}
		return { result, stream: new HcStream(this.write, channel) };
	}

	/** Resolves when the connection has ended. */
	get closed(): Promise<void> {
		if (this.gone) {
			return Promise.resolve();
		}
		return new Promise((resolve) => this.exitWaiters.push(resolve));
	}

	dispose(): void {
		this.child.stdin?.end();
		setTimeout(() => {
			if (this.child.exitCode === null && this.child.signalCode === null) {
				this.child.kill();
			}
		}, 500).unref();
	}

	private wire(child: ChildProcess, rest: Buffer): void {
		child.stdout?.on('data', (chunk: Buffer) => this.read(chunk));
		child.stdin?.on('error', () => {
			/* the exit handler reports the lost core */
		});
		child.on('exit', (code) => {
			const detail = this.stderr.trim();
			this.end(new Error(`the connection to herdr-core closed (hc connect exited with code ${code ?? 'null'}${detail ? `: ${detail}` : ''})`));
		});
		if (rest.length > 0) {
			this.read(rest);
		}
	}

	private read = (chunk: Buffer): void => {
		let frames: Frame[];
		try {
			frames = this.reader.push(chunk);
		} catch (error) {
			this.end(error instanceof Error ? error : new Error(String(error)));
			return;
		}
		for (const frame of frames) {
			if (this.gone) {
				return;
			}
			this.dispatch(frame);
		}
	};

	private dispatch(frame: Frame): void {
		if (frame.channel === 0 && frame.kind === FrameKind.Data) {
			// One frame is one message and carries no line end; lines are only a fallback.
			const text = frame.payload.toString('utf8');
			try {
				this.rpc(JSON.parse(text) as Record<string, unknown>);
				return;
			} catch {
				/* not one whole message: read it as lines below */
			}
			this.control = Buffer.concat([this.control, frame.payload]);
			for (;;) {
				const at = this.control.indexOf(0x0a);
				if (at < 0) {
					break;
				}
				const line = this.control.subarray(0, at).toString('utf8');
				this.control = this.control.subarray(at + 1);
				if (!line.trim()) {
					continue;
				}
				try {
					this.rpc(JSON.parse(line) as Record<string, unknown>);
				} catch {
					/* not JSON: nothing to answer it with */
				}
			}
			return;
		}
		if (frame.channel === 0) {
			if (frame.kind === FrameKind.Close) {
				this.end(new Error('herdr-core closed the connection'));
			}
			return;
		}
		const callbacks = this.streams.get(frame.channel);
		if (callbacks) {
			this.deliver(callbacks, frame);
		} else if (frame.kind === FrameKind.Data || frame.kind === FrameKind.Close) {
			stash(this.early, frame);
		}
	}

	private deliver(callbacks: StreamCallbacks, frame: Frame): void {
		switch (frame.kind) {
			case FrameKind.Data:
				callbacks.data(frame.payload);
				break;
			case FrameKind.Close: {
				if (this.streams.get(frame.channel) === callbacks) {
					this.streams.delete(frame.channel);
					callbacks.close(parseClose(frame.payload));
				}
				break;
			}
			case FrameKind.Resize:
				if (frame.payload.length >= 4) {
					callbacks.resize?.(frame.payload.readUInt16LE(0), frame.payload.readUInt16LE(2));
				}
				break;
			default:
				break;
		}
	}

	private rpc(message: Record<string, unknown>): void {
		const id = message.id;
		if (typeof id === 'number' && this.pending.has(id)) {
			const waiter = this.pending.get(id)!;
			this.pending.delete(id);
			if (message.error) {
				const error = message.error as { code?: number; message?: string; data?: { kind?: string; hint?: string } };
				waiter.reject(new HcRpcError(error.code ?? -32000, error.message ?? 'herdr-core returned an error', error.data?.kind ?? '', error.data?.hint ?? ''));
			} else {
				waiter.resolve(message.result);
			}
			return;
		}
		this.notify?.(message);
	}

	private write = (frame: Buffer): void => {
		if (this.gone) {
			return;
		}
		this.child.stdin?.write(frame);
	};

	private end(error: Error): void {
		if (this.gone) {
			return;
		}
		this.gone = error;
		for (const waiter of this.pending.values()) {
			waiter.reject(error);
		}
		this.pending.clear();
		const streams = [...this.streams.values()];
		this.streams.clear();
		this.early.clear();
		for (const callbacks of streams) {
			callbacks.drop();
		}
		this.dispose();
		const waiters = this.exitWaiters;
		this.exitWaiters = [];
		for (const waiter of waiters) {
			waiter();
		}
	}
}

/** A reply the core sends ahead of its channel's registration; only that moment is expected, so a stash has a cap. */
const EARLY_CAP = 8 << 20;

function stash(early: Map<number, Frame[]>, frame: Frame): void {
	const stashed = early.get(frame.channel) ?? [];
	if (stashed.reduce((sum, f) => sum + f.payload.length, 0) > EARLY_CAP) {
		return;
	}
	stashed.push(frame);
	early.set(frame.channel, stashed);
}

function parseClose(payload: Buffer): Record<string, unknown> | null {
	if (payload.length === 0) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(payload.toString('utf8'));
		return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
