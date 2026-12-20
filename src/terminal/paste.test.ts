import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { EXTENSION_OF, PasteMode, asPaste, extensionOf, formatSize, needsRelay, pasteFileName, pasteFolder, question, writePastedImage } from './paste';

test('the extension of a pasted image follows its MIME type; an image type not known is kept as PNG', () => {
	assert.equal(extensionOf('image/png'), 'png');
	assert.equal(extensionOf('image/jpeg'), 'jpg');
	assert.equal(extensionOf('image/gif'), 'gif');
	assert.equal(extensionOf('image/webp'), 'webp');
	assert.equal(extensionOf('image/bmp'), 'bmp');
	assert.equal(extensionOf('image/avif'), 'png');
	assert.deepEqual(Object.keys(EXTENSION_OF).sort(), ['image/bmp', 'image/gif', 'image/jpeg', 'image/png', 'image/webp']);
});

test("the folder of pasted images is the setting's, else one folder of the whole machine under the temporary directory", () => {
	assert.equal(pasteFolder(''), path.join(tmpdir(), 'herdr-core-sidebar'));
	assert.equal(pasteFolder(undefined), path.join(tmpdir(), 'herdr-core-sidebar'));
	assert.equal(pasteFolder('  '), path.join(tmpdir(), 'herdr-core-sidebar'));
	assert.equal(pasteFolder(' D:\\pastes '), path.resolve('D:\\pastes'));
});

test('the name of a pasted image says when, and two in one second differ by their random part', () => {
	const now = new Date(2026, 11, 20, 13, 15, 0);
	assert.equal(pasteFileName('image/png', now, '3fa9c1'), 'paste-20261220-131500-3fa9c1.png');
	assert.equal(pasteFileName('image/jpeg', now, '000000'), 'paste-20261220-131500-000000.jpg');
});

test('an image is written whole into the folder, which is made when it is not there yet', async () => {
	const root = await mkdtemp(path.join(tmpdir(), 'herdr-paste-test-'));
	try {
		const folder = path.join(root, 'pastes');
		const bytes = Uint8Array.from([137, 80, 78, 71, 1, 2, 3]);
		const file = await writePastedImage(folder, 'image/png', bytes);
		assert.equal(path.dirname(file), folder);
		assert.match(path.basename(file), /^paste-\d{8}-\d{6}-[0-9a-f]{6}\.png$/);
		assert.deepEqual([...new Uint8Array(await readFile(file))], [...bytes]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('bracketed paste is on after CSI ? 2004 h and off after CSI ? 2004 l, also when the sequence comes in two pieces', () => {
	const mode = new PasteMode();
	assert.equal(mode.bracketed, false);
	mode.feed('hello \x1b[?2004');
	assert.equal(mode.bracketed, false);
	mode.feed('h! more');
	assert.equal(mode.bracketed, true);
	mode.feed('\x1b[?2004l');
	assert.equal(mode.bracketed, false);
	mode.feed('\x1b[?2');
	mode.feed('004h');
	assert.equal(mode.bracketed, true);
});

test('a paste is wrapped in brackets only while the program asked for it', () => {
	const mode = new PasteMode();
	assert.equal(asPaste(mode, 'a b.png'), 'a b.png');
	mode.feed('\x1b[?2004h');
	assert.equal(asPaste(mode, 'a b.png'), '\x1b[200~a b.png\x1b[201~');
});

test('a paste is relayed only into a terminal whose program runs on another machine than the clipboard', () => {
	assert.equal(needsRelay('t5', undefined), false);
	assert.equal(needsRelay('t5', 'ssh-remote'), true);
	assert.equal(needsRelay('build-box/t7', undefined), true);
	assert.equal(needsRelay('build-box/t7', 'ssh-remote'), true);
});

test('the size is said as a person reads it', () => {
	assert.equal(formatSize(76), '76 B');
	assert.equal(formatSize(2048), '2 KB');
	assert.equal(formatSize(1300000), '1.2 MB');
	assert.equal(formatSize(12 * 1024 * 1024), '12 MB');
});

test('the question names the image, the machine, the folder and the terminal, and says that nothing is written without Copy', () => {
	const one = question([1300000], 'build-box', '/home/me/.cache/herdr-core-sidebar', 'review (build-box/t5)');
	assert.equal(one.message, 'The clipboard holds an image (1.2 MB).\nCopy it to build-box, into /home/me/.cache/herdr-core-sidebar, and paste its path into review (build-box/t5)?\nNothing is written unless you choose Copy.');
	assert.equal(one.copy, 'Copy');
	assert.equal(one.cancel, 'Cancel');
	const two = question([1000000, 500000], 'build-box', 'x', 'y');
	assert.match(two.message, /^The clipboard holds 2 images \(1\.4 MB\)\./);
});
