import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import * as vscode from 'vscode';
import { terminalDisplay } from '../../terminal/display';
import { TerminalManager } from '../../terminal/manager';
import { TerminalNotifier } from '../../terminal/notifier';
import { HcWatcher } from '../../hc/watch';
import { HcConnection } from '../../hc/connection';
import { findSpace, spacesOf, tabsOf, terminalsOf } from '../../hc/document';
import { LayoutEditor, type Place } from '../../hc/editor';
import { tabName } from '../../hc/names';
import { isRecord, SEEN_LABEL, statusDot, WHERE_LABEL, type Dot, type JsonRecord, type Terminal } from '../../hc/types';
import { SidebarActions } from '../../view/actions';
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
		return Agents.start({ alpha: 'working', beta: 'blocked|Need your approval', gamma: 'working', racing: 'working' }).then((started) => {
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
