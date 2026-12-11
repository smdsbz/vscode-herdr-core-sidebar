import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installCommand, installerFailure, runInstaller } from './install';

test('the install command is hc\u{2019}s own, word for word, on Windows', () => {
	assert.deepEqual(installCommand('win32'), {
		file: 'powershell.exe',
		args: ['-NoProfile', '-Command', 'irm https://releases.herdr.dev/core/install.ps1 | iex'],
	});
});

test('the install command is hc\u{2019}s own, word for word, on Linux and macOS', () => {
	const command = { file: 'sh', args: ['-c', 'curl -fsSL https://releases.herdr.dev/core/install.sh | sh'] };
	assert.deepEqual(installCommand('linux'), command);
	assert.deepEqual(installCommand('darwin'), command);
});

test('a failed installer is told by its own reason, else by the first line of its errors', () => {
	assert.equal(installerFailure('hc: the download is damaged (checksum mismatch); try again\n所在位置 行:1 字符: 5\n', ''), 'hc: the download is damaged (checksum mismatch); try again');
	assert.equal(installerFailure('irm : 无法连接到远程服务器\n所在位置 行:1 字符: 1\n+ irm https://… | iex\n', ''), 'irm : 无法连接到远程服务器');
	assert.equal(installerFailure('', 'fetching\nhc 0.2.0 installed into /home/user/.local/bin/herdr-core.\n'), 'hc 0.2.0 installed into /home/user/.local/bin/herdr-core.');
	assert.equal(installerFailure('', ''), undefined);
});

test('a failure carries the installer\u{2019}s own reason', async () => {
	// Any program that fails the way the installer does: a reason on stderr, then a nonzero exit.
	const command = { file: process.execPath, args: ['-e', "console.log('fetching'); console.error('hc: no build for this machine'); process.exit(1)"] };
	const lines: string[] = [];
	await assert.rejects(runInstaller(command, { isCancellationRequested: false }, { line: (text) => lines.push(text) }), /^Error: hc's installer failed: hc: no build for this machine$/);
	assert.deepEqual(lines, ['fetching', 'hc: no build for this machine']);
});
