import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseModeFor, isInside, normalizePath } from './paths';

test('a folder contains itself and what is under it, on both separators', () => {
	const windows = ['C:\\Users\\me\\Projects\\app'];
	assert.equal(isInside(windows, 'C:\\Users\\me\\Projects\\app', 'sensitive'), true);
	assert.equal(isInside(windows, 'c:/users/me/projects/app/src/x', 'sensitive'), false);
	assert.equal(isInside(windows, 'c:/users/me/projects/app/src/x', 'insensitive'), true);
	assert.equal(isInside(windows, 'C:\\Users\\me\\Projects\\app\\', 'insensitive'), true);
});

test('a folder does not contain a sibling whose name starts the same', () => {
	assert.equal(isInside(['/home/me/app'], '/home/me/app2', 'sensitive'), false);
	assert.equal(isInside(['/home/me/app'], '/home/me/ap', 'sensitive'), false);
	assert.equal(isInside(['/home/me/app'], '/home/me/app/x', 'sensitive'), true);
});

test('on Linux the case matters; on Windows and macOS it does not', () => {
	assert.equal(isInside(['/home/me/app'], '/home/me/APP/x', caseModeFor('linux')), false);
	assert.equal(isInside(['/home/me/app'], '/home/me/APP/x', caseModeFor('darwin')), true);
	assert.equal(isInside(['C:\\home\\me\\app'], 'C:\\HOME\\ME\\APP\\X', caseModeFor('win32')), true);
});

test('several folders each count, and a root still contains everything', () => {
	assert.equal(isInside(['/a/b', '/c/d'], '/c/d/e', 'sensitive'), true);
	assert.equal(isInside(['/a/b', '/c/d'], '/c/e', 'sensitive'), false);
	assert.equal(isInside(['/'], '/anywhere', 'sensitive'), true);
	assert.equal(normalizePath('/a/b/', 'sensitive'), '/a/b');
	assert.equal(normalizePath('/', 'sensitive'), '/');
});
