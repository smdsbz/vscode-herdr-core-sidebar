import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { EXTENSION_OF, PasteMode, asPaste, extensionOf, fileQuestion, formatSize, needsRelay, normalizeFiles, pasteDecision, pasteFileName, pasteFolder, pastePaths, pathLikeText, pathsMatchText, question, writePastedImage, type ClipboardFilesAnswer } from './paste';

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

test('a helper answer is normalized: files kept whole, junk falls back to empty with defaults', () => {
	const good = normalizeFiles({ files: [{ path: 'C:\\a.pdf', bytes: 3 }, { path: 5, bytes: 'x' }], dirs: 2, error: 'late' });
	assert.deepEqual(good, { files: [{ path: 'C:\\a.pdf', bytes: 3 }], dirs: 2, error: 'late' });
	assert.deepEqual(normalizeFiles(undefined), { files: [], dirs: 0, error: undefined });
	assert.deepEqual(normalizeFiles('no'), { files: [], dirs: 0, error: undefined });
	assert.deepEqual(normalizeFiles({ files: 'no' }), { files: [], dirs: 0, error: undefined });
	assert.deepEqual(normalizeFiles({ files: [null, 'x'] }), { files: [], dirs: 0, error: undefined });
});

test('the decision: plain text is never delivered, matching or fileless clipboards are, a helper failure is said', () => {
	const files: ClipboardFilesAnswer = { files: [{ path: 'C:\\a.pdf', bytes: 1 }], dirs: 0 };
	assert.deepEqual(pasteDecision('plain words', null), { kind: 'own' });
	assert.deepEqual(pasteDecision('plain words', { ...files, error: 'denied' }), { kind: 'own' });
	assert.deepEqual(pasteDecision('"C:\\a.pdf"', files), { kind: 'files', files: files.files, dirs: 0 });
	assert.deepEqual(pasteDecision('C:\\a.pdf', files), { kind: 'files', files: files.files, dirs: 0 });
	assert.deepEqual(pasteDecision('"C:\\other.pdf"', files), { kind: 'own' });
	assert.deepEqual(pasteDecision('"C:\\a.pdf"', { files: [], dirs: 0 }), { kind: 'own' });
	assert.deepEqual(pasteDecision('"C:\\a.pdf"', { files: [], dirs: 0, error: 'denied' }), { kind: 'own', warning: 'the clipboard helper could not read the files: denied' });
	assert.deepEqual(pasteDecision('', files), { kind: 'files', files: files.files, dirs: 0 });
	assert.deepEqual(pasteDecision('', { files: [], dirs: 0 }), { kind: 'own' });
	assert.deepEqual(pasteDecision('', { files: [], dirs: 0, error: 'denied' }), { kind: 'own', warning: 'the clipboard helper could not read the files: denied' });
	const many = { files: [{ path: 'C:\\a.pdf', bytes: 1 }, { path: 'C:\\b.pdf', bytes: 2 }], dirs: 3 };
	assert.deepEqual(pasteDecision('', many), { kind: 'files', files: many.files, dirs: 3 });
});

test('the question names the image, the machine, the folder and the terminal, and says that nothing is written without Copy', () => {
	const one = question([1300000], 'build-box', '/home/me/.cache/herdr-core-sidebar', 'review (build-box/t5)');
	assert.equal(one.message, 'The clipboard holds an image (1.2 MB).\nCopy it to build-box, into /home/me/.cache/herdr-core-sidebar, and paste its path into review (build-box/t5)?\nNothing is written unless you choose Copy.');
	assert.equal(one.copy, 'Copy');
	const two = question([1000000, 500000], 'build-box', 'x', 'y');
	assert.match(two.message, /^The clipboard holds 2 images \(1\.4 MB\)\./);
});

test('pasted paths are space-joined, and a path with whitespace is quoted whole', () => {
	assert.equal(pastePaths(['C:\\a.pdf', 'C:\\b.txt']), 'C:\\a.pdf C:\\b.txt');
	assert.equal(pastePaths(['C:\\my files\\a.pdf']), '"C:\\my files\\a.pdf"');
	assert.equal(pastePaths([]), '');
});

test('path-like text is lines of local paths and nothing else', () => {
	assert.equal(pathLikeText('"C:\\a.pdf"'), true);
	assert.equal(pathLikeText('C:\\a.pdf'), true);
	assert.equal(pathLikeText('"C:\\my files\\a.pdf"\r\n"C:\\my files\\b.pdf"'), true);
	assert.equal(pathLikeText('\\\\server\\share\\a.pdf'), true);
	assert.equal(pathLikeText('hello world'), false);
	assert.equal(pathLikeText(''), false);
	assert.equal(pathLikeText('see C:\\a.pdf for details'), false);
	assert.equal(pathLikeText('C:\\a.pdf\nand then some'), false);
});

test('the text matches the drop list when the unquoted lines are the same paths', () => {
	const files = [{ path: 'C:\\a.pdf', bytes: 1 }, { path: 'C:\\my files\\b.txt', bytes: 2 }];
	assert.equal(pathsMatchText('"C:\\a.pdf"\r\n"C:\\my files\\b.txt"', files), true);
	assert.equal(pathsMatchText('C:\\my files\\b.txt\n"C:\\a.pdf"', files), true);
	assert.equal(pathsMatchText('"C:\\a.pdf"', files), false);
	assert.equal(pathsMatchText('C:\\a.pdf\nC:\\other.pdf', files), false);
	assert.equal(pathsMatchText('hello', files), false);
});

test('the file question names the files, the folders left behind, the machine, the folder and the terminal', () => {
	const one = fileQuestion(['report.pdf'], 1300000, 0, 'build-box', "hc's files folder for far", 'review (build-box/t5)');
	assert.equal(one.message, 'The clipboard holds 1 file (report.pdf; 1.2 MB in all).\nCopy it to build-box, into hc\'s files folder for far, and paste its path into review (build-box/t5)?\nNothing is written unless you choose Copy.');
	assert.equal(one.copy, 'Copy');
	const three = fileQuestion(['a.pdf', 'b.docx', 'c.txt'], 1300000, 0, 'build-box', 'folder', 'review');
	assert.equal(three.message, 'The clipboard holds 3 files (a.pdf, b.docx, and 1 more; 1.2 MB in all).\nCopy them to build-box, into folder, and paste their paths into review?\nNothing is written unless you choose Copy.');
	const many = fileQuestion(['a.pdf', 'b.docx', 'c.txt', 'd.pdf'], 10, 0, 'm', 'f', 't');
	assert.match(many.message, /\(a\.pdf, b\.docx, and 2 more; 10 B in all\)/);
	const withDirs = fileQuestion(['a.pdf'], 10, 2, 'm', 'f', 't');
	assert.match(withDirs.message, /\n2 folders are not copied\.\nNothing is written/);
});
