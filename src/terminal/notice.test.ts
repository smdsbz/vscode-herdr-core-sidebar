import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closedMessage, exitedMessage, goneMessage, NoticeTracker, noticeFor, noticeMessage, noticeParts } from './notice';

/** A tracker over terminals whose status words the test sets, as the core's events would. */
function tracked() {
	const words = new Map<string, string | undefined>();
	const tracker = new NoticeTracker((address) => words.get(address));
	const set = (address: string, state: string | undefined): void => {
		if (state === undefined) {
			words.delete(address);
		} else {
			words.set(address, state);
		}
	};
	return {
		tracker,
		set,
		status: (address: string, state: string | undefined) => {
			set(address, state);
			return tracker.changed({ type: 'status', terminal: address });
		},
		other: (type: string, address: string) => tracker.changed({ type, terminal: address }),
	};
}

test('arriving at done, blocked or error is told; staying there, leaving it and every other word is not', () => {
	assert.equal(noticeFor('working', 'done'), 'done');
	assert.equal(noticeFor('working', 'blocked'), 'blocked');
	assert.equal(noticeFor(undefined, 'error'), 'error');
	assert.equal(noticeFor('blocked', 'blocked'), null);
	assert.equal(noticeFor('done', 'idle'), null);
	assert.equal(noticeFor('blocked', undefined), null);
	assert.equal(noticeFor('working', 'working'), null);
	assert.equal(noticeFor('idle', 'working'), null);
});

test('only a terminal attached in VS Code is told, and each arrival once', () => {
	const { tracker, status } = tracked();
	assert.deepEqual(status('t4', 'working'), null);
	tracker.attached('t4');
	assert.deepEqual(status('t4', 'blocked'), { address: 't4', kind: 'blocked' });
	assert.deepEqual(status('t4', 'blocked'), null);
	assert.deepEqual(status('t4', 'done'), { address: 't4', kind: 'done' });
	tracker.detached('t4');
	assert.deepEqual(status('t4', 'working'), null);
	assert.deepEqual(status('t4', 'error'), null);
});

test('the word a terminal had when it was attached is its starting point: arriving there again is told', () => {
	const { tracker, set, status } = tracked();
	set('t5', 'blocked');
	tracker.attached('t5');
	assert.deepEqual(status('t5', 'blocked'), null);
	assert.deepEqual(status('t5', 'working'), null);
	assert.deepEqual(status('t5', 'blocked'), { address: 't5', kind: 'blocked' });
});

test('what changed while the table was read anew is not told; a terminal gone from VS Code is forgotten', () => {
	const { tracker, set, status } = tracked();
	set('t4', 'working');
	tracker.attached('t4');
	tracker.attached('t6');
	set('t4', 'blocked');
	tracker.replaced(['t4']);
	assert.deepEqual(status('t4', 'blocked'), null);
	assert.deepEqual(status('t4', 'working'), null);
	assert.deepEqual(status('t4', 'blocked'), { address: 't4', kind: 'blocked' });
	assert.deepEqual(status('t6', 'done'), null);
});

test('an event that is not a status report moves the starting point without telling', () => {
	const { tracker, set, status, other } = tracked();
	set('t7', 'working');
	tracker.attached('t7');
	set('t7', 'blocked');
	assert.deepEqual(other('restarted', 't7'), null);
	assert.deepEqual(status('t7', 'blocked'), null);
});

test('a toast names a terminal by its name, else by its program, then says what the agent said', () => {
	assert.equal(noticeMessage('review (build-box/t4)', 'blocked', 'Allow this command?'), 'review (build-box/t4) is blocked: Allow this command?');
	assert.equal(noticeMessage('claude (t7)', 'done', 'All tests pass'), 'claude (t7) is done: All tests pass');
	assert.equal(noticeMessage('watch (build-box/t5)', 'error', 'exit code 1'), 'watch (build-box/t5) reported an error: exit code 1');
	assert.equal(noticeMessage('claude (t7)', 'done'), 'claude (t7) is done');
	assert.equal(noticeMessage('claude (t7)', 'done', '  \n'), 'claude (t7) is done');
	assert.equal(goneMessage('review (build-box/t4)'), 'Could not open review (build-box/t4): the terminal no longer exists.');
});

test('nothing in a toast becomes a link that runs a command', () => {
	assert.equal(noticeMessage('claude (t7)', 'done', 'See [x](command:workbench.action.files.newUntitledFile)'), 'claude (t7) is done: See [x]\u200B(command:workbench.action.files.newUntitledFile)');
	assert.equal(goneMessage('a](b').includes(']('), false);
});

test('for a notification of the operating system the same words split into a title and a body, as they are typed', () => {
	assert.deepEqual(noticeParts('review (build-box/t4)', 'blocked', 'Allow this command?'), { title: 'review (build-box/t4) is blocked', body: 'Allow this command?' });
	assert.deepEqual(noticeParts('claude (t7)', 'done', '  All tests pass \n'), { title: 'claude (t7) is done', body: 'All tests pass' });
	assert.deepEqual(noticeParts('watch (build-box/t5)', 'error'), { title: 'watch (build-box/t5) reported an error', body: '' });
	assert.deepEqual(noticeParts('claude (t7)', 'done', 'See [x](command:x)'), { title: 'claude (t7) is done', body: 'See [x](command:x)' });
});

test('a terminal that ended by exiting with another code says it with the code', () => {
	assert.equal(exitedMessage('agent-fail.sh (t9)', 3), 'agent-fail.sh (t9) exited with code 3.');
	assert.equal(exitedMessage('a](b', 1).includes(']('), false);
});

test('a terminal that was killed is said to be closed', () => {
	assert.equal(closedMessage('review (build-box/t4)'), 'review (build-box/t4) was closed.');
	assert.equal(closedMessage('a](b').includes(']('), false);
});
