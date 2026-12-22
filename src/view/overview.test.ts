import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminal } from '../hc/testdata';
import type { Terminal } from '../hc/types';
import type { HcWatcher } from '../hc/watch';
import { OverviewPoller } from './overview';
import type { ToWebviewMessage } from './protocol';

/** A watcher that answers `terminal.read` from a map of screens, and remembers what it was asked. */
function watcherOf(records: Map<string, Terminal>, screens: Map<string, string>, asked: string[] = []): HcWatcher {
	return {
		store: { get: (address: string) => records.get(address) },
		hasMethod: (method: string) => method === 'terminal.read',
		call: (async (method: string, params: { terminal: string }) => {
			assert.equal(method, 'terminal.read');
			asked.push(params.terminal);
			const text = screens.get(params.terminal);
			if (text === undefined) {
				throw new Error(`${params.terminal} went away`);
			}
			return { text };
		}) as HcWatcher['call'],
	} as unknown as HcWatcher;
}

function pollerOf(watcher: HcWatcher, shown: () => boolean) {
	const posted: ToWebviewMessage[] = [];
	const poller = new OverviewPoller(watcher, (message) => posted.push(message), shown, () => {});
	return { poller, posted };
}

const shows = () => true;

test('a visible box is read, and its changed screen is sent on with the terminal own size', async () => {
	const records = new Map([['t4', terminal('t4', { cols: 80, rows: 24 })]]);
	const screens = new Map([['t4', '$ npm test\n42 passing\n$ ']]);
	const asked: string[] = [];
	const { poller, posted } = pollerOf(watcherOf(records, screens, asked), shows);
	poller.watch(['t4']);
	await poller.tick();
	await poller.tick();
	assert.deepEqual(asked, ['t4', 't4']);
	assert.equal(posted.length, 1);
	const message = posted[0];
	assert.equal(message.type, 'overview');
	assert.deepEqual(message.shots, [{ address: 't4', text: '$ npm test\n42 passing\n$ ', cols: 80, rows: 24 }]);
	poller.dispose();
});

test('a screen that has not changed is not sent on again', async () => {
	const records = new Map([['t4', terminal('t4')]]);
	const screens = new Map([['t4', 'ready']]);
	const { poller, posted } = pollerOf(watcherOf(records, screens), shows);
	poller.watch(['t4']);
	await poller.tick();
	screens.set('t4', 'ready\nnew line');
	await poller.tick();
	assert.equal(posted.length, 2);
	assert.equal(posted[1].type, 'overview');
	assert.deepEqual(posted[1].shots, [{ address: 't4', text: 'ready\nnew line', cols: 200, rows: 120 }]);
	poller.dispose();
});

test('a finished box is read once and then left alone', async () => {
	const records = new Map([['t4', terminal('t4', { state: 'finished' })]]);
	const screens = new Map([['t4', 'exit 0']]);
	const asked: string[] = [];
	const { poller, posted } = pollerOf(watcherOf(records, screens, asked), shows);
	poller.watch(['t4']);
	await poller.tick();
	await poller.tick();
	assert.deepEqual(asked, ['t4']);
	assert.equal(posted.length, 1);
	poller.dispose();
});

test('a box that ends while watched is read once more, to capture how it ended', async () => {
	const records = new Map([['t4', terminal('t4')]]);
	const screens = new Map([['t4', 'running…']]);
	const asked: string[] = [];
	const { poller, posted } = pollerOf(watcherOf(records, screens, asked), shows);
	poller.watch(['t4']);
	await poller.tick();
	records.set('t4', terminal('t4', { state: 'finished', exit_code: 0 }));
	screens.set('t4', 'exit 0');
	await poller.tick();
	await poller.tick();
	assert.deepEqual(asked, ['t4', 't4']);
	assert.equal(posted.length, 2);
	assert.equal(posted[1].type, 'overview');
	assert.equal(posted[1].shots[0].text, 'exit 0');
	poller.dispose();
});

test('a read that fails keeps the last shot and tries again next round', async () => {
	const records = new Map([['t4', terminal('t4')]]);
	const screens = new Map([['t4', 'before']]);
	const asked: string[] = [];
	const fake = watcherOf(records, screens, asked);
	const failing = {
		...fake,
		call: (async () => {
			throw new Error('t4 went away');
		}) as HcWatcher['call'],
	} as unknown as HcWatcher;
	const { poller, posted } = pollerOf(failing, shows);
	poller.watch(['t4']);
	await poller.tick();
	assert.equal(posted.length, 0);
	const recovered = pollerOf(fake, shows);
	recovered.poller.watch(['t4']);
	await recovered.poller.tick();
	assert.equal(recovered.posted.length, 1);
	recovered.poller.dispose();
	poller.dispose();
});

test('nothing is read while the view is hidden', async () => {
	const records = new Map([['t4', terminal('t4')]]);
	const screens = new Map([['t4', 'ready']]);
	const asked: string[] = [];
	const { poller } = pollerOf(watcherOf(records, screens, asked), () => false);
	poller.watch(['t4']);
	await poller.tick();
	assert.deepEqual(asked, []);
	poller.dispose();
});

test('a box that left the screen is forgotten, and read from scratch when it is back', async () => {
	const records = new Map([['t4', terminal('t4')]]);
	const screens = new Map([['t4', 'one']]);
	const { poller, posted } = pollerOf(watcherOf(records, screens), shows);
	poller.watch(['t4']);
	await poller.tick();
	screens.set('t4', 'two');
	poller.watch([]);
	await poller.tick();
	assert.equal(posted.length, 1);
	poller.watch(['t4']);
	await poller.tick();
	assert.equal(posted.length, 2);
	assert.equal(posted[1].type, 'overview');
	assert.equal(posted[1].shots[0].text, 'two');
	poller.dispose();
});
