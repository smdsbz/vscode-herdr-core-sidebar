import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { FOLLOW_COMMAND, helperFor, idFromQuery, SHOW_COMMAND, type Answer, type Ask } from './helper';

/** How long the helper may take to show a notification and answer; then it is ended and the notification counts as not shown. */
const HELPER_TIMEOUT_MS = 10_000;

export function activate(context: vscode.ExtensionContext): void {
	const script = vscode.Uri.joinPath(context.extensionUri, 'toast.ps1').fsPath;
	const icon = vscode.Uri.joinPath(context.extensionUri, 'icon.png').fsPath;
	const scheme = vscode.env.uriScheme;
	context.subscriptions.push(
		vscode.commands.registerCommand(SHOW_COMMAND, (ask: Ask): Promise<Answer> => show(ask, { script, icon, scheme, env: process.env })),
		// The click on a Windows notification opens this URI; VS Code brings its window to the front and hands the URI over.
		vscode.window.registerUriHandler({
			handleUri: (uri) => {
				const id = idFromQuery(uri.query);
				return id ? vscode.commands.executeCommand(FOLLOW_COMMAND, id) : undefined;
			},
		}),
	);
}

async function show(ask: Ask, options: Parameters<typeof helperFor>[2]): Promise<Answer> {
	const helper = helperFor(process.platform, ask, options);
	if (!helper) {
		return { shown: false, click: false, error: process.platform === 'linux' ? 'no display' : `unsupported on ${process.platform}` };
	}
	return new Promise((resolve) => {
		let out = '';
		let err = '';
		const child = spawn(helper.file, helper.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
		const timer = setTimeout(() => {
			child.kill();
			resolve({ shown: false, click: false, error: 'the helper did not answer in time' });
		}, HELPER_TIMEOUT_MS);
		const answer = (value: Answer): void => {
			clearTimeout(timer);
			resolve(value);
		};
		child.on('error', (error) => answer({ shown: false, click: false, error: error.message }));
		child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
		child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
		child.on('close', (code) => {
			const own = helper.answers ? answered(out) : undefined;
			if (own) {
				return answer(own);
			}
			if (code === 0) {
				return answer({ shown: true, click: helper.click });
			}
			answer({ shown: false, click: false, error: err.trim() || (code === null ? 'the helper was ended' : `the helper exited with ${code}`) });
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
