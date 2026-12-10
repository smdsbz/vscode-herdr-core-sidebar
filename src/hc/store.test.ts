import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TerminalStore, type EventParams } from './store';
import { terminal } from './testdata';

function withTerminal(): { store: TerminalStore; apply: (type: string, data?: unknown) => void } {
	const store = new TerminalStore();
	store.replace([terminal('t5', { keep: true, pid: 77, foreground: { pid: 77, name: 'bash', argv: ['/bin/bash'], cwd: '/root' } })]);
	return {
		store,
		apply: (type, data) => store.apply({ type, terminal: 't5', data } satisfies EventParams),
	};
}

test('a snapshot keeps the core order and events change only what they name', () => {
	const { store, apply } = withTerminal();
	store.replace([terminal('t9'), terminal('t5', { labels: { where: 'app / 1' } })]);
	assert.deepEqual(
		store.all().map((t) => t.address),
		['t9', 't5'],
	);
	apply('status', { status: { state: 'working', app: 'claude' }, records: { child: { state: 'idle' } }, reported: true, status_ms: 12 });
	apply('turn', { turn: 3, state: 'done' });
	apply('title', { title: 'building' });
	apply('labels', { labels: { where: 'app / 1', 'herdr.seen': '3' } });
	apply('size', { cols: 120, rows: 40 });
	const t = store.get('t5');
	assert.equal(t?.status?.state, 'working');
	assert.deepEqual(Object.keys(t?.records ?? {}), ['child']);
	assert.equal(t?.reported, true);
	assert.equal(t?.status_ms, 12);
	assert.equal(t?.turn, 3);
	assert.equal(t?.title, 'building');
	assert.equal(t?.labels['herdr.seen'], '3');
	assert.equal(`${t?.cols}x${t?.rows}`, '120x40');
	assert.equal(t?.labels.where, 'app / 1');
});

test('a lost kept terminal stays live and waits for a new shell; restarted replaces it', () => {
	const { store, apply } = withTerminal();
	apply('lost', { reason: 'signaled', exit_code: null, signal: null, finished_ms: null });
	let t = store.get('t5');
	assert.equal(t?.state, 'live');
	assert.equal(t?.reason, 'signaled');
	assert.equal(t?.pid, null);
	assert.equal(t?.foreground, null);
	assert.equal(t?.keep, true);
	apply('restarted', terminal('t5', { pid: 99 }));
	t = store.get('t5');
	assert.equal(t?.pid, 99);
	assert.equal(t?.reason, undefined);
});

test('a finished terminal records how it ended and loses its program; removed deletes it', () => {
	const { store, apply } = withTerminal();
	apply('finished', { reason: 'exited', exit_code: 3, signal: null, finished_ms: 1000 });
	const t = store.get('t5');
	assert.equal(t?.state, 'finished');
	assert.equal(t?.exit_code, 3);
	assert.equal(t?.status, null);
	assert.equal(t?.foreground, null);
	apply('removed', {});
	assert.equal(store.get('t5'), undefined);
});

test('events about a terminal that is not known add it only when they carry its record', () => {
	const store = new TerminalStore();
	store.apply({ type: 'title', terminal: 't1', data: { title: 'x' } });
	assert.equal(store.get('t1'), undefined);
	store.apply({ type: 'created', terminal: 't1', data: terminal('t1', { title: 'x' }) });
	assert.equal(store.get('t1')?.title, 'x');
	store.apply({ type: 'doc', data: { name: 'herdr-app' } });
	store.apply({ type: 'foreground', terminal: 't1', data: null });
	assert.equal(store.get('t1')?.foreground, null);
});
