import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { CLIPBOARD_COMMAND, readClipboardFiles, type ClipboardFilesAnswer } from './clipboard';
import { described, FOLLOW_COMMAND, helperFor, idFromQuery, SHOW_COMMAND, type Answer, type Ask, type Helper } from './helper';

/** How long the helper may take to show a notification and answer; then it is ended and the notification counts as not shown. */
const HELPER_TIMEOUT_MS = 10_000;
/** How much of the helper's stderr the log holds. */
const STDERR_IN_LOG = 300;

export function activate(context: vscode.ExtensionContext): void {
	// One line per request the sidebar makes, and per URI a click opens: what was run and what came of it, for
	// the person to read when no notification came.
	const channel = vscode.window.createOutputChannel('herdr-core sidebar notifier');
	const log = (message: string): void => channel.appendLine(`${new Date().toISOString()} ${message}`);
	const script = vscode.Uri.joinPath(context.extensionUri, 'toast.ps1').fsPath;
	const icon = vscode.Uri.joinPath(context.extensionUri, 'icon.png').fsPath;
	const scheme = vscode.env.uriScheme;
	context.subscriptions.push(
		channel,
		vscode.commands.registerCommand(SHOW_COMMAND, (ask: Ask): Promise<Answer> => show(ask, { script, icon, scheme, env: process.env }, log)),
		vscode.commands.registerCommand(CLIPBOARD_COMMAND, (): Promise<ClipboardFilesAnswer> => readClipboardFiles(log)),
		// The click on a Windows notification opens this URI; VS Code brings its window to the front and hands the URI over.
		vscode.window.registerUriHandler({
			handleUri: (uri) => {
				const id = idFromQuery(uri.query);
				if (!id) {
					log('URI received with no id in its query; the follow-up command not run');
					return undefined;
				}
				return vscode.commands.executeCommand(FOLLOW_COMMAND, id).then(
					() => log(`URI received for ${id}; the follow-up command ran`),
					(error: unknown) => log(`URI received for ${id}; the follow-up command failed: ${error instanceof Error ? error.message : String(error)}`),
				);
			},
		}),
	);
}

async function show(ask: Ask, options: Parameters<typeof helperFor>[2], log: (message: string) => void): Promise<Answer> {
	const platform = process.platform;
	const what = `${platform}: ${ask.title} (body of ${ask.body.length} characters)`;
	const helper = helperFor(platform, ask, options);
	if (!helper) {
		const error = platform === 'linux' ? 'no display' : `unsupported on ${platform}`;
		const why = platform === 'linux' ? 'notify-send looked for; neither DISPLAY nor WAYLAND_DISPLAY is set' : 'no helper for this platform';
		log(`${what}; nothing run: ${why}`);
		return { shown: false, click: false, error };
	}
	const { answer, outcome } = await run(helper);
	log(`${what}; ${described(helper, ask)}; ${outcome}`);
	return answer;
}

/** The helper's answer, and what happened for the log: the exit code or the spawn error, and the end of its stderr. */
function run(helper: Helper): Promise<{ answer: Answer; outcome: string }> {
	return new Promise((resolve) => {
		let out = '';
		let err = '';
		const child = spawn(helper.file, helper.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
		const done = (answer: Answer, outcome: string): void => {
			clearTimeout(timer);
			const tail = err.trim() ? `; stderr: ${err.trim().slice(-STDERR_IN_LOG).replace(/\r?\n/g, ' ')}` : '';
			resolve({ answer, outcome: `${outcome}${tail}` });
		};
		const timer = setTimeout(() => {
			child.kill();
			done({ shown: false, click: false, error: 'the helper did not answer in time' }, `ended after ${HELPER_TIMEOUT_MS / 1000} seconds without an answer`);
		}, HELPER_TIMEOUT_MS);
		child.on('error', (error) => done({ shown: false, click: false, error: error.message }, `spawn error ${error.message}`));
		child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
		child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
		child.on('close', (code) => {
			const own = helper.answers ? answered(out) : undefined;
			if (own) {
				return done(own, `exit code ${code}; answered ${JSON.stringify(own)}`);
			}
			if (code === 0) {
				return done({ shown: true, click: helper.click }, `exit code ${code}; no answer of its own, so shown`);
			}
			done({ shown: false, click: false, error: err.trim() || (code === null ? 'the helper was ended' : `the helper exited with ${code}`) }, `exit code ${code}; no answer of its own, so not shown`);
		});
		// Nothing is written to the helper: its request is one argument. A helper that leaves before reading is not one of ours.
		child.stdin.on('error', () => {});
		child.stdin.end();
	});
}

/** The helper's own answer: the last line it wrote, when that is one. */
function answered(out: string): Answer | undefined {
	const line = out.trim().split(/\r?\n/).pop() ?? '';
	try {
		const value = JSON.parse(line) as Partial<Answer>;
		return typeof value.shown === 'boolean' ? { shown: value.shown, click: false, error: value.error } : undefined;
	} catch {
		return undefined;
	}
}
