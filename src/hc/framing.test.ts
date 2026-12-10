import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { FrameKind, FrameReader, MAX_PAYLOAD, encodeFrame, type Frame } from './framing';

test('a frame is channel, kind and length as little-endian bytes, then its payload', () => {
	const frame = encodeFrame(0x01020304, FrameKind.Credit, Buffer.from([9, 0, 0, 1]));
	assert.deepEqual([...frame], [4, 3, 2, 1, 1, 4, 0, 0, 0, 9, 0, 0, 1]);
});

test('a frame comes back whole from however the bytes arrive', () => {
	const frames = [encodeFrame(7, FrameKind.Data, Buffer.from('hello')), encodeFrame(0, FrameKind.Close, Buffer.alloc(0)), encodeFrame(2, FrameKind.Resize, Buffer.from([200, 0, 50, 0]))];
	const wire = Buffer.concat(frames);
	const reader = new FrameReader();
	const got: Frame[] = [];
	for (const byte of wire) {
		got.push(...reader.push(Buffer.from([byte])));
	}
	assert.deepEqual(
		got.map((f) => [f.channel, f.kind, [...f.payload]]),
		[
			[7, 0, [...Buffer.from('hello')]],
			[0, 2, []],
			[2, 3, [200, 0, 50, 0]],
		],
	);
});

test('a chunk holding halves of two frames keeps only what is unfinished', () => {
	const reader = new FrameReader();
	const first = encodeFrame(1, 0, Buffer.from('ab'));
	assert.deepEqual(reader.push(first.subarray(0, 5)), []);
	assert.equal(reader.pending, 5);
	assert.deepEqual(reader.push(first.subarray(5)), [{ channel: 1, kind: 0, payload: Buffer.from('ab') }]);
	assert.equal(reader.pending, 0);
	const second = encodeFrame(3, 4, Buffer.from([1]));
	assert.deepEqual(reader.push(second.subarray(0, 4)), []);
	assert.equal(reader.pending, 4);
	assert.deepEqual(
		reader.push(second.subarray(4)).map((f) => [f.channel, f.kind, [...f.payload]]),
		[[3, 4, [1]]],
	);
	assert.equal(reader.pending, 0);
});

test('a frame longer than the protocol allows is refused rather than buffered', () => {
	const header = Buffer.alloc(9);
	header.writeUInt32LE(1, 0);
	header.writeUInt32LE(MAX_PAYLOAD + 1, 5);
	assert.throws(() => new FrameReader().push(header), /exceeds/);
});
