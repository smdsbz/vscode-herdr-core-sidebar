import { spawn } from 'node:child_process';

/** What the sidebar asks the clipboard helper for: each file on the shell clipboard, with its size. */
export interface ClipboardFile {
	path: string;
	bytes: number;
}

/** What the helper answers: the files, how many folders the selection also had, and why nothing when none. */
export interface ClipboardFilesAnswer {
	files: ClipboardFile[];
	dirs: number;
	error?: string;
}

/** The command the sidebar runs, in this extension's own host: VS Code routes it to the host on the person's machine, where the clipboard is. */
export const CLIPBOARD_COMMAND = '_herdr-core-sidebar-notifier.clipboardFiles';

/** How long the helper may take to read the clipboard and answer; then it is ended. Under the sidebar's own wait, so the sidebar is not the first to give up. */
export const CLIPBOARD_TIMEOUT_MS = 4_000;

/** The PowerShell the helper runs: the shell clipboard's file drop list as one JSON line. Folders are counted, not listed. `-SelfTest` prints a fixed answer with a Chinese name and touches no clipboard. */
export function clipboardFilesScript(selfTest = false): string {
	const head = `$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
`;
	if (selfTest) {
		return `${head}Write-Output (ConvertTo-Json @{ files = @(@{ path = 'C:\\示例\\中文 名.txt'; bytes = 12345 }); dirs = 1 } -Compress)
`;
	}
	return `${head}$answer = @{ files = @(); dirs = 0; error = $null }
try {
	$data = $null
	for ($n = 0; $n -lt 8 -and $null -eq $data; $n++) {
		try { $data = [System.Windows.Forms.Clipboard]::GetDataObject() } catch { Start-Sleep -Milliseconds 250 }
	}
	if ($null -eq $data) { throw 'the clipboard could not be opened' }
	$drop = $data.GetData([System.Windows.Forms.DataFormats]::FileDrop)
	if ($null -ne $drop) {
		foreach ($path in $drop) {
			$item = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
			if ($null -eq $item) { continue }
			if ($item.PSIsContainer) { $answer.dirs++ } else { $answer.files += @{ path = $item.FullName; bytes = $item.Length } }
		}
	}
} catch {
	$answer.error = $_.Exception.Message
}
Write-Output (ConvertTo-Json $answer -Compress)
`;
}

/** The script as the one base64 argument, which no quoting can mangle. */
export function encodedClipboardFilesScript(selfTest = false): string {
	return Buffer.from(clipboardFilesScript(selfTest), 'utf16le').toString('base64');
}

/** What the helper's JSON line stands for; anything else is not an answer. */
export function parseClipboardFiles(value: unknown): ClipboardFilesAnswer | undefined {
	if (typeof value !== 'object' || value === null) {
		return undefined;
	}
	const record = value as { files?: unknown; dirs?: unknown; error?: unknown };
	if (!Array.isArray(record.files)) {
		return undefined;
	}
	const files: ClipboardFile[] = [];
	for (const entry of record.files) {
		if (typeof entry !== 'object' || entry === null) {
			return undefined;
		}
		const file = entry as { path?: unknown; bytes?: unknown };
		if (typeof file.path !== 'string' || typeof file.bytes !== 'number') {
			return undefined;
		}
		files.push({ path: file.path, bytes: file.bytes });
	}
	return {
		files,
		dirs: typeof record.dirs === 'number' ? record.dirs : 0,
		error: typeof record.error === 'string' && record.error ? record.error : undefined,
	};
}

/** Reads the shell clipboard's files with the helper, or answers the reason when it cannot; never throws, never stays silent. */
export function readClipboardFiles(log: (message: string) => void): Promise<ClipboardFilesAnswer> {
	return new Promise((resolve) => {
		const child = spawn(
			'powershell.exe',
			['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedClipboardFilesScript()],
			{ windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
		);
		let out = '';
		let err = '';
		let done = false;
		const finish = (answer: ClipboardFilesAnswer, what: string): void => {
			if (done) {
				return;
			}
			done = true;
			clearTimeout(timer);
			log(what);
			resolve(answer);
		};
		const timer = setTimeout(() => {
			child.kill();
			finish({ files: [], dirs: 0, error: 'the helper did not answer in time' }, `ended after ${CLIPBOARD_TIMEOUT_MS / 1000} seconds without an answer`);
		}, CLIPBOARD_TIMEOUT_MS);
		child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
		child.stderr?.on('data', (chunk: Buffer) => (err = (err + chunk.toString('utf8')).slice(-300)));
		child.on('error', (error) => finish({ files: [], dirs: 0, error: error.message }, `spawn error ${error.message}`));
		child.on('exit', (code) => {
			const line = out.split(/\r?\n/).find((candidate) => candidate.trim().startsWith('{'));
			let parsed: ClipboardFilesAnswer | undefined;
			if (line) {
				try {
					parsed = parseClipboardFiles(JSON.parse(line));
				} catch {
					parsed = undefined;
				}
			}
			if (parsed) {
				const why = parsed.error ? `, ${parsed.error}` : '';
				finish(parsed, `exit code ${code}: ${parsed.files.length} file(s), ${parsed.dirs} folder(s)${why}`);
				return;
			}
			finish(
				{ files: [], dirs: 0, error: err.trim() || (code === null ? 'the helper was ended' : `the helper exited with ${code}`) },
				`exit code ${code}: no answer of its own`,
			);
		});
	});
}
