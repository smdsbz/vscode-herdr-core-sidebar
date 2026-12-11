import { seenTurn, type Terminal } from './types';

/**
 * What the person has seen of each terminal, as herdr's `herdr.seen` label tells every client
 * (herdr-app's `docs/labels.md`), with what only this client knows yet: a terminal that no client
 * shares is taken as seen up to the turn it was first listed at, and a turn just seen here counts
 * at once, before the core tells the label back.
 */
export class SeenLog {
	/** Terminals no client shares: the turn each was first listed at, and when each was made. */
	private readonly first = new Map<string, { created: number; turn: number }>();
	/** The `herdr.seen` written for a terminal, which the core has not told back yet. */
	private readonly written = new Map<string, number>();

	/** A terminal is listed: one no client shares is seen up to the turn it has now. */
	listed(t: Terminal): void {
		if (seenTurn(t) === null && !this.first.has(t.address)) {
			this.first.set(t.address, { created: t.created_ms, turn: t.turn ?? 0 });
		}
	}

	/** The last turn a person looked at; null when the terminal is gone. */
	of(t: Terminal | undefined): number | null {
		if (!t) {
			return null;
		}
		let shared = seenTurn(t);
		if (shared === null) {
			let known = this.first.get(t.address);
			if (!known || known.created !== t.created_ms) {
				known = { created: t.created_ms, turn: t.turn ?? 0 };
				this.first.set(t.address, known);
			}
			shared = known.turn;
		}
		const pending = this.written.get(t.address);
		return pending === undefined ? shared : Math.max(shared, pending);
	}

	/** The person looks at the terminal: from now its turn is seen, until the core says so itself. */
	saw(address: string, turn: number): void {
		this.written.set(address, turn);
	}

	/** What the core says of a terminal now: a turn it tells back is no longer only ours. */
	told(address: string, t: Terminal | undefined): void {
		const pending = this.written.get(address);
		if (pending !== undefined && (!t || (seenTurn(t) ?? -1) >= pending)) {
			this.written.delete(address);
		}
	}

	/** The label could not be written: what the core says stands. */
	failed(address: string): void {
		this.written.delete(address);
	}

	/** The terminal is gone. */
	forgot(address: string): void {
		this.first.delete(address);
		this.written.delete(address);
	}

	/** A fresh snapshot replaced the table: it says what the core kept of every write. */
	replaced(): void {
		this.written.clear();
	}
}
