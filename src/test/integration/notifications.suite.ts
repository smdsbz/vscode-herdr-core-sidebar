import assert from 'node:assert/strict';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import * as vscode from 'vscode';
import { terminalDisplay } from '../../terminal/display';
import { TerminalManager } from '../../terminal/manager';
import { TerminalNotifier } from '../../terminal/notifier';
import { HcWatcher } from '../../hc/watch';
import { Agents, NotifierStub, Toasts, until, WindowFocus } from './harness';

const GO_TO_TERMINAL = 'Go to terminal';
const DISMISS = 'Dismiss';
const setting = (on: boolean): Thenable<void> =>
	vscode.workspace.getConfiguration('herdr-core-sidebar').update('notifier.enable', on, vscode.ConfigurationTarget.Global) as Thenable<void>;
const inFront = (name: string): boolean => vscode.window.activeTerminal?.name.startsWith(`${name} (`) === true;

suite('a notification of the operating system', () => {
	let agents: Agents;
	let watcher: HcWatcher;
	let manager: TerminalManager;
	let notifier: TerminalNotifier;
	const toasts = new Toasts(vscode.window);
	const stub = new NotifierStub();
	const focus = new WindowFocus(vscode.window);
	/** What the notifier wrote to the extension's log, one line per telling. */
	const lines: string[] = [];
	const address = (name: string): string => agents.address[name];

	suiteSetup(function () {
		this.timeout(60000);
		// Whether the window really has the focus depends on where it was started: here it is said to.
		focus.set(true);
		toasts.record();
		return setting(true)
			.then(() => Agents.start({ alpha: 'working', beta: 'working', gamma: 'working' }))
			.then((started) => {
				agents = started;
				watcher = new HcWatcher(() => {});
				manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
				notifier = new TerminalNotifier(watcher, manager, (line) => lines.push(line));
				watcher.start();
				return until(() => watcher.state.kind === 'ready', 'the core');
			});
	});

	suiteTeardown(function () {
		this.timeout(60000);
		// The setting off before anything below closes a terminal: that is news, and by then the stub is gone.
		return setting(false)
			.then(() => {
				notifier.dispose();
				for (const terminal of vscode.window.terminals) {
					terminal.dispose();
				}
				manager.dispose();
				watcher.dispose();
				stub.dispose();
				toasts.restore();
				focus.restore();
				// After a setup that failed there is no session to stop.
				return agents?.stop();
			});
	});

	test('a blocked agent is a notification of the operating system, titled as the window\'s notification reads, and nothing is shown in the window', async () => {
		manager.open(address('alpha'));
		manager.open(address('beta'));
		await until(() => inFront('beta'), 'beta in front');
		stub.asked.length = 0;
		toasts.shown.length = 0;
		lines.length = 0;
		await agents.say('alpha', 'blocked|Allow this command?');
		await until(() => stub.asked.length === 1, 'the notifier to be asked');
		assert.deepEqual(stub.asked[0], { id: address('alpha'), title: `alpha (${address('alpha')}) is blocked`, body: 'Allow this command?' });
		await agents.say('alpha', 'done|All good');
		await until(() => stub.asked.length === 2, 'the notifier to be asked again');
		assert.deepEqual(stub.asked[1], { id: address('alpha'), title: `alpha (${address('alpha')}) is done`, body: 'All good' });
		await sleepQuietly();
		assert.deepEqual(toasts.shown, []);
		assert.deepEqual(lines, [`alpha (${address('alpha')}): notification of the operating system shown`, `alpha (${address('alpha')}): notification of the operating system shown`]);
	});

	test('the click on it brings the terminal to the front, and opens it again once its tab was closed', async () => {
		manager.open(address('gamma'));
		await until(() => inFront('gamma'), 'gamma in front');
		notifier.followUp(address('beta'));
		await until(() => inFront('beta'), 'beta in front');
		vscode.window.terminals.filter((terminal) => terminal.name.startsWith(`beta (`)).forEach((terminal) => terminal.dispose());
		await until(() => vscode.window.terminals.every((terminal) => !terminal.name.startsWith(`beta (`)), 'beta closed');
		notifier.followUp(address('beta'));
		await until(() => inFront('beta'), 'beta opened again and in front');
	});

	test('a terminal gone from hc: the click is told so, in the window', async () => {
		manager.open(address('gamma'));
		await until(() => inFront('gamma'), 'gamma in front');
		await agents.say('gamma', 'working');
		vscode.window.terminals.filter((terminal) => terminal.name.startsWith(`gamma (`)).forEach((terminal) => terminal.dispose());
		await until(() => vscode.window.terminals.every((terminal) => !terminal.name.startsWith(`gamma (`)), 'gamma to be closed');
		agents.kill('gamma');
		await until(() => watcher.store.get(address('gamma'))?.state === 'finished', 'gamma to be ended');
		toasts.shown.length = 0;
		notifier.followUp(address('gamma'));
		await until(() => toasts.shown.length === 1, 'the error');
		assert.deepEqual(toasts.shown[0], { kind: 'error', message: `Could not open gamma (${address('gamma')}): the terminal no longer exists.`, buttons: [] });
		assert.equal(vscode.window.terminals.some((terminal) => terminal.name.startsWith(`gamma (`)), false);
	});

	test('when the notifier cannot show one, the window is told as before, with the buttons', async () => {
		manager.open(address('alpha'));
		manager.open(address('beta'));
		await until(() => inFront('beta'), 'beta in front');
		await agents.say('alpha', 'working');
		await until(() => watcher.store.get(address('alpha'))?.status?.state === 'working', 'alpha working');
		stub.mode = 'not shown';
		toasts.shown.length = 0;
		let choose: ((button: string) => void) | undefined;
		toasts.answer = () => new Promise<string | undefined>((resolve) => (choose = resolve));
		await agents.say('alpha', 'blocked|Allow this command?');
		await until(() => toasts.shown.length === 1, 'the notification in the window');
		assert.equal(stub.asked.at(-1)?.id, address('alpha'));
		assert.deepEqual(toasts.shown[0], { kind: 'warning', message: `alpha (${address('alpha')}) is blocked: Allow this command?`, buttons: [GO_TO_TERMINAL, DISMISS] });
		assert.equal(lines.at(-1), `alpha (${address('alpha')}): not shown: the notifier answered shown=false: no display; window message`);
		toasts.answer = undefined;
		choose?.(GO_TO_TERMINAL);
		await until(() => inFront('alpha'), 'alpha in front');
		stub.mode = 'shown';
	});

	test('when no notifier answers, the window is told as before', async () => {
		manager.open(address('beta'));
		await until(() => inFront('beta'), 'beta in front');
		await agents.say('alpha', 'working');
		await until(() => watcher.store.get(address('alpha'))?.status?.state === 'working', 'alpha working');
		stub.mode = 'absent';
		toasts.shown.length = 0;
		await agents.say('alpha', 'done|All good');
		await until(() => toasts.shown.length === 1, 'the notification in the window');
		assert.deepEqual(toasts.shown[0], { kind: 'info', message: `alpha (${address('alpha')}) is done: All good`, buttons: [GO_TO_TERMINAL, DISMISS] });
		stub.mode = 'shown';
	});

	test('the terminal in front, the window focused, is told nothing, there or in the window', async () => {
		focus.set(true);
		manager.open(address('alpha'));
		await until(() => inFront('alpha'), 'alpha in front');
		await agents.say('alpha', 'working');
		await until(() => watcher.store.get(address('alpha'))?.status?.state === 'working', 'alpha working');
		stub.asked.length = 0;
		toasts.shown.length = 0;
		await agents.say('alpha', 'blocked|Allow this command?');
		await sleepQuietly();
		assert.deepEqual(stub.asked, []);
		assert.deepEqual(toasts.shown, []);
	});

	test('the terminal in front, the window not focused, is a notification of the operating system, and nothing is shown in the window', async () => {
		manager.open(address('alpha'));
		await until(() => inFront('alpha'), 'alpha in front');
		focus.set(false);
		try {
			await agents.say('alpha', 'working');
			await until(() => watcher.store.get(address('alpha'))?.status?.state === 'working', 'alpha working');
			stub.asked.length = 0;
			toasts.shown.length = 0;
			await agents.say('alpha', 'blocked|Allow this command?');
			await until(() => stub.asked.length === 1, 'the notifier to be asked');
			assert.deepEqual(stub.asked[0], { id: address('alpha'), title: `alpha (${address('alpha')}) is blocked`, body: 'Allow this command?' });
			await sleepQuietly();
			assert.deepEqual(toasts.shown, []);
		} finally {
			focus.set(true);
		}
	});

	test('the terminal in front, the window not focused, the setting off: told nothing anywhere, as before', async () => {
		manager.open(address('alpha'));
		await until(() => inFront('alpha'), 'alpha in front');
		await setting(false);
		focus.set(false);
		try {
			await agents.say('alpha', 'working');
			await until(() => watcher.store.get(address('alpha'))?.status?.state === 'working', 'alpha working');
			stub.asked.length = 0;
			toasts.shown.length = 0;
			await agents.say('alpha', 'blocked|Allow this command?');
			await sleepQuietly();
			assert.deepEqual(stub.asked, []);
			assert.deepEqual(toasts.shown, []);
		} finally {
			focus.set(true);
			await setting(true);
		}
	});

	test('a killed terminal is a notification of the operating system too, with no terminal left to go to', async () => {
		manager.open(address('beta'));
		await until(() => inFront('beta'), 'beta in front');
		stub.asked.length = 0;
		toasts.shown.length = 0;
		agents.kill('beta');
		await until(() => stub.asked.length === 1, 'the notifier to be asked');
		assert.deepEqual(stub.asked[0], { id: address('beta'), title: `beta (${address('beta')})`, body: 'was closed.' });
		await sleepQuietly();
		assert.deepEqual(toasts.shown, []);
	});
});

/** Long enough for a notification that is coming to have come: the stand-ins report every 0.3 seconds. */
function sleepQuietly(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 1200));
}
