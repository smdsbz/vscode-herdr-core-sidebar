import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SeenLog } from './seen';
import { terminal } from './testdata';
import { SEEN_LABEL, seenTurn, statusDot, urgentDot } from './types';

const seen = (turn: number): Record<string, string> => ({ [SEEN_LABEL]: String(turn) });
/** An agent of `t1` that reported `word`, at its `turn`th, with the labels and the making time given. */
const finished = (turn: number, word = 'done', labels?: Record<string, string>, created_ms?: number) =>
	terminal('t1', { turn, status: { state: word, app: 'claude' }, ...(labels ? { labels } : {}), ...(created_ms === undefined ? {} : { created_ms }) });

test('a turn that ended and nobody looked at is done; one that was looked at is idle', () => {
	assert.equal(statusDot(finished(1), 0), 'done');
	assert.equal(statusDot(finished(1), 1), 'idle');
	assert.equal(statusDot(finished(1)), 'idle', 'nothing known is not held against the terminal');
	assert.equal(statusDot(finished(2, 'idle', seen(1))), 'done', 'a turn that ended in idle, as an interrupted one, counts too');
	assert.equal(statusDot(finished(2, 'idle', seen(2))), 'idle');
	assert.equal(statusDot(finished(1, 'paused', seen(0))), 'done', "a word of the program's own follows the same rule");
});

test('a terminal that needs someone, or is working, is shown as it says, whatever was seen', () => {
	for (const word of ['working', 'blocked', 'error']) {
		assert.equal(statusDot(terminal('t1', { turn: 3, labels: seen(0), status: { state: word } }), 0), word);
	}
	assert.equal(statusDot(terminal('t1', { turn: 3 }), 0), 'none', 'a program that reports nothing');
	assert.equal(statusDot(terminal('t1', { turn: 1, state: 'finished', status: { state: 'done' } }), 0), 'none', 'ended');
	assert.equal(statusDot(undefined, 0), 'none');
});

test('what was looked at no longer counts as news, next to what was not', () => {
	assert.equal(urgentDot([statusDot(finished(1), 1), 'working']), 'working');
	assert.equal(urgentDot([statusDot(finished(1), 0), 'working']), 'done');
});

test('the label is read as a turn, or as nothing', () => {
	assert.equal(seenTurn(terminal('t1', { labels: seen(4) })), 4);
	assert.equal(seenTurn(terminal('t1', { labels: { [SEEN_LABEL]: '' } })), null);
	assert.equal(seenTurn(terminal('t1', { labels: { [SEEN_LABEL]: 'soon' } })), null);
	assert.equal(seenTurn(terminal('t1', { labels: { [SEEN_LABEL]: '-1' } })), null);
	assert.equal(seenTurn(terminal('t1')), null);
	assert.equal(seenTurn(undefined), null);
});

test('a terminal no client shares is seen up to the turn it was first listed at', () => {
	const log = new SeenLog();
	log.listed(finished(28));
	assert.equal(statusDot(finished(28), log.of(finished(28))), 'idle', 'already finished when it was listed: nobody can tell whether it was looked at');
	assert.equal(statusDot(finished(29), log.of(finished(29))), 'done', 'a turn that ends after it was listed');
});

test('what the label says was seen, was seen, whoever wrote it', () => {
	const log = new SeenLog();
	assert.equal(log.of(finished(5, 'done', seen(4))), 4);
	assert.equal(log.of(finished(4, 'done', seen(4))), 4);
});

test('a turn seen here counts at once, until the core tells the label back', () => {
	const log = new SeenLog();
	log.listed(finished(0));
	assert.equal(statusDot(finished(1), log.of(finished(1))), 'done');
	log.saw('t1', 1);
	assert.equal(statusDot(finished(1), log.of(finished(1))), 'idle', 'the label is not written back yet, and the turn is seen here all the same');
	log.told('t1', finished(1, 'done', seen(0)));
	assert.equal(statusDot(finished(1), log.of(finished(1))), 'idle', 'labels from before the core applied the write');
	log.told('t1', finished(1, 'done', seen(1)));
	assert.equal(log.of(finished(1, 'done', seen(1))), 1);
	log.told('t1', finished(1, 'done', seen(0)));
	assert.equal(statusDot(finished(1), log.of(finished(1))), 'done', 'marked unread by another client');
});

test('a write that failed leaves what the core says', () => {
	const log = new SeenLog();
	log.listed(finished(0));
	log.saw('t1', 1);
	log.failed('t1');
	assert.equal(statusDot(finished(1), log.of(finished(1))), 'done');
});

test('a terminal that is gone, or another one at its address, starts over', () => {
	const log = new SeenLog();
	log.listed(finished(5, 'done', undefined, 10));
	log.saw('t1', 5);
	log.forgot('t1');
	assert.equal(log.of(finished(6, 'done', undefined, 10)), 6, 'listed again once it is gone');
	assert.equal(log.of(finished(0, 'done', undefined, 11)), 0, 'a terminal made since, at the same address');
});

test('a fresh snapshot replaces what was only written', () => {
	const log = new SeenLog();
	log.listed(finished(0));
	log.saw('t1', 1);
	log.replaced();
	assert.equal(log.of(finished(1)), 0);
});
