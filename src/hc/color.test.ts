import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHexColor } from './color';

test('colors become #rrggbb, and what is not a hex color stays unknown', () => {
	assert.equal(parseHexColor('#1e1e1e'), '#1e1e1e');
	assert.equal(parseHexColor('#AbC'), '#aabbcc');
	assert.equal(parseHexColor('#aabbcc80'), '#aabbcc');
	assert.equal(parseHexColor('#aabbccd'), null);
	assert.equal(parseHexColor(''), null);
	assert.equal(parseHexColor(null), null);
	assert.equal(parseHexColor(undefined), null);
	assert.equal(parseHexColor('terminal.background'), null);
});
