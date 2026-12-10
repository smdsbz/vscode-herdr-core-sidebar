import { isRecord, type Foreground, type Status, type Terminal } from './types';

/** One `event` notification from `events.subscribe`. */
export interface EventParams {
	seq?: number;
	type: string;
	terminal?: string;
	machine?: string | null;
	data?: unknown;
}

/**
 * Every terminal the core has told us about, live and finished, kept current by
 * applying events to a snapshot.
 */
export class TerminalStore {
	private readonly records = new Map<string, Terminal>();

	replace(terminals: readonly Terminal[]): void {
		this.records.clear();
		for (const t of terminals) {
			if (t && typeof t.address === 'string') {
				this.records.set(t.address, t);
			}
		}
	}

	/** In the core's order. */
	all(): Terminal[] {
		return [...this.records.values()];
	}

	get(address: string): Terminal | undefined {
		return this.records.get(address);
	}

	apply(event: EventParams): void {
		const address = event.terminal;
		if (event.type === 'doc' || !address) {
			return;
		}
		switch (event.type) {
			case 'created':
			case 'restarted': {
				const record = event.data;
				if (isRecord(record) && record.address === address) {
					this.records.set(address, record as unknown as Terminal);
				}
				return;
			}
			case 'removed':
				this.records.delete(address);
				return;
		}
		const t = this.records.get(address);
		if (!t) {
			return;
		}
		const data: Record<string, unknown> = isRecord(event.data) ? event.data : {};
		switch (event.type) {
			case 'lost':
				t.reason = pick(data.reason, t.reason);
				t.exit_code = pick(data.exit_code, t.exit_code);
				t.signal = pick(data.signal, t.signal);
				t.finished_ms = null;
				t.pid = null;
				t.foreground = null;
				break;
			case 'finished':
				t.state = 'finished';
				t.reason = pick(data.reason, t.reason);
				t.exit_code = pick(data.exit_code, t.exit_code);
				t.signal = pick(data.signal, t.signal);
				t.finished_ms = pick(data.finished_ms, t.finished_ms);
				t.foreground = null;
				t.status = null;
				break;
			case 'keep':
				t.keep = data.keep === true;
				break;
			case 'status':
				t.status = 'status' in data ? (data.status as Status | null) ?? null : t.status;
				if ('records' in data) {
					t.records = isRecord(data.records) ? (data.records as Record<string, Status>) : {};
				}
				if (typeof data.reported === 'boolean') {
					t.reported = data.reported;
				}
				if ('status_ms' in data) {
					t.status_ms = (data.status_ms as number | null) ?? null;
				}
				break;
			case 'turn':
				if (typeof data.turn === 'number') {
					t.turn = data.turn;
				}
				break;
			case 'title':
				if (typeof data.title === 'string') {
					t.title = data.title;
				}
				break;
			case 'labels':
				if (isRecord(data.labels)) {
					t.labels = data.labels as Record<string, string>;
				}
				// A terminal that starts matching a filter comes with its whole record; ours matches all.
				break;
			case 'size':
				if (typeof data.cols === 'number') {
					t.cols = data.cols;
				}
				if (typeof data.rows === 'number') {
					t.rows = data.rows;
				}
				break;
			case 'foreground':
				t.foreground = isRecord(event.data) ? (event.data as unknown as Foreground) : null;
				break;
		}
	}
}

/** A field the event carries, else the one already known. */
function pick<T>(value: unknown | undefined, known: T): T {
	return value === undefined ? known : (value as T);
}
