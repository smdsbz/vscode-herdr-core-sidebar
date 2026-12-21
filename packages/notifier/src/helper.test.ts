import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { described, helperFor, idFromQuery, SHOW_COMMAND, type Ask } from './helper';

const ask: Ask = { id: 'build-box/t5', title: 'fix-login (build-box/t5) is blocked', body: 'Allow this command?' };
const options = { script: 'C:\\x\\toast.ps1', icon: 'C:\\x\\icon.png', scheme: 'vscode', env: {} as NodeJS.ProcessEnv };

test('windows starts the PowerShell script hidden, with the request as one base64 argument and the click coming back', () => {
	const helper = helperFor('win32', ask, options);
	assert.ok(helper);
	assert.equal(helper.file, 'powershell.exe');
	const request = helper.args[helper.args.indexOf('-Ask') + 1];
	assert.match(request, /^[A-Za-z0-9+/=]+$/);
	assert.deepEqual(helper.args.slice(0, -1), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\x\\toast.ps1', '-Ask']);
	assert.deepEqual(JSON.parse(Buffer.from(request, 'base64').toString('utf8')), {
		aumid: 'smdsbz.herdr-core-sidebar-notifier',
		displayName: 'herdr-core sidebar',
		iconUri: 'C:\\x\\icon.png',
		title: 'fix-login (build-box/t5) is blocked',
		body: 'Allow this command?',
		launch: 'vscode://smdsbz.herdr-core-sidebar-notifier/open?id=build-box%2Ft5',
	});
	assert.equal(helper.answers, true);
	assert.equal(helper.click, true);
});

test('macOS is osascript with the title and the body as its arguments; no click comes back', () => {
	const helper = helperFor('darwin', ask, options);
	assert.deepEqual(helper, {
		file: '/usr/bin/osascript',
		args: ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', 'fix-login (build-box/t5) is blocked', 'Allow this command?'],
		answers: false,
		click: false,
	});
});

test('Linux is notify-send with an empty body left out, and nothing without a display', () => {
	const withDisplay = helperFor('linux', ask, { ...options, env: { WAYLAND_DISPLAY: 'wayland-0' } });
	assert.deepEqual(withDisplay, {
		file: 'notify-send',
		args: ['--app-name', 'herdr-core sidebar', '--', 'fix-login (build-box/t5) is blocked', 'Allow this command?'],
		answers: false,
		click: false,
	});
	const withoutBody = helperFor('linux', { ...ask, body: '' }, { ...options, env: { DISPLAY: ':0' } });
	assert.deepEqual(withoutBody?.args, ['--app-name', 'herdr-core sidebar', '--', 'fix-login (build-box/t5) is blocked']);
	assert.equal(helperFor('linux', ask, options), undefined);
});

test('another platform has no helper', () => {
	assert.equal(helperFor('freebsd', ask, options), undefined);
});

test('the command is the one the sidebar runs, and the manifest activates on it', () => {
	// The two extensions name it in their own code; the integration suite's stub takes the sidebar's, so a
	// difference between the two is seen only where the sidebar asks the notifier for real.
	const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { activationEvents: string[] };
	assert.equal(SHOW_COMMAND, '_herdr-core-sidebar-notifier.show');
	assert.ok(manifest.activationEvents.includes(`onCommand:${SHOW_COMMAND}`));
});

test('the log names the helper and its arguments, with the body by its length only', () => {
	const windows = helperFor('win32', ask, options);
	assert.ok(windows);
	const request = windows.args.at(-1)?.length ?? 0;
	assert.equal(described(windows, ask), `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\\x\\toast.ps1 -Ask <argument of ${request} characters>`);
	assert.equal(described(helperFor('darwin', ask, options)!, ask), '/usr/bin/osascript -e on run argv -e display notification (item 2 of argv) with title (item 1 of argv) -e end run fix-login (build-box/t5) is blocked <body of 19 characters>');
	assert.equal(described(helperFor('linux', ask, { ...options, env: { DISPLAY: ':0' } })!, ask), 'notify-send --app-name herdr-core sidebar -- fix-login (build-box/t5) is blocked <body of 19 characters>');
});

test('the address comes back from the URI a click opens, whatever it holds', () => {
	const id = 'boot/pane 1?x&y';
	const request = helperFor('win32', { ...ask, id }, options)?.args.at(-1) ?? '';
	const { launch } = JSON.parse(Buffer.from(request, 'base64').toString('utf8')) as { launch: string };
	const query = launch.slice(launch.indexOf('?') + 1);
	assert.equal(idFromQuery(query), id);
	assert.equal(idFromQuery(''), undefined);
	assert.equal(idFromQuery('other=1'), undefined);
});
