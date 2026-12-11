import { spawn } from 'node:child_process';

/** How hc's installer is fetched and run, as hc's README gives it for each platform. */
export interface InstallerCommand {
	file: string;
	args: string[];
}

/**
 * The official install command of herdr-core, verbatim from its README: the
 * script needs no terminal, installs to hc's default folder and starts no core.
 */
export function installCommand(platform: NodeJS.Platform = process.platform): InstallerCommand {
	return platform === 'win32'
		? { file: 'powershell.exe', args: ['-NoProfile', '-Command', 'irm https://releases.herdr.dev/core/install.ps1 | iex'] }
		: { file: 'sh', args: ['-c', 'curl -fsSL https://releases.herdr.dev/core/install.sh | sh'] };
}

/** What the installer has written, for the message that says why it failed. */
export interface InstallerLog {
	line(text: string): void;
}

/** A cancellation token: only `isCancellationRequested` is asked of it. */
export interface CancelToken {
	readonly isCancellationRequested: boolean;
}

/** The person cancelled the install: nothing is told of it, so it is told apart from a failure. */
export class InstallCancelledError extends Error {
	constructor() {
		super('the install was cancelled');
		this.name = 'InstallCancelledError';
	}
}

const TAIL_CAP = 8 * 1024;

/** The text without the colors a terminal would have been given. */
export function stripAnsi(text: string): string {
	return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

/**
 * What a failed installer said, for the error that tells why: its own reason
 * when it printed one (`hc: …`), else the first line of its errors, since
 * PowerShell reports a failed download first and where it happened after.
 */
export function installerFailure(stderr: string, stdout: string): string | undefined {
	const lines = (text: string): string[] => stripAnsi(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	const errors = lines(stderr);
	return errors.filter((line) => line.startsWith('hc: ')).at(-1) ?? errors[0] ?? lines(stdout).at(-1);
}

/**
 * Runs the installer's script, line by line into the log, and resolves once it
 * has exited zero. A failing script prints `hc: <reason>`, which is what the
 * error carries; cancelling ends the child process and rejects with an
 * `InstallCancelledError`.
 */
export function runInstaller(command: InstallerCommand, token: CancelToken, log: InstallerLog): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(command.file, command.args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		/** What each stream wrote last. The errors are kept from their first line, for the reason above. */
		let out = '';
		let err = '';
		const keep = (errors: boolean) => (chunk: Buffer): void => {
			const text = chunk.toString('utf8');
			if (errors) {
				err = (err + text).slice(-TAIL_CAP);
			} else {
				out = (out + text).slice(-TAIL_CAP);
			}
			for (const line of text.split(/\r?\n/).filter((part) => part.trim())) {
				log.line(line);
			}
		};
		child.stdout?.on('data', keep(false));
		child.stderr?.on('data', keep(true));
		const stopper = setInterval(() => {
			if (token.isCancellationRequested) {
				child.kill();
			}
		}, 200);
		const done = (error?: Error): void => {
			clearInterval(stopper);
			if (error) {
				reject(error);
			} else {
				resolve();
			}
		};
		child.on('error', (cause: Error) => done(new Error(`hc's installer could not be started: ${cause.message}`)));
		child.on('exit', (code) => {
			if (token.isCancellationRequested) {
				done(new InstallCancelledError());
				return;
			}
			if (code !== 0) {
				const reason = installerFailure(err, out);
				done(new Error(`hc's installer failed${reason ? `: ${reason}` : ` (exit code ${code ?? 'null'})`}`));
				return;
			}
			done();
		});
	});
}
