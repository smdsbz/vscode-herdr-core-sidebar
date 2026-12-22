import type { HcWatcher } from '../hc/watch';
import type { OverviewShot, ToWebviewMessage } from './protocol';

/** How often the screen behind a visible box is read again. */
const REFRESH_MS = 3000;

/**
 * The screens behind the boxes on screen: read every few seconds through
 * `terminal.read`, which only looks and takes no part in the terminal, so its
 * size never changes for this. A screen that has not changed is not sent on.
 */
export class OverviewPoller {
	private watching = new Set<string>();
	private finishedRead = new Set<string>();
	private sent = new Map<string, string>();
	private timer: ReturnType<typeof setInterval> | undefined;
	private running: Promise<void> | null = null;

	constructor(
		private readonly watcher: HcWatcher,
		private readonly post: (message: ToWebviewMessage) => void,
		private readonly shown: () => boolean,
		private readonly log: (message: string) => void,
	) {}

	/** The boxes on screen now; a box that left is read no more, and read from scratch when it is back. */
	watch(addresses: readonly string[]): void {
		this.watching = new Set(addresses);
		for (const address of [...this.sent.keys()]) {
			if (!this.watching.has(address)) {
				this.sent.delete(address);
				this.finishedRead.delete(address);
			}
		}
		this.timer ??= setInterval(() => void this.tick(), REFRESH_MS);
		void this.tick();
	}

	/** One round of reads; what came back changed is sent on, with the terminal's own size. A round due while one is under way joins it instead of passing it by. */
	async tick(): Promise<void> {
		if (!this.running) {
			this.running = this.readRound().finally(() => {
				this.running = null;
			});
		}
		return this.running;
	}

	private async readRound(): Promise<void> {
		if (!this.shown() || this.watching.size === 0 || !this.watcher.hasMethod('terminal.read')) {
			return;
		}
		const shots: OverviewShot[] = [];
		for (const address of this.watching) {
			const record = this.watcher.store.get(address);
			// A finished screen cannot change: it is read once, to capture how the program ended, and left alone.
			const finished = record?.state !== 'live';
			if (!record || (finished && this.finishedRead.has(address))) {
				continue;
			}
			const text = await this.watcher
				.call<{ text: string }>('terminal.read', { terminal: address, lines: 0 })
				.then((read) => read.text)
				.catch((error: unknown) => {
					this.log(`no overview of ${address}: ${error instanceof Error ? error.message : String(error)}`);
					return undefined;
				});
			if (text === undefined || text === this.sent.get(address)) {
				continue;
			}
			this.sent.set(address, text);
			if (finished) {
				this.finishedRead.add(address);
			}
			shots.push({ address, text, cols: Math.max(1, record.cols), rows: Math.max(1, record.rows) });
		}
		if (shots.length > 0) {
			this.post({ type: 'overview', shots });
		}
	}

	dispose(): void {
		if (this.timer) {
			clearInterval(this.timer);
		}
		this.timer = undefined;
	}
}
