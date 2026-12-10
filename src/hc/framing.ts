import { Buffer } from 'node:buffer';

export const FRAME_HEADER = 9;
export const MAX_PAYLOAD = 16 << 20;

export const FrameKind = {
	Data: 0,
	Credit: 1,
	Close: 2,
	Resize: 3,
	Focus: 4,
	Facts: 5,
	AutomaticInput: 6,
} as const;

export interface Frame {
	readonly channel: number;
	readonly kind: number;
	readonly payload: Buffer;
}

export function encodeFrame(channel: number, kind: number, payload: Buffer): Buffer {
	const frame = Buffer.allocUnsafe(FRAME_HEADER + payload.length);
	frame.writeUInt32LE(channel >>> 0, 0);
	frame.writeUInt8(kind, 4);
	frame.writeUInt32LE(payload.length, 5);
	payload.copy(frame, FRAME_HEADER);
	return frame;
}

/** Pulls whole frames out of a byte stream that arrives in arbitrary pieces. */
export class FrameReader {
	private chunks: Buffer[] = [];
	private buffered = 0;

	push(chunk: Buffer): Frame[] {
		this.chunks.push(chunk);
		this.buffered += chunk.length;
		const frames: Frame[] = [];
		for (;;) {
			if (this.buffered < FRAME_HEADER) {
				break;
			}
			const header = this.peek(FRAME_HEADER);
			const channel = header.readUInt32LE(0);
			const kind = header.readUInt8(4);
			const length = header.readUInt32LE(5);
			if (length > MAX_PAYLOAD) {
				throw new Error(`frame of ${length} bytes exceeds ${MAX_PAYLOAD}`);
			}
			if (this.buffered < FRAME_HEADER + length) {
				break;
			}
			this.discard(FRAME_HEADER);
			frames.push({ channel, kind, payload: this.take(length) });
		}
		return frames;
	}

	/** Bytes received that do not yet make whole frames. */
	get pending(): number {
		return this.buffered;
	}

	private peek(count: number): Buffer {
		const first = this.chunks[0];
		return first.length >= count ? first.subarray(0, count) : Buffer.concat(this.chunks).subarray(0, count);
	}

	private discard(count: number): void {
		this.take(count);
	}

	private take(count: number): Buffer {
		if (count === 0) {
			return Buffer.alloc(0);
		}
		const first = this.chunks[0];
		if (first.length > count) {
			this.chunks[0] = first.subarray(count);
			this.buffered -= count;
			return first.subarray(0, count);
		}
		this.chunks.shift();
		this.buffered -= first.length;
		const head = first;
		const rest = count - first.length;
		return rest > 0 ? Buffer.concat([head, this.take(rest)]) : head;
	}
}
