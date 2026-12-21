/** A status change that is worth telling the person about. */
export type NoticeKind = 'done' | 'blocked' | 'error';

/** The change from one status word to another, when it is worth telling. */
export function noticeFor(before: string | undefined, after: string | undefined): NoticeKind | null {
	if (after === before) {
		return null;
	}
	return after === 'done' || after === 'blocked' || after === 'error' ? after : null;
}

/** Something to tell, and the terminal it is about. */
export interface Notice {
	address: string;
	kind: NoticeKind;
}

/**
 * Which status changes are told: those of attached terminals only, from the word each had when it was
 * attached, so that opening a blocked agent tells nothing. A table read anew is a fresh starting point,
 * so that what changed meanwhile tells nothing either.
 */
export class NoticeTracker {
	private readonly lastWord = new Map<string, string | undefined>();

	constructor(private readonly wordOf: (address: string) => string | undefined) {}

	attached(address: string): void {
		this.lastWord.set(address, this.wordOf(address));
	}

	detached(address: string): void {
		this.lastWord.delete(address);
	}

	replaced(attached: Iterable<string>): void {
		const kept = new Set(attached);
		for (const address of [...this.lastWord.keys()]) {
			if (!kept.has(address)) {
				this.lastWord.delete(address);
			}
		}
		for (const address of kept) {
			this.lastWord.set(address, this.wordOf(address));
		}
	}

	/** Called once the event is applied: what to tell, or null. */
	changed(event: { type: string; terminal?: string }): Notice | null {
		const address = event.terminal;
		if (!address || !this.lastWord.has(address)) {
			return null;
		}
		const before = this.lastWord.get(address);
		const after = this.wordOf(address);
		this.lastWord.set(address, after);
		const kind = event.type === 'status' ? noticeFor(before, after) : null;
		return kind ? { address, kind } : null;
	}
}

const SAID: Record<NoticeKind, string> = { done: 'is done', blocked: 'is blocked', error: 'reported an error' };

/** A notification as the operating system shows it: a line, and what comes under it. */
export interface NoticeParts {
	title: string;
	body: string;
}

/** "name (address) is blocked" over what the agent said, or alone. */
export function noticeParts(subject: string, kind: NoticeKind, said: string | undefined = ''): NoticeParts {
	const words = said?.trim();
	return { title: `${subject} ${SAID[kind]}`, body: words ? words : '' };
}

/** "name (address) is blocked: what the agent said", as one line for a notification of the window. */
export function noticeMessage(subject: string, kind: NoticeKind, said: string | undefined = ''): string {
	const { title, body } = noticeParts(subject, kind, said);
	return asTyped(body ? `${title}: ${body}` : title);
}

/** "name (address) exited with code 3." */
export function exitedMessage(subject: string, code: number): string {
	return asTyped(`${subject} exited with code ${code}.`);
}

export function goneMessage(subject: string): string {
	return asTyped(`Could not open ${subject}: the terminal no longer exists.`);
}

/** "name (address) was closed." */
export function closedMessage(subject: string): string {
	return asTyped(`${subject} was closed.`);
}

/**
 * A notification turns "[x](command:…)" into a link that runs when clicked, and the agent's words are
 * the agent's: a zero-width space keeps "](" from forming a link, and is not seen.
 */
export function asTyped(text: string): string {
	return text.replace(/\]\(/g, ']\u200B(');
}
