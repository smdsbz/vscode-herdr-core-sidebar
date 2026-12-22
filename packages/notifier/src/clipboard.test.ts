import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLIPBOARD_COMMAND, clipboardFilesScript, encodedClipboardFilesScript, parseClipboardFiles } from './clipboard';

test('the helper script carries the answer of a fixed self test with a Chinese name and touches no clipboard', () => {
	const script = clipboardFilesScript(true);
	assert.notEqual(script, clipboardFilesScript(false));
	assert.match(script, /中文 名\.txt/);
	assert.match(script, /12345/);
	assert.match(script, /dirs = 1/);
	assert.doesNotMatch(script, /FileDrop/);
	assert.match(clipboardFilesScript(false), /DataFormats\]::FileDrop/);
});

test('the encoded script decodes back to the script itself', () => {
	const decoded = Buffer.from(encodedClipboardFilesScript(false), 'base64').toString('utf16le');
	assert.equal(decoded, clipboardFilesScript(false));
	assert.match(clipboardFilesScript(false), /PSIsContainer/);
});

test('the answer of the helper is parsed, and anything else is not', () => {
	const good = parseClipboardFiles(JSON.parse('{"files":[{"path":"C:\\\\a.pdf","bytes":3}],"dirs":2}'));
	assert.deepEqual(good, { files: [{ path: 'C:\\a.pdf', bytes: 3 }], dirs: 2, error: undefined });
	assert.equal(parseClipboardFiles(JSON.parse('{"files":[],"dirs":0,"error":"denied"}'))?.error, 'denied');
	assert.equal(parseClipboardFiles(JSON.parse('{"files":[],"dirs":0}'))?.error, undefined);
	assert.equal(parseClipboardFiles('no'), undefined);
	assert.equal(parseClipboardFiles(null), undefined);
	assert.equal(parseClipboardFiles({ files: 'no' }), undefined);
	assert.equal(parseClipboardFiles({ files: [{ path: 1, bytes: 2 }] }), undefined);
});

test('the real helper answers its self test as one JSON line on this machine', () => {
	if (process.platform !== 'win32') {
		return;
	}
	const run = spawnSync(
		'powershell.exe',
		['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedClipboardFilesScript(true)],
		{ timeout: 20_000, encoding: 'utf8', windowsHide: true },
	);
	assert.equal(run.status, 0, run.stderr);
	const line = run.stdout.split(/\r?\n/).find((candidate) => candidate.trim().startsWith('{'));
	assert.ok(line, run.stdout);
	const parsed = parseClipboardFiles(JSON.parse(line));
	assert.ok(parsed);
	assert.equal(parsed.files[0].path, 'C:\\示例\\中文 名.txt');
});

test('the manifest activates on the clipboard command', () => {
	const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { activationEvents: string[] };
	assert.ok(manifest.activationEvents.includes(`onCommand:${CLIPBOARD_COMMAND}`));
});
