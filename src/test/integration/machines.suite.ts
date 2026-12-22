import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import * as vscode from 'vscode';
import { terminalDisplay } from '../../terminal/display';
import { HcRpcError } from '../../hc/connection';
import { LayoutEditor } from '../../hc/editor';
import { resolveHc } from '../../hc/executable';
import { installCommand, type InstallerCommand } from '../../hc/install';
import { shellLine } from '../../hc/machines';
import type { MachineInfo } from '../../hc/types';
import { HcWatcher } from '../../hc/watch';
import { SidebarActions, type MachineTools } from '../../view/actions';
import { HcInstaller } from '../../view/installer';
import { HcMachines } from '../../view/machines';
import { Toasts, sleep, stopCore, until } from './harness';

const INSTALL_HC = 'Install hc';
const RUN_IN_A_TERMINAL = 'Run in a terminal';
/** An address that stands for a machine of the person's, for the text the notifications show. */
const TARGET = 'user@10.0.0.7';
const SH = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : 'sh';

const INSTALLED = 'herdr-core (hc) is installed.';
const MISSING = 'hc was not found on this computer.';
/** The shell the extension gives a terminal it opens, so the line typed into it is read as written. */
const OWN_SHELL = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';

/** What a terminal the extension opened was named, the shell it was given, and what was typed into it. */
interface MadeTerminal {
	name: string;
	shell: string | undefined;
	lines: string[];
}

/** The machines, as a stand-in: what it was asked, and what it is to answer next. */
class MachinesStub implements MachineTools {
	version = '0.1.23';
	readonly added: string[] = [];
	readonly installed: { target: string; token: vscode.CancellationToken | null }[] = [];
	ask: (target: string) => Promise<MachineInfo> = async () => {
		throw new Error('no answer was set for the add');
	};
	installAnswer: (target: string) => Promise<MachineInfo> = async () => {
		throw new Error('no answer was set for the install');
	};

	constructor(private readonly inATerminal: (...args: string[]) => void) {}

	add(target: string): Promise<MachineInfo> {
		this.added.push(target);
		return this.ask(target);
	}

	installThere(target: string, token: vscode.CancellationToken): Promise<MachineInfo> {
		this.installed.push({ target, token });
		return this.installAnswer(target);
	}

	inTerminal(...args: string[]): void {
		this.inATerminal(...args);
	}
}

/** A machine the stub answers with, once it is added. */
const machine = (name: string): MachineInfo => ({ name, target: TARGET, state: 'connected', why: null, temporary: false });

const missingHc = (): HcRpcError => new HcRpcError(-32000, `hc is not installed on ${TARGET}`, 'hc_missing', 'in a terminal, `hc machine add …` offers to copy this hc there');

suite('machines and a missing hc', () => {
	const toasts = new Toasts(vscode.window);

	suiteSetup(function () {
		this.timeout(60000);
		toasts.record();
	});

	suiteTeardown(function () {
		this.timeout(60000);
		toasts.restore();
		// The watchers here started the session's core by connecting to it, so it is theirs to stop.
		return resolveHc(undefined).then((hc) => stopCore(hc));
	});

	suite('machines in the sidebar, over the connection', () => {
		let watcher: HcWatcher;
		let real: HcMachines;
		let actions: SidebarActions;
		let executable: string;
		/** What the person answers when asked for the address. */
		let answer: string | undefined;
		const asks: vscode.InputBoxOptions[] = [];
		const made: MadeTerminal[] = [];
		type Ask = (options: vscode.InputBoxOptions) => Thenable<string | undefined>;
		type Create = (options: vscode.TerminalOptions) => vscode.Terminal;
		let ask: Ask;
		let create: Create;

		suiteSetup(function () {
			this.timeout(60000);
			const window = vscode.window as unknown as { showInputBox: Ask; createTerminal: Create };
			ask = window.showInputBox;
			create = window.createTerminal;
			window.createTerminal = (options) => {
				const terminal: MadeTerminal = { name: options.name ?? '', shell: options.shellPath, lines: [] };
				made.push(terminal);
				return {
					name: terminal.name,
					sendText: (text: string) => terminal.lines.push(text),
					show: () => undefined,
					dispose: () => undefined,
				} as unknown as vscode.Terminal;
			};
			window.showInputBox = (options) => {
				asks.push(options);
				return Promise.resolve(answer);
			};
			watcher = new HcWatcher(() => {});
			real = new HcMachines(watcher);
			const installer = new HcInstaller(() => watcher.refresh(), () => {});
			actions = new SidebarActions(new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {}), watcher.layoutDocs, () => null, installer, new MachinesStub((...args) => real.inTerminal(...args)));
			watcher.start();
			return until(() => {
				if (watcher.state.kind !== 'ready') {
					return false;
				}
				executable = watcher.state.executable;
				return true;
			}, 'the core');
		});

		suiteTeardown(function () {
			this.timeout(60000);
			const window = vscode.window as unknown as { showInputBox: Ask; createTerminal: Create };
			window.showInputBox = ask;
			window.createTerminal = create;
			made.length = 0;
			watcher.dispose();
		});

		test('adding a machine without hc is refused as hc_missing, and nothing is kept', async () => {
			const before = JSON.stringify(watcher.machines);
			try {
				await watcher.call('machine.add', { via: `"${SH}" -c "exit 127"`, name: 'bare' });
				assert.fail('machine.add was to refuse a machine without hc');
			} catch (error) {
				assert.ok(error instanceof HcRpcError, 'the refusal is an rpc error');
				assert.equal(error.kind, 'hc_missing');
				assert.match(error.message, /hc is not installed on/);
			}
			assert.equal(JSON.stringify(watcher.machines), before, 'nothing was kept of the refused machine');
		});

		test('a machine is asked its address once, and the toast tells of it', async () => {
			const stub = machinesOf(actions);
			stub.ask = async () => machine('bare');
			answer = TARGET;
			const told = toasts.shown.length;
			await actions.run({ type: 'addMachine' });
			assert.deepEqual(asks[asks.length - 1], {
				title: 'Add a machine',
				prompt: 'How ssh reaches it: user@host, a Host from your SSH config, or host:port.',
				placeHolder: 'user@host',
				ignoreFocusOut: true,
			});
			assert.deepEqual(toasts.shown.slice(told), [{ kind: 'info', message: 'Added bare.', buttons: [] }]);
		});

		test('with a project open, the toast is the same: the row of the machine is in the list from then on', async () => {
			const stub = machinesOf(actions);
			stub.ask = async () => machine('bare');
			answer = TARGET;
			const workspace = vscode.workspace as unknown as { workspaceFolders?: vscode.WorkspaceFolder[] };
			const saved = Object.getOwnPropertyDescriptor(workspace, 'workspaceFolders');
			Object.defineProperty(workspace, 'workspaceFolders', { value: [{ uri: vscode.Uri.file(join(tmpdir(), 'project')), name: 'project', index: 0 }], configurable: true });
			try {
				const told = toasts.shown.length;
				await actions.run({ type: 'addMachine' });
				assert.deepEqual(toasts.shown.slice(told).map((toast) => toast.message), ['Added bare.']);
			} finally {
				if (saved) {
					Object.defineProperty(workspace, 'workspaceFolders', saved);
				} else {
					delete (workspace as { workspaceFolders?: unknown }).workspaceFolders;
				}
			}
		});

		test('a machine without hc is asked about in a modal, and Cancel leaves it alone', async () => {
			const stub = machinesOf(actions);
			stub.ask = async () => {
				throw missingHc();
			};
			stub.added.length = 0;
			stub.installed.length = 0;
			answer = TARGET;
			// The modal carries its own Cancel: declining it is answering nothing.
			toasts.answer = undefined;
			const told = toasts.shown.length;
			await actions.run({ type: 'addMachine' });
			const modal = toasts.shown[told];
			assert.equal(modal.kind, 'info');
			assert.equal(modal.message, `Install herdr-core on ${TARGET}?`);
			const [options, ...buttons] = modal.buttons as unknown[];
			assert.deepEqual(options, { modal: true, detail: 'hc is not installed there. This hc (0.1.23) is copied over ssh, and started there.' });
			assert.deepEqual(buttons, [INSTALL_HC]);
			assert.deepEqual(stub.installed, [], 'nothing was installed');
			assert.deepEqual(stub.added, [TARGET], 'the machine was not added again');
			assert.deepEqual(made, [], 'no terminal was opened');
		});

		test('agreeing to the modal copies hc there by the same address, which adds the machine too', async () => {
			const stub = machinesOf(actions);
			stub.ask = async () => {
				throw missingHc();
			};
			stub.installAnswer = async () => machine('bare');
			stub.added.length = 0;
			stub.installed.length = 0;
			answer = TARGET;
			toasts.answer = INSTALL_HC;
			const told = toasts.shown.length;
			await actions.run({ type: 'addMachine' });
			// The failed add's question and its install are told of on their own: they finish when they finish.
			await until(() => stub.installed.length === 1, 'the install to be asked for');
			await until(() => toasts.shown.slice(told).some((toast) => toast.message === 'Added bare.'), 'the machine to be told added');
			assert.deepEqual(stub.installed.map((asked) => asked.target), [TARGET], 'the same address was installed to');
			assert.deepEqual(stub.added, [TARGET], 'the machine was not asked for again: the install adds it');
			assert.deepEqual(
				toasts.shown.slice(told).map((toast) => [toast.kind, toast.message]),
				[
					['info', `Install herdr-core on ${TARGET}?`],
					['info', 'Added bare.'],
				],
				'the question, then the good news, and nothing else',
			);
			toasts.answer = undefined;
		});

		test('a machine that cannot be reached is told of with the terminal to answer in', async () => {
			const stub = machinesOf(actions);
			stub.ask = async () => {
				throw new HcRpcError(-32000, `cannot reach ${TARGET}: the port is closed`, 'unreachable');
			};
			answer = TARGET;
			toasts.answer = RUN_IN_A_TERMINAL;
			const told = toasts.shown.length;
			await actions.run({ type: 'addMachine' });
			assert.deepEqual(toasts.shown[told], { kind: 'error', message: `Could not add ${TARGET}: cannot reach ${TARGET}: the port is closed`, buttons: [RUN_IN_A_TERMINAL] });
			await until(() => made.length === 1, 'the terminal to be opened');
			assert.equal(made[0].name, 'hc machine add');
			assert.equal(made[0].shell, OWN_SHELL, 'a shell whose syntax the typed line is written in');
			assert.equal(made[0].lines[0], shellLine(process.platform, executable, 'machine', 'add', TARGET));
		});

		test('Log in in a terminal types the login line for the machine', async () => {
			await actions.run({ type: 'loginMachine', machine: 'bare' });
			await until(() => made.length === 2, 'the terminal to be opened');
			assert.equal(made[1].name, 'hc machine login');
			assert.equal(made[1].shell, OWN_SHELL);
			assert.equal(made[1].lines[0], shellLine(process.platform, executable, 'machine', 'login', 'bare'));
		});
	});

	suite('the sidebar without an hc', () => {
		let watcher: HcWatcher;
		let empty: string | undefined;
		const saved = { PATH: '', LOCALAPPDATA: '', HC_INSTALL_DIR: '' };

		suiteSetup(function () {
			this.timeout(60000);
			watcher = new HcWatcher(() => {});
			watcher.start();
			return until(() => watcher.state.kind === 'ready', 'the core');
		});

		suiteTeardown(function () {
			this.timeout(60000);
			if (empty) {
				restore();
			}
			watcher.dispose();
		});

		/** Points the places hc is looked for at a folder with nothing in it. */
		function hide(): void {
			saved.PATH = process.env.PATH ?? '';
			saved.LOCALAPPDATA = process.env.LOCALAPPDATA ?? '';
			saved.HC_INSTALL_DIR = process.env.HC_INSTALL_DIR ?? '';
			empty = mkdtempSync(join(tmpdir(), 'herdr-sidebar-no-hc-'));
			process.env.PATH = empty;
			if (process.platform === 'win32') {
				process.env.LOCALAPPDATA = empty;
			} else {
				process.env.HC_INSTALL_DIR = empty;
			}
		}

		/** Puts the places hc is looked for back, and takes the empty folder away. */
		function restore(): void {
			process.env.PATH = saved.PATH;
			process.env.LOCALAPPDATA = saved.LOCALAPPDATA;
			process.env.HC_INSTALL_DIR = saved.HC_INSTALL_DIR;
			if (empty) {
				rmSync(empty, { recursive: true, force: true });
				empty = undefined;
			}
		}

		function actionsOf(run: (command: InstallerCommand, token: { isCancellationRequested: boolean }, log: { line(text: string): void }) => Promise<void>): SidebarActions {
			const installer = new HcInstaller(() => watcher.refresh(), () => {}, run);
			const noMachines: MachineTools = {
				version: '',
				add: async () => {
					throw new Error('the machines were not to be asked while hc is missing');
				},
				installThere: async () => {
					throw new Error('the machines were not to be asked while hc is missing');
				},
				inTerminal: () => {
					throw new Error('the machines were not to be asked while hc is missing');
				},
			};
			return new SidebarActions(new LayoutEditor(watcher, () => terminalDisplay({ fg: null, bg: null, cursor: null }), () => {}), watcher.layoutDocs, () => null, installer, noMachines);
		}

		test('a refresh without an hc is an error that says this computer has none', async () => {
			hide();
			try {
				watcher.refresh();
				await until(() => watcher.state.kind === 'error' && watcher.state.missing === true, 'the missing hc to be told');
				assert.equal(watcher.state.kind === 'error' ? watcher.state.message : '', MISSING);
			} finally {
				restore();
			}
		});

		test('Install hc runs hc\u{2019}s own command, and the sidebar connects again after it', async () => {
			hide();
			let received: InstallerCommand | undefined;
			try {
				watcher.refresh();
				await until(() => watcher.state.kind === 'error' && watcher.state.missing === true, 'the missing hc to be told');
				const actions = actionsOf(async (command) => {
					received = command;
				});
				await actions.run({ type: 'install' });
			} finally {
				restore();
			}
			assert.deepEqual(received, installCommand(), 'the fake runner was given hc\u{2019}s own command');
			await until(() => watcher.state.kind === 'ready', 'the core again');
			await until(() => toasts.shown.some((toast) => toast.kind === 'info' && toast.message === INSTALLED), 'the installed toast');
		});

		test('a failing install is told as an error, with what the installer said', async () => {
			hide();
			try {
				watcher.refresh();
				await until(() => watcher.state.kind === 'error' && watcher.state.missing === true, 'the missing hc to be told');
				const told = toasts.shown.length;
				const actions = actionsOf(async () => {
					throw new Error("hc's installer failed: hc: the download failed");
				});
				await actions.run({ type: 'install' });
				assert.deepEqual(toasts.shown.slice(told), [{ kind: 'error', message: "herdr-core sidebar: hc's installer failed: hc: the download failed", buttons: [] }]);
			} finally {
				restore();
			}
		});

		test('a core that cannot be reached is tried again five seconds apart, five times, then only a refresh connects', async () => {
			/** When each failed attempt was told of. */
			const failedAt: number[] = [];
			const mine = new HcWatcher((text) => {
				if (text.startsWith('connection failed')) {
					failedAt.push(Date.now());
				}
			});
			hide();
			try {
				mine.start();
				// The first attempt and five retries: each failure is told, then nothing is tried any more.
				await until(() => failedAt.length >= 6, 'six attempts to be made', 30000);
				await sleep(6500);
				restore();
				await sleep(1500);
				assert.equal(failedAt.length, 6, 'no attempt after the five retries, whether or not hc is back');
				assert.ok(mine.state.kind === 'error' && mine.state.missing === true, 'the last failure is still what is shown');
				mine.refresh();
				await until(() => mine.state.kind === 'ready', 'the core, once refreshed');
			} finally {
				restore();
				mine.dispose();
			}
			const between = failedAt.slice(1).map((at, index) => at - failedAt[index]);
			assert.equal(between.length, 5, 'the first attempt and five retries');
			for (const ms of between) {
				assert.ok(ms >= 4500 && ms <= 7000, `five seconds from one attempt to the next, not ${between} ms each`);
			}
		});
	});
});

/** The machines the actions were built with, for what they were asked in a test. */
function machinesOf(actions: SidebarActions): MachinesStub {
	return (actions as unknown as { machines: MachinesStub }).machines;
}
