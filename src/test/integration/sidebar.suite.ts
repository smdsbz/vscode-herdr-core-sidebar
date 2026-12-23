import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import * as vscode from 'vscode';
import { terminalDisplay } from '../../terminal/display';
import { TerminalManager } from '../../terminal/manager';
import { TerminalNotifier } from '../../terminal/notifier';
import { HcTerminalPty } from '../../terminal/pty';
import { pastePaths } from '../../terminal/paste';
import { HcWatcher } from '../../hc/watch';
import { HcConnection } from '../../hc/connection';
import { findPaneOfTerminal, findSpace, findTab, spacesOf, tabsOf, terminalsOf } from '../../hc/document';
import { LayoutEditor, type Place } from '../../hc/editor';
import { tabName } from '../../hc/names';
import { isRecord, SEEN_LABEL, statusDot, WHERE_LABEL, type Dot, type JsonRecord, type Terminal } from '../../hc/types';
import { SidebarActions } from '../../view/actions';
import type { ViewState } from '../../view/protocol';
import { HcInstaller } from '../../view/installer';
import { HcMachines } from '../../view/machines';
import { Agents, sleep, Toasts, until, WindowFocus, type Report } from './harness';

const DISMISS = 'Dismiss';
const GO_TO_TERMINAL = 'Go to terminal';

suite('herdr-core sidebar', () => {
	let agents: Agents;
	const toasts = new Toasts(vscode.window);
	/** The VS Code terminals attached to the agent of that name: their tab is "name (address)". */
	const attached = (name: string): vscode.Terminal[] => vscode.window.terminals.filter((terminal) => terminal.name.startsWith(`${name} (`));
	/** Whether the terminal of that name is the one in front. */
	const inFront = (name: string): boolean => vscode.window.activeTerminal?.name.startsWith(`${name} (`) === true;

	suiteSetup(function () {
		this.timeout(60000);
		toasts.record();
		// The notifications of this suite are the window's own: the notifier's way is the suite of its own.
		return vscode.workspace.getConfiguration('herdr-core-sidebar')
			.update('notifier.enable', false, vscode.ConfigurationTarget.Global)
			.then(() => Agents.start({ alpha: 'working', beta: 'blocked|Need your approval', gamma: 'working', racing: 'working' }))
			.then((started) => {
				agents = started;
			});
	});

	suiteTeardown(function () {
		this.timeout(60000);
		for (const terminal of vscode.window.terminals) {
			terminal.dispose();
		}
		toasts.restore();
		// After a setup that failed there is no session to stop.
		return agents?.stop();
	});

	suite('a terminal the test attaches with the extension\'s own parts', () => {
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let notifier: TerminalNotifier;
		const word = (name: string): string | undefined => watcher.store.get(agents.address[name])?.status?.state;

		suiteSetup(() => {
			watcher = new HcWatcher(() => {});
			manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			notifier = new TerminalNotifier(watcher, manager);
			watcher.start();
			return until(() => watcher.state.kind === 'ready', 'the core');
		});

		suiteTeardown(() => {
			notifier.dispose();
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
		});

		test('is told when its agent is blocked; one blocked already when attached is not', async () => {
			manager.open(agents.address.alpha);
			await until(() => attached('alpha').length === 1, 'alpha as a VS Code terminal');
			manager.open(agents.address.beta);
			await until(() => attached('beta').length === 1, 'beta as a VS Code terminal');
			await sleep(600);
			assert.deepEqual(toasts.shown, []);
			await agents.say('alpha', 'blocked|Allow this command?');
			await until(() => toasts.shown.length === 1, 'a notification');
			assert.deepEqual(toasts.shown[0], { kind: 'warning', message: `alpha (${agents.address.alpha}) is blocked: Allow this command?`, buttons: [GO_TO_TERMINAL, DISMISS] });
			toasts.shown.length = 0;
		});

		test('is told nothing more for the same state, and an agent attached by nobody is told nothing', async () => {
			attached('beta')[0].dispose();
			await until(() => attached('beta').length === 0, 'beta to be closed');
			await sleep(400);
			await agents.say('alpha', 'blocked|Another one');
			await agents.say('beta', 'done|Finished the build');
			await sleep(1500);
			assert.deepEqual(toasts.shown, []);
		});

		test('has its tab brought to the front by Go to terminal', async () => {
			manager.open(agents.address.beta);
			await until(() => inFront('beta'), 'beta in front');
			await agents.say('alpha', 'working');
			await until(() => word('alpha') === 'working', 'alpha working');
			toasts.answer = GO_TO_TERMINAL;
			await agents.say('alpha', 'blocked|Second attempt');
			await until(() => inFront('alpha'), 'alpha in front');
			assert.equal(attached('alpha').length, 1);
			toasts.shown.length = 0;
		});

		test('is opened again by Go to terminal once its tab was closed', async () => {
			manager.open(agents.address.beta);
			await until(() => inFront('beta'), 'beta in front');
			await agents.say('alpha', 'working');
			await until(() => word('alpha') === 'working', 'alpha working');
			let choose: ((button: string) => void) | undefined;
			toasts.answer = () => new Promise<string | undefined>((resolve) => (choose = resolve));
			await agents.say('alpha', 'blocked|After a pause');
			await until(() => toasts.shown.length === 1, 'the notification');
			toasts.shown.length = 0;
			attached('alpha')[0].dispose();
			await until(() => attached('alpha').length === 0, 'alpha to be closed');
			await sleep(400);
			choose?.(GO_TO_TERMINAL);
			await until(() => attached('alpha').length === 1 && inFront('alpha'), 'alpha opened again');
		});

		test('is gone from hc when Go to terminal is chosen: that is told, and nothing is opened', async () => {
			manager.open(agents.address.beta);
			await until(() => inFront('beta'), 'beta in front');
			await agents.say('alpha', 'working');
			await until(() => word('alpha') === 'working', 'alpha working');
			let choose: ((button: string) => void) | undefined;
			toasts.answer = () => new Promise<string | undefined>((resolve) => (choose = resolve));
			await agents.say('alpha', 'done|All good');
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'info', message: `alpha (${agents.address.alpha}) is done: All good`, buttons: [GO_TO_TERMINAL, DISMISS] });
			toasts.shown.length = 0;
			// A kill with the tab open is news of its own now, which this test is not about.
			attached('alpha')[0].dispose();
			await until(() => attached('alpha').length === 0, 'alpha to be closed');
			agents.kill('alpha');
			await until(() => watcher.store.get(agents.address.alpha)?.state === 'finished', 'alpha to be ended');
			choose?.(GO_TO_TERMINAL);
			await until(() => toasts.shown.length === 1, 'the error');
			assert.deepEqual(toasts.shown[0], { kind: 'error', message: `Could not open alpha (${agents.address.alpha}): the terminal no longer exists.`, buttons: [] });
			assert.equal(attached('alpha').length, 0);
			toasts.answer = undefined;
		});

		test('asks before an image is written with Copy as its only button, the modal bringing its own Cancel', async () => {
			manager.open(agents.address.alpha);
			await until(() => attached('alpha').length === 1, 'alpha as a VS Code terminal');
			toasts.shown.length = 0;
			await manager.pasteImages(agents.address.alpha, [{ mime: 'image/png', data: Buffer.from('an image').toString('base64') }]);
			assert.equal(toasts.shown.length, 1);
			assert.equal(toasts.shown[0].kind, 'info');
			const [options, ...buttons] = toasts.shown[0].buttons as unknown[];
			assert.deepEqual(options, { modal: true });
			assert.deepEqual(buttons, ['Copy']);
			toasts.shown.length = 0;
		});

		test('files of this machine are pasted as their paths without a question, nothing written', async () => {
			const folder = mkdtempSync(join(tmpdir(), 'herdr-paste-files-'));
			const address = await agents.program(folder, "printf 'started\\n'; cat > pasted-files.txt");
			// A pty of our own, not the manager's: its first output proves the attach, and its paste is what the program certainly receives. In this window the terminals' own ptys are not relied on.
			const pty = new HcTerminalPty(watcher, address, 0, () => terminalDisplay({ fg: null, bg: null, cursor: null }), 'paste-files');
			let shown = '';
			pty.onDidWrite((text) => (shown += text));
			try {
				pty.open(undefined);
				await until(() => shown.includes('started'), 'the program through its own pty', 15000);
				toasts.shown.length = 0;
				const files = [
					{ path: 'C:\\reports\\a.pdf', bytes: 1 },
					{ path: 'C:\\my files\\b.txt', bytes: 2 },
				];
				await manager.pasteFiles(address, files, 1);
				pty.paste(pastePaths(files.map((file) => file.path)));
				// The tty is in canonical mode and cat writes by the line: the paste is echoed (which is itself the proof that the input arrived) and written only once a line ends.
				pty.handleInput('\r');
				await until(() => shown.includes('a.pdf'), 'the input to be echoed', 15000);
				await until(() => {
					try {
						return readFileSync(join(folder, 'pasted-files.txt'), 'utf8').includes('a.pdf');
					} catch {
						return false;
					}
				}, 'the pasted paths to reach the program');
				const pasted = readFileSync(join(folder, 'pasted-files.txt'), 'utf8');
				assert.match(pasted, /C:\\reports\\a\.pdf/);
				assert.match(pasted, /"C:\\my files\\b\.txt"/);
				assert.equal(toasts.shown.length, 0);
			} finally {
				pty.close();
				manager.detach(address);
				try {
					rmSync(folder, { recursive: true, force: true });
				} catch {
					// the program may still hold the folder; the suite's teardown ends it
				}
			}
		});

		test('asks hc for the scrollback that VS Code itself keeps, and never below zero', async () => {
			const setting = vscode.workspace.getConfiguration('terminal.integrated');
			const asked: { terminal: string; history: number }[] = [];
			const real = watcher.attach.bind(watcher);
			(watcher as { attach?: typeof watcher.attach }).attach = async (params, callbacks) => {
				asked.push({ terminal: params.terminal, history: params.history });
				return real(params, callbacks);
			};
			try {
				await setting.update('scrollback', 300, vscode.ConfigurationTarget.Global);
				manager.open(agents.address.racing);
				await until(() => asked.some((a) => a.terminal === agents.address.racing), 'hc to be asked for the scrollback');
				assert.equal(asked.find((a) => a.terminal === agents.address.racing)?.history, 300);
				await setting.update('scrollback', -3, vscode.ConfigurationTarget.Global);
				const other = await agents.program(tmpdir());
				manager.open(other);
				await until(() => asked.some((a) => a.terminal === other), 'hc to be asked for the scrollback of the second terminal');
				assert.equal(asked.find((a) => a.terminal === other)?.history, 0);
			} finally {
				delete (watcher as { attach?: typeof watcher.attach }).attach;
				await setting.update('scrollback', undefined, vscode.ConfigurationTarget.Global);
			}
		});

		test('passes a program\'s request for the clipboard on untouched, as a local terminal would', async () => {
			// OSC 52: what a program prints to put text on the clipboard of the machine the terminal is on, then to read it back.
			const payload = Buffer.from('copied by the program').toString('base64');
			const printed = `\\033]52;c;${payload}\\007\\033]52;c;?\\007`;
			const write = `\x1b]52;c;${payload}\x07`;
			const read = '\x1b]52;c;?\x07';
			const address = await agents.program(tmpdir(), `while true; do printf '${printed}'; sleep 0.5; done`);
			/** What hc sends the viewer, before the extension decodes it. */
			const raw: Buffer[] = [];
			const real = watcher.attach.bind(watcher);
			(watcher as { attach?: typeof watcher.attach }).attach = async (params, callbacks) =>
				real(params, {
					...callbacks,
					data: (chunk) => {
						raw.push(chunk);
						callbacks.data(chunk);
					},
				});
			// Attached with the extension's own pty, not as a VS Code terminal: a terminal would put the text on the clipboard of whoever runs the tests.
			const pty = new HcTerminalPty(watcher, address, 0, () => terminalDisplay({ fg: null, bg: null, cursor: null }), 'clipboard');
			let shown = '';
			pty.onDidWrite((text) => {
				shown += text;
			});
			try {
				pty.open(undefined);
				await until(() => shown.includes(write) && shown.includes(read), 'the requests to reach the terminal', 15000);
				const sent = Buffer.concat(raw);
				assert.ok(sent.includes(Buffer.from(write)) && sent.includes(Buffer.from(read)), 'hc gave the viewer the requests as the program printed them');
			} finally {
				delete (watcher as { attach?: typeof watcher.attach }).attach;
				pty.close();
				agents.kill(address);
			}
		});
	});

	suite('the terminal in front', () => {
		const KEY = 'watched';
		const FOLDER = tmpdir();
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let notifier: TerminalNotifier;
		let address: string;
		/** A terminal with no agent, to have in front instead. */
		let other: string;
		const focus = new WindowFocus(vscode.window);
		const word = (): string | undefined => watcher.store.get(address)?.status?.state;
		const front = (of: string): boolean => vscode.window.activeTerminal?.name.endsWith(` (${of})`) === true;
		/** The agent reports something else; the extension is given time to tell it. */
		async function reports(report: Report): Promise<void> {
			await agents.say(KEY, report);
			await until(() => word() === report.split('|')[0], `the agent to report "${report}"`);
			await sleep(1000);
		}

		suiteSetup(function () {
			this.timeout(60000);
			// Whether the window really has the focus depends on where it was started: here it is said to.
			focus.set(true);
			return agents
				.nameless(KEY, FOLDER, 'working|Run the tests')
				.then((started) => {
					address = started;
					return agents.program(FOLDER);
				})
				.then((started) => {
					other = started;
					watcher = new HcWatcher(() => {});
					manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
					notifier = new TerminalNotifier(watcher, manager);
					watcher.start();
					return until(() => watcher.state.kind === 'ready' && word() === 'working', 'the core and the agent working');
				});
		});

		suiteTeardown(() => {
			notifier.dispose();
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
			focus.restore();
		});

		test('is told nothing of its agent, done, blocked or failed: the person is there to see it', async () => {
			manager.open(address);
			await until(() => front(address), 'the terminal in front');
			toasts.shown.length = 0;
			await reports('done|All tests pass');
			await reports('blocked|Allow this command?');
			await reports('error|Tests failed');
			assert.deepEqual(toasts.shown, []);
		});

		test('is told nothing of that later on either; the next change is told once another terminal is in front', async () => {
			manager.open(other);
			await until(() => front(other), 'the other terminal in front');
			await sleep(1000);
			assert.deepEqual(toasts.shown, []);
			await reports('working');
			await reports('done|All tests pass again');
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'info', message: `fake-agent (${address}) is done: All tests pass again`, buttons: [GO_TO_TERMINAL, DISMISS] });
			toasts.shown.length = 0;
		});

		test('is told nothing of the terminal in front while the window has not the focus either', async () => {
			manager.open(address);
			await until(() => front(address), 'the terminal in front');
			focus.set(false);
			toasts.shown.length = 0;
			await reports('working');
			await reports('blocked|Need a decision');
			await reports('done|Finished while you are elsewhere');
			assert.deepEqual(toasts.shown, []);
		});

		test('is told of a terminal that is attached but not in front, with the window not focused either', async () => {
			manager.open(other);
			await until(() => front(other), 'the other terminal in front');
			toasts.shown.length = 0;
			await reports('working');
			await reports('done|All tests pass again');
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'info', message: `fake-agent (${address}) is done: All tests pass again`, buttons: [GO_TO_TERMINAL, DISMISS] });
			toasts.shown.length = 0;
		});
	});

	suite('the tab of a terminal nobody named', () => {
		const KEY = 'free';
		const FOLDER = tmpdir();
		/** What the shell the program below runs in is called, as its tab names it. */
		const SHELL = process.platform === 'win32' ? 'sh.exe' : 'sh';
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let address: string;
		let program: string;
		/** The VS Code terminal that shows that core terminal, told by the address its name ends with. */
		const tabOf = (of: string): vscode.Terminal | undefined => vscode.window.terminals.find((terminal) => terminal.name.endsWith(` (${of})`));
		const tab = (): vscode.Terminal | undefined => tabOf(address);
		const says = (msg: string | undefined): boolean => watcher.store.get(address)?.status?.msg === msg;

		suiteSetup(function () {
			this.timeout(60000);
			return agents
				.nameless(KEY, FOLDER, 'working|Fix login')
				.then((started) => {
					address = started;
					return agents.program(FOLDER);
				})
				.then((started) => {
					program = started;
					watcher = new HcWatcher(() => {});
					manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
					watcher.start();
					return until(() => watcher.state.kind === 'ready' && says('Fix login'), 'the core and what the agent says');
				});
		});

		suiteTeardown(() => {
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
		});

		test('is what the list calls the terminal, and follows what its agent reports', async () => {
			manager.open(address);
			await until(() => tab()?.name === `fake-agent · Fix login (${address})`, 'the tab to be named as the list names it');
			await agents.say(KEY, 'working|Run the tests');
			await until(() => tab()?.name === `fake-agent · Run the tests (${address})`, 'the tab to follow what the agent reports');
			await agents.say(KEY, 'idle');
			await until(() => tab()?.name === `fake-agent (${address})`, 'its app once the agent says nothing');
		});

		test('is called by its program when no agent runs in it', async () => {
			manager.open(program);
			await until(() => tabOf(program)?.name === `${SHELL} (${program})`, 'the tab to be named by its program');
		});
	});

	suite('a turn the person has not looked at', () => {
		const KEY = 'unseen';
		const FOLDER = tmpdir();
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let address: string;
		/** A terminal with no agent, to have in front instead. */
		let other: string;
		const record = (): Terminal | undefined => watcher.store.get(address);
		const dot = (): Dot | undefined => {
			const t = record();
			return t && watcher.state.kind === 'ready' ? statusDot(t, manager.seen.of(t)) : undefined;
		};
		/** What hc says was seen, as the manager's own connection tells it. */
		const label = (): string | undefined => record()?.labels[SEEN_LABEL];
		const front = (of: string): boolean => vscode.window.activeTerminal?.name.endsWith(` (${of})`) === true;

		suiteSetup(function () {
			this.timeout(60000);
			return agents
				.nameless(KEY, FOLDER, 'working|Run the checks')
				.then((started) => {
					address = started;
					return agents.program(FOLDER);
				})
				.then((started) => {
					other = started;
					watcher = new HcWatcher(() => {});
					manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
					watcher.start();
					return until(() => watcher.state.kind === 'ready' && record()?.status?.msg === 'Run the checks', 'the core and what the agent says');
				});
		});

		suiteTeardown(() => {
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
		});

		test('is done until the terminal is opened: then the turn is seen, as hc tells every client', async () => {
			await agents.say(KEY, 'done|All checks pass');
			await until(() => record()?.status?.state === 'done' && record()?.turn === 1, 'the turn to end');
			assert.equal(dot(), 'done');
			manager.open(address);
			await until(() => label() === '1', 'the turn to be seen');
			assert.equal(dot(), 'idle');
			assert.equal(vscode.window.terminals.find((terminal) => terminal.name.endsWith(` (${address})`))?.name, `fake-agent · All checks pass (${address})`, 'the dot alone changed');
		});

		test('is done again after a turn that ended in front of nobody, until the terminal is opened', async () => {
			manager.open(other);
			await until(() => front(other), 'the other terminal in front');
			await agents.say(KEY, 'working');
			await until(() => record()?.status?.state === 'working', 'the agent working');
			await agents.say(KEY, 'done|Checks pass again');
			await until(() => record()?.status?.state === 'done' && record()?.turn === 2, 'the second turn to end');
			assert.equal(dot(), 'done');
			manager.open(address);
			await until(() => label() === '2', 'the second turn to be seen');
			assert.equal(dot(), 'idle');
		});

		test('is done again once another client marks it unread, until the terminal is opened', async () => {
			manager.open(other);
			await until(() => front(other), 'the other terminal in front');
			await watcher.call('terminal.label', { terminal: address, labels: { [SEEN_LABEL]: '1' } });
			await until(() => label() === '1' && dot() === 'done', 'the lower label');
			manager.open(address);
			await until(() => label() === '2', 'seen again');
			assert.equal(dot(), 'idle');
		});

		test('is not held against an agent that had finished before it was listed', async () => {
			const late = await agents.nameless('late', FOLDER, 'working');
			await until(() => watcher.store.get(late)?.status?.state === 'working', 'the late agent working');
			await agents.say('late', 'done');
			await until(() => watcher.store.get(late)?.status?.state === 'done' && watcher.store.get(late)?.turn === 1, 'the late agent to finish');
			const fresh = new HcWatcher(() => {});
			const itsManager = new TerminalManager(fresh, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			fresh.start();
			try {
				await until(() => fresh.state.kind === 'ready', 'a second connection');
				const t = fresh.store.get(late);
				assert.equal(t?.labels[SEEN_LABEL], undefined, 'no client has shared it');
				assert.equal(t && statusDot(t, itsManager.seen.of(t)), 'idle');
			} finally {
				itsManager.dispose();
				fresh.dispose();
			}
		});
	});

	suite('a terminal that ends while attached in VS Code', () => {
		const FOLDER = tmpdir();
		/** What the shell the program below runs in is called, as the extension names that terminal. */
		const SHELL = process.platform === 'win32' ? 'sh.exe' : 'sh';
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let notifier: TerminalNotifier;
		let editor: LayoutEditor;
		const focus = new WindowFocus(vscode.window);
		/** The VS Code terminal that shows that core terminal, told by the address its name ends with. */
		const shown = (of: string): vscode.Terminal | undefined => vscode.window.terminals.find((terminal) => terminal.name.endsWith(` (${of})`));
		const front = (of: string): boolean => vscode.window.activeTerminal?.name.endsWith(` (${of})`) === true;

		/** Attaches a terminal that runs no agent and runs `line`. */
		async function attached(line = 'sleep 1000'): Promise<{ address: string; tab: vscode.Terminal }> {
			const address = await agents.program(FOLDER, line);
			manager.open(address);
			await until(() => shown(address) !== undefined, 'the terminal as a VS Code terminal');
			await until(() => front(address), 'the terminal in front');
			return { address, tab: shown(address) as vscode.Terminal };
		}

		suiteSetup(function () {
			this.timeout(60000);
			// Whether the window really has the focus depends on where it was started: here it is said to.
			focus.set(true);
			watcher = new HcWatcher(() => {});
			manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			editor = new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			notifier = new TerminalNotifier(watcher, manager);
			watcher.start();
			return until(() => watcher.state.kind === 'ready', 'the core');
		});

		suiteTeardown(() => {
			notifier.dispose();
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
			focus.restore();
		});

		test('is closed without a word when its program ends, whatever its exit code', async () => {
			toasts.shown.length = 0;
			const failed = await attached('sleep 8; exit 1');
			const fine = await attached('sleep 8; exit 0');
			await until(() => !vscode.window.terminals.includes(failed.tab) && !vscode.window.terminals.includes(fine.tab), 'both tabs to be closed', 30000);
			await sleep(800);
			assert.equal(failed.tab.exitStatus?.code, undefined);
			assert.equal(fine.tab.exitStatus?.code, undefined);
			assert.deepEqual(toasts.shown, []);
		});

		test('is said to be closed when it is killed, to the person at it too', async () => {
			toasts.shown.length = 0;
			const { address, tab } = await attached();
			assert.equal(manager.lookedAt(address), true);
			agents.kill(address);
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'info', message: `${SHELL} (${address}) was closed.`, buttons: [] });
			await until(() => !vscode.window.terminals.includes(tab), 'its tab to be closed');
			assert.equal(tab.exitStatus?.code, undefined);
			toasts.shown.length = 0;
		});

		test('is said to be closed when the sidebar deletes it, as when anything else does', async () => {
			toasts.shown.length = 0;
			const { address, tab } = await attached();
			assert.equal(manager.lookedAt(address), true);
			await editor.deleteTerminal(address);
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'info', message: `${SHELL} (${address}) was closed.`, buttons: [] });
			await until(() => !vscode.window.terminals.includes(tab), 'its tab to be closed');
			assert.equal(tab.exitStatus?.code, undefined);
			await sleep(800);
			assert.equal(toasts.shown.length, 1, 'nothing else is said');
			toasts.shown.length = 0;
		});
	});

	suite('a terminal the sidebar detaches', () => {
		const FOLDER = tmpdir();
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let notifier: TerminalNotifier;
		/** The VS Code terminal that shows that core terminal, told by the address its name ends with. */
		const shown = (of: string): vscode.Terminal | undefined => vscode.window.terminals.find((terminal) => terminal.name.endsWith(` (${of})`));

		suiteSetup(function () {
			this.timeout(60000);
			watcher = new HcWatcher(() => {});
			manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			notifier = new TerminalNotifier(watcher, manager);
			watcher.start();
			return until(() => watcher.state.kind === 'ready', 'the core');
		});

		suiteTeardown(() => {
			notifier.dispose();
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
		});

		test('keeps running in hc: only its tab closes, its line is no longer open, and a click opens it again', async () => {
			const address = await agents.program(FOLDER);
			manager.open(address);
			await until(() => shown(address) !== undefined, 'the terminal as a VS Code terminal');
			assert.equal(manager.openAddresses().has(address), true, 'its line is marked open');
			manager.detach(address);
			// Before VS Code says the tab closed, the row must already not show a terminal that is gone.
			assert.equal(manager.openAddresses().has(address), false, 'out of the table at once');
			await until(() => shown(address) === undefined, 'its tab to be closed');
			assert.equal(watcher.store.get(address)?.state, 'live', 'still running in hc');
			manager.open(address);
			await until(() => shown(address) !== undefined, 'the terminal open again');
			assert.equal(manager.openAddresses().has(address), true, 'its line marked open again');
		});

		test('says nothing: it is not a kill', async () => {
			toasts.shown.length = 0;
			const address = await agents.program(FOLDER);
			manager.open(address);
			await until(() => shown(address) !== undefined, 'the terminal as a VS Code terminal');
			manager.detach(address);
			await until(() => shown(address) === undefined, 'its tab to be closed');
			await sleep(600);
			assert.deepEqual(toasts.shown, []);
		});

		test('leaves a terminal that is not open alone', async () => {
			const address = await agents.program(FOLDER);
			manager.detach(address);
			await sleep(300);
			assert.equal(shown(address), undefined, 'no VS Code terminal was made');
			assert.equal(manager.openAddresses().has(address), false);
			assert.equal(watcher.store.get(address)?.state, 'live', 'still running in hc');
		});
	});

	suite('a new tab', () => {
		const FOLDER = tmpdir();
		type Ask = (options: vscode.InputBoxOptions) => Thenable<string | undefined>;
		const window = vscode.window as unknown as { showInputBox: Ask };
		let ask: Ask;
		let watcher: HcWatcher;
		let actions: SidebarActions;
		let place: Place;
		/** What the person answers when asked for the tab's name. */
		let answer: string | undefined;
		/** The title of each question asked so far. */
		const asked: string[] = [];
		const space = (): JsonRecord | null => {
			const doc = watcher.layoutDocs.get('');
			return isRecord(doc) ? findSpace(doc, place.spaceId as string) : null;
		};
		/** What each tab of the space is called in the list. */
		const called = (): string[] => {
			const current = space();
			return current ? tabsOf(current).map((tab, index) => tabName(tab, [], index)) : [];
		};

		suiteSetup(async function () {
			this.timeout(60000);
			ask = window.showInputBox;
			window.showInputBox = (options) => {
				asked.push(options.title ?? '');
				return Promise.resolve(answer);
			};
			watcher = new HcWatcher(() => {});
			const editor = new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			actions = new SidebarActions(editor, watcher.layoutDocs, () => null, new HcInstaller(() => {}, () => {}), new HcMachines(watcher));
			watcher.start();
			await until(() => watcher.state.kind === 'ready', 'the core');
			await editor.createSpace({ machine: null, name: 'api', folder: FOLDER });
			const made = spacesOf(watcher.layoutDocs.get('')).find((candidate) => candidate.name === 'api');
			assert.ok(made, 'the space to be made');
			place = { machine: null, spaceId: String(made.id) };
		});

		suiteTeardown(() => {
			window.showInputBox = ask;
			watcher.dispose();
		});

		/** As the New Tab button asks, through the sidebar's own actions; nothing is told when all goes well. */
		async function newTab(): Promise<void> {
			const told = toasts.shown.length;
			await actions.run({ type: 'newTab', place });
			assert.deepEqual(toasts.shown.slice(told), []);
		}

		test('is asked its name first, and is not made when nothing is answered', async () => {
			const before = watcher.store.all().length;
			answer = undefined;
			await newTab();
			assert.deepEqual(asked, ['New tab in "api"']);
			assert.deepEqual(called(), ['1']);
			assert.equal(watcher.store.all().length, before);
		});

		test('has the name that is given, and hc is told where its terminal is', async () => {
			answer = '  build  ';
			await newTab();
			assert.deepEqual(called(), ['1', 'build']);
			const terminal = terminalsOf(tabsOf(space() as JsonRecord)[1].root)[0];
			await until(() => watcher.store.get(terminal)?.labels[WHERE_LABEL] === 'api / build', 'hc to be told where the terminal is');
		});

		test('is called by its number when the name is left empty', async () => {
			answer = '';
			await newTab();
			assert.deepEqual(called(), ['1', 'build', '3']);
		});
	});

	suite('an agent terminal', () => {
		const FOLDER = tmpdir();
		let watcher: HcWatcher;
		let manager: TerminalManager;
		let notifier: TerminalNotifier;
		let editor: LayoutEditor;
		let actions: SidebarActions;
		let spaceId = '';
		const doc = (): JsonRecord | null => {
			const read = watcher.layoutDocs.get('');
			return isRecord(read) ? read : null;
		};
		const space = (): JsonRecord | null => (doc() ? findSpace(doc() as JsonRecord, spaceId) : null);
		const tabs = (): JsonRecord[] => (space() ? tabsOf(space() as JsonRecord) : []);
		const panesOf = (tab: JsonRecord): string[] => terminalsOf(tab.root);
		const labelsOf = (address: string): Record<string, string> => watcher.store.get(address)?.labels ?? {};

		suiteSetup(async function () {
			this.timeout(60000);
			watcher = new HcWatcher(() => {});
			manager = new TerminalManager(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			notifier = new TerminalNotifier(watcher, manager);
			editor = new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			actions = new SidebarActions(editor, watcher.layoutDocs, () => null, new HcInstaller(() => {}, () => {}), new HcMachines(watcher));
			watcher.start();
			await until(() => watcher.state.kind === 'ready', 'the core');
			await editor.createSpace({ machine: null, name: 'agent-space', folder: FOLDER });
			const made = spacesOf(watcher.layoutDocs.get('')).find((candidate) => candidate.name === 'agent-space');
			assert.ok(made, 'the space to be made');
			spaceId = String(made.id);
			// The stand-ins count as agents only while the setting lists them, as any agent CLI does.
			await vscode.workspace.getConfiguration('herdr-core-sidebar').update('agentExecutables', [agents.leave.ok, agents.leave.fail], vscode.ConfigurationTarget.Global);
		});

		suiteTeardown(async () => {
			await vscode.workspace.getConfiguration('herdr-core-sidebar').update('agentExecutables', undefined, vscode.ConfigurationTarget.Global);
			notifier.dispose();
			editor.dispose();
			for (const terminal of vscode.window.terminals) {
				terminal.dispose();
			}
			manager.dispose();
			watcher.dispose();
		});

		/** Starts the stand-in through the sidebar's own message, as the menu that offered it posts. Returns the terminal's address. */
		async function start(command: string): Promise<string> {
			const before = watcher.store.all().map((t) => t.address);
			await actions.run({ type: 'newAgentTerminal', machine: null, spaceId, command });
			const made = watcher.store.all().filter((t) => !before.includes(t.address));
			assert.equal(made.length, 1, 'one terminal was made');
			return made[0].address;
		}

		test('starts in a new tab of the space: the pane is in the document, and the labels on the terminal', async () => {
			const address = await start(agents.leave.ok);
			const tab = tabs()[tabs().length - 1];
			assert.deepEqual(panesOf(tab), [address], 'a new tab at the end of the space, holding only it');
			assert.equal(watcher.store.get(address)?.argv[0], agents.leave.ok, 'the command is the terminal\u2019s program');
			assert.equal(watcher.store.get(address)?.keep, true, 'kept, as the pane of a tab');
			await until(() => labelsOf(address)['herdr.space'] === spaceId, 'the space label');
			assert.equal(labelsOf(address)['herdr.tab'], String(tab.id));
			await until(() => labelsOf(address).where === 'agent-space / 2', 'told where it is');
		});

		test('its tab leaves the document with it when it exits, and nothing is said', async () => {
			const told = toasts.shown.length;
			const address = await start(agents.leave.ok);
			const tabId = labelsOf(address)['herdr.tab'];
			await until(() => watcher.store.get(address)?.state === 'finished', 'the agent to be done');
			await until(() => (doc() ? findTab(doc() as JsonRecord, tabId) : null) === null, 'its tab to leave the document');
			assert.equal(tabs().length, 1, 'the space keeps its first tab');
			await sleep(800);
			assert.deepEqual(toasts.shown.slice(told), []);
		});

		test('exiting with another code warns once, with the code and none of what it printed', async () => {
			const address = await start(agents.leave.fail);
			const said = `agent-fail.cmd (${address}) exited with code 3.`;
			await until(() => watcher.store.get(address)?.state === 'finished', 'the agent to be done');
			// The extension as VS Code runs it is told too, from its own watcher: the same warning.
			await until(() => toasts.shown.some((toast) => toast.kind === 'warning' && toast.message === said), 'the warning');
			assert.ok(toasts.shown.every((toast) => toast.message === said), 'nothing else is said');
			toasts.shown.length = 0;
		});

		test('a pane whose terminal is not live any more leaves the document once it is read anew', async () => {
			const read = await watcher.call<{ value: unknown; version: number }>('doc.get', { name: 'herdr-app' });
			const fresh = structuredClone(read.value) as JsonRecord;
			const tab = tabsOf(findSpace(fresh, spaceId) as JsonRecord)[0];
			const shell = terminalsOf(tab.root)[0];
			tab.root = { id: String(tab.id), type: 'row', children: [{ id: 'p-of-none', type: 'block', content: { terminal: 't-of-none' } }, { id: 'p-of-shell', type: 'block', content: { terminal: shell } }] };
			// The write's own answer says it landed, so the pane is in the core's document from here: the wait
			// below reads the core, not the watcher's copy, for that copy cannot show the pane any longer once
			// the reconciliation has taken it out, however briefly it was there to be seen.
			await watcher.call('doc.set', { name: 'herdr-app', version: read.version, value: fresh });
			await until(async () => {
				const current = await watcher.call<{ value: unknown }>('doc.get', { name: 'herdr-app' });
				const found = isRecord(current.value) ? findTab(current.value, String(tab.id)) : null;
				return found === null || terminalsOf(found.tab.root).every((address) => address === shell);
			}, 'the dead pane to be taken out');
			const last = await watcher.call<{ value: unknown }>('doc.get', { name: 'herdr-app' });
			const space = isRecord(last.value) ? findSpace(last.value, spaceId) : null;
			assert.deepEqual(terminalsOf(tabsOf(space as JsonRecord)[0].root), [shell], 'the pane of the live terminal stayed');
		});

		test('a terminal that ends with no pane of its own leaves the document alone', async () => {
			const before = await watcher.call<{ version: number }>('doc.get', { name: 'herdr-app' });
			const address = await editor.createLoose({ machine: null, folder: FOLDER });
			await watcher.call('terminal.kill', { terminal: address });
			await until(() => watcher.store.get(address)?.state === 'finished', 'the loose terminal to be done');
			await sleep(300);
			const after = await watcher.call<{ version: number }>('doc.get', { name: 'herdr-app' });
			assert.equal(after.version, before.version, 'nothing was written');
		});
	});
	suite('the table a connection starts with', () => {
		test('has what changed while the snapshot was on its way', async () => {
			const SAID = 'After the snapshot was taken';
			const address = agents.address.racing;
			const open = HcConnection.prototype.openStream;
			let reached = false;
			// One subscribe is held past its reply until the report reached the connection, as one does that came in with the reply.
			HcConnection.prototype.openStream = async function (this: HcConnection, method, params, callbacks) {
				const opened = await open.call(this, method, params, {
					...callbacks,
					data: (chunk: Buffer) => {
						callbacks.data(chunk);
						if (chunk.toString('utf8').includes(`"terminal":"${address}"`) && chunk.toString('utf8').includes(`"msg":"${SAID}"`)) {
							reached = true;
						}
					},
				});
				if (method === 'events.subscribe') {
					await agents.say('racing', `blocked|${SAID}`);
					await until(() => reached, 'the report to reach the connection');
				}
				return opened;
			} as typeof HcConnection.prototype.openStream;
			const fresh = new HcWatcher(() => {});
			try {
				fresh.start();
				await until(() => fresh.state.kind === 'ready', 'a second connection');
				assert.equal(fresh.store.get(address)?.status?.state, 'blocked');
			} finally {
				HcConnection.prototype.openStream = open;
				fresh.dispose();
			}
		});
	});

	suite('moving a terminal', () => {
		const FOLDER = tmpdir();
		type PickOne = (items: readonly unknown[], options?: vscode.QuickPickOptions) => Thenable<unknown | undefined>;
		const window = vscode.window as unknown as { showQuickPick: PickOne };
		let pick: PickOne;
		/** What the quick pick is made to answer, as the item it chooses. */
		let answer: unknown;
		/** The titles of the quick picks that were asked. */
		const asked: string[] = [];
		let watcher: HcWatcher;
		let editor: LayoutEditor;
		let actions: SidebarActions;
		let spaceId = '';
		let loose = '';
		const doc = (): JsonRecord | null => {
			const read = watcher.layoutDocs.get('');
			return isRecord(read) ? read : null;
		};
		const space = (): JsonRecord | null => (doc() ? findSpace(doc() as JsonRecord, spaceId) : null);
		const tabs = (): JsonRecord[] => (space() ? tabsOf(space() as JsonRecord) : []);
		const panesOf = (tab: JsonRecord): string[] => terminalsOf(tab.root);
		const paneOf = (terminal: string): string => {
			const found = doc() ? findPaneOfTerminal(doc() as JsonRecord, terminal) : null;
			return found && typeof found.node.id === 'string' ? found.node.id : '';
		};
		const labelsOf = (address: string): Record<string, string> => watcher.store.get(address)?.labels ?? {};

		suiteSetup(async function () {
			this.timeout(60000);
			pick = window.showQuickPick;
			window.showQuickPick = (_items, options) => {
				asked.push(options?.title ?? '');
				return Promise.resolve(answer);
			};
			watcher = new HcWatcher(() => {});
			editor = new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {});
			// What the sidebar last drew, as the quick pick reads it: this space with its tabs, whatever else the suites made.
			const shown = (): ViewState => ({
				connection: { state: 'ready', detail: '' },
				scope: '',
				reduceMotion: 'auto',
				agents: [],
				machines: [
					{ machine: null, title: 'This computer', state: 'connected', why: null, related: true, spaces: [{ key: spaceId, spaceId, title: 'moves', related: true, tabs: tabs().map((tab, index) => ({ key: String(tab.id), spaceId, tabId: String(tab.id), title: tabName(tab, [], index), panes: [], rows: [] })), rows: [] }], rows: [] },
				],
			});
			actions = new SidebarActions(editor, watcher.layoutDocs, shown, new HcInstaller(() => {}, () => {}), new HcMachines(watcher));
			watcher.start();
			await until(() => watcher.state.kind === 'ready', 'the core');
			await editor.createSpace({ machine: null, name: 'moves', folder: FOLDER });
			const made = spacesOf(watcher.layoutDocs.get('')).find((candidate) => candidate.name === 'moves');
			assert.ok(made, 'the space to be made');
			spaceId = String(made.id);
			await editor.createTab({ machine: null, spaceId }, 'first');
			await editor.createTab({ machine: null, spaceId }, 'second');
			loose = await editor.createLoose({ machine: null, folder: FOLDER });
		});

		suiteTeardown(() => {
			window.showQuickPick = pick;
			watcher.dispose();
		});

		test('a terminal of no tab starts as `hc run` starts one: no labels, no keep, no pane', async () => {
			const told = toasts.shown.length;
			const before = watcher.store.all().map((t) => t.address);
			const tabsBefore = tabs().length;
			await actions.run({ type: 'newLooseTerminal', machine: null, spaceId });
			assert.deepEqual(toasts.shown.slice(told), []);
			// The core is shared with the other suites: the new one is told apart by its address, not by its shape.
			const made = watcher.store.all().filter((t) => !before.includes(t.address));
			assert.equal(made.length, 1, 'another terminal was made');
			const fresh = made[0];
			assert.equal(fresh.labels['herdr.space'], spaceId, 'started from the space: the label says so, and herdr-app reads it');
			assert.equal(fresh.labels['herdr.tab'], undefined);
			assert.notEqual(fresh.keep, true, 'not kept: nothing brings it back once it is lost');
			assert.notEqual(watcher.store.get(loose)?.labels['herdr.space'], spaceId, 'the one of the setup, without a space, stays bare');
			assert.notEqual(watcher.store.get(loose)?.keep, true);
			assert.equal(tabs().length, tabsBefore, 'no pane was made for it');
			loose = fresh.address;
		});

		test('moves into a new tab of the space: the pane is in the document, then the labels are on the terminal', async () => {
			const tabsBefore = tabs().length;
			await actions.run({ type: 'moveToNewTab', address: loose, machine: null, spaceId });
			assert.equal(tabs().length, tabsBefore + 1, 'a new tab at the end of the space');
			assert.deepEqual(panesOf(tabs()[tabs().length - 1]), [loose]);
			await until(() => labelsOf(loose)['herdr.space'] === spaceId, 'the space label');
			assert.equal(labelsOf(loose)['herdr.tab'], String(tabs()[tabs().length - 1].id));
			assert.equal(watcher.store.get(loose)?.keep, true, 'kept, as the pane of a tab');
			await until(() => labelsOf(loose).where === `moves / ${tabs().length}`, 'told where it is');
		});

		test('moves out of the tab again: the tab label and keep go, the space label stays, and the empty tab goes with it', async () => {
			const tabsBefore = tabs().length;
			await actions.run({ type: 'moveOutOfTab', address: loose });
			assert.deepEqual([labelsOf(loose)['herdr.space'], labelsOf(loose)['herdr.tab'], labelsOf(loose).where], [spaceId, undefined, undefined], 'the space label stays: it is a line under its space again');
			assert.equal(watcher.store.get(loose)?.keep, false);
			assert.equal(tabs().length, tabsBefore - 1, 'the tab that held only it is gone');
			assert.equal(panesOf(tabs()[0]).includes(loose), false);
		});

		test('keep and unkeep go to hc and come back as the record\u2019s keep', async () => {
			await actions.run({ type: 'setKeep', address: loose, keep: true });
			await until(() => watcher.store.get(loose)?.keep === true, 'the keep on');
			await actions.run({ type: 'setKeep', address: loose, keep: false });
			await until(() => watcher.store.get(loose)?.keep === false, 'the keep off');
		});

		test('moves into a named tab beside its last pane, and swaps places with the pane next to it', async () => {
			await actions.run({ type: 'moveToTab', address: loose, place: { machine: null, spaceId, tabId: String(tabs()[0].id) } });
			const first = tabs()[0];
			const other = panesOf(first).find((address) => address !== loose) ?? '';
			assert.equal(panesOf(first).length, 2, 'the tab is split');
			assert.equal(panesOf(first)[1], loose, 'the moved one beside the last pane, to its right');
			await until(() => labelsOf(loose)['herdr.tab'] === String(first.id), 'the tab label');
			await actions.run({ type: 'swapWithPane', address: loose, place: { machine: null, spaceId, tabId: String(first.id) }, paneId: paneOf(other) });
			assert.deepEqual(panesOf(tabs()[0]), [loose, other], 'the panes stayed, the terminals exchanged');
			assert.equal(labelsOf(other)['herdr.tab'], String(tabs()[0].id), 'both keep the tab');
		});

		test('moves beside a pane to the left of it', async () => {
			const first = tabs()[0];
			const other = panesOf(first).find((address) => address !== loose) ?? '';
			await actions.run({ type: 'moveToPane', address: loose, place: { machine: null, spaceId, tabId: String(first.id) }, paneId: paneOf(other), direction: 'left' });
			assert.deepEqual(panesOf(tabs()[0]), [loose, other], 'in front of the pane it was dropped beside');
		});

		test('a tab moves within its space', async () => {
			const second = String(tabs()[1].id);
			const told = toasts.shown.length;
			await actions.run({ type: 'moveTab', machine: null, spaceId, tabId: second, beforeTabId: String(tabs()[0].id) });
			assert.equal(String(tabs()[0].id), second, 'second is now first');
			assert.deepEqual(toasts.shown.slice(told), [], 'the numbering of the unnamed is told by the where label, as the new tab test shows');
		});

		test('a space moves within its machine', async () => {
			await editor.createSpace({ machine: null, name: 'zzz', folder: FOLDER });
			const read = watcher.layoutDocs.get('');
			const zzz = spacesOf(isRecord(read) ? read : {}).find((candidate) => candidate.name === 'zzz');
			assert.ok(zzz, 'the other space to be made');
			// Other suites leave their spaces in the same document: only this pair is asserted, by where it lands.
			const ids = () => spacesOf(doc() as JsonRecord).map((each) => String(each.id));
			await actions.run({ type: 'moveSpace', machine: null, spaceId: String(zzz.id), beforeSpaceId: spaceId });
			assert.ok(ids().indexOf(String(zzz.id)) < ids().indexOf(spaceId), 'zzz is now in front of moves');
		});

		test('the way without a mouse asks for the space and then the tab', async () => {
			const first = String(tabs()[0].id);
			const spaceItem = { label: 'moves', description: '', spaceId, tabs: [{ label: 'first', tabId: first }] };
			answer = spaceItem;
			const tabItem = { label: 'first', tabId: first };
			window.showQuickPick = (_items, options) => {
				asked.push(options?.title ?? '');
				return Promise.resolve(asked.length === 1 ? spaceItem : tabItem);
			};
			await actions.run({ type: 'pickTabToMoveTo', address: loose });
			assert.deepEqual(asked.slice(-2), ['Move the terminal into which space?', 'Move the terminal into which tab of "moves"?']);
			await until(() => labelsOf(loose)['herdr.tab'] === first, 'moved into the chosen tab');
		});

		test('a terminal started from the space hangs under it, and goes when the space goes', async () => {
			const before = watcher.store.all().map((t) => t.address);
			await actions.run({ type: 'newLooseTerminal', machine: null, spaceId });
			const made = watcher.store.all().filter((t) => !before.includes(t.address));
			assert.equal(made.length, 1, 'another terminal was made');
			const home = made[0].address;
			await until(() => labelsOf(home)['herdr.space'] === spaceId, 'the home label');
			assert.equal(labelsOf(home)['herdr.tab'], undefined, 'no tab label yet: it is no tab’s pane, so herdr-app has not placed it');
			assert.notEqual(watcher.store.get(home)?.keep, true);
			assert.deepEqual(editor.looseTerminalsOf(null, spaceId).includes(home), true, 'the editor counts it for the delete question');
			await actions.run({ type: 'moveToNewTab', address: home, machine: null, spaceId });
			assert.deepEqual(editor.looseTerminalsOf(null, spaceId).includes(home), false, 'in a tab it is the tab’s to end, not the birth space’s');
			await actions.run({ type: 'moveOutOfTab', address: home });
			await until(() => labelsOf(home)['herdr.space'] === spaceId && !labelsOf(home)['herdr.tab'], 'out again: the space label stays, the tab label is gone');
			assert.deepEqual(editor.looseTerminalsOf(null, spaceId).includes(home), true, 'loose again, it is the space’s to end');
			await editor.deleteSpace({ machine: null, spaceId });
			await until(() => watcher.store.get(home)?.state === 'finished', 'the space took its loose terminal with it');
		});
	});

	suite('the extension as VS Code runs it', () => {
		// Before the extension is connected, the terminal the command opens is named by the address alone.
		async function open(name: string): Promise<void> {
			const address = agents.address[name];
			for (let attempt = 0; attempt < 60 && attached(name).length === 0; attempt++) {
				await vscode.commands.executeCommand('herdr-core-sidebar.openTerminal', address);
				for (const terminal of vscode.window.terminals.filter((candidate) => candidate.name.startsWith(`${address} (`))) {
					terminal.dispose();
				}
				await sleep(250);
			}
			assert.equal(attached(name).length, 1, `${name} as a VS Code terminal`);
		}

		test('the command that a click on a row calls attaches the terminal; it is told, and Go to terminal brings it to the front', async () => {
			await open('gamma');
			await open('beta');
			await until(() => inFront('beta'), 'beta in front');
			toasts.shown.length = 0;
			let choose: ((button: string) => void) | undefined;
			toasts.answer = () => new Promise<string | undefined>((resolve) => (choose = resolve));
			await agents.say('gamma', 'blocked|Allow this command?');
			await until(() => toasts.shown.length === 1, 'the notification');
			assert.deepEqual(toasts.shown[0], { kind: 'warning', message: `gamma (${agents.address.gamma}) is blocked: Allow this command?`, buttons: [GO_TO_TERMINAL, DISMISS] });
			choose?.(GO_TO_TERMINAL);
			await until(() => inFront('gamma'), 'gamma in front');
			toasts.answer = undefined;
		});
	});
});
