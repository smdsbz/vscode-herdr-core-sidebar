import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { machineOf } from '../hc/types';

/** The file extension of a pasted image by the MIME type the clipboard gives it. */
export const EXTENSION_OF: Readonly<Record<string, string>> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp',
	'image/bmp': 'bmp',
};

/** The extension a pasted image is kept with; an image type not known is kept as PNG, what a screenshot always is. */
export function extensionOf(mime: string): string {
	return EXTENSION_OF[mime] ?? 'png';
}

/** One folder for the whole machine, under its temporary directory, when the setting names none. */
const PASTE_FOLDER = 'herdr-core-sidebar';

/** Where pasted images are kept: the setting's folder, else the one folder of this machine. */
export function pasteFolder(setting: string | undefined): string {
	const chosen = setting?.trim();
	return chosen ? resolve(chosen) : join(tmpdir(), PASTE_FOLDER);
}

/** The name of a pasted image: when it was pasted, and enough chance that two in one second never share a name. */
export function pasteFileName(mime: string, now: Date, random: string): string {
	const pad = (n: number): string => String(n).padStart(2, '0');
	const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	return `paste-${stamp}-${random}.${extensionOf(mime)}`;
}

/** Writes one pasted image into the folder, making the folder when it is not there yet; the path it was written to. */
export async function writePastedImage(folder: string, mime: string, bytes: Uint8Array): Promise<string> {
	await mkdir(folder, { recursive: true });
	const file = join(folder, pasteFileName(mime, new Date(), randomBytes(3).toString('hex')));
	await writeFile(file, bytes);
	return file;
}

/** What the terminal's program asked for: whether a paste is to be wrapped in brackets (mode 2004). */
export class PasteMode {
	private tail = '';
	private on = false;

	/** One piece of what the terminal showed: CSI ? 2004 h asks for bracketed paste, CSI ? 2004 l ends it. */
	feed(text: string): void {
		const whole = this.tail + text;
		const last = [...whole.matchAll(/\x1b\[\?2004([hl])/g)].pop();
		if (last) {
			this.on = last[1] === 'h';
		}
		// A sequence cut in two by the stream's chunks is whole next time; a full one in the tail says what it said.
		this.tail = whole.slice(-7);
	}

	get bracketed(): boolean {
		return this.on;
	}
}

/** The text as a paste goes to the program: in brackets while it asked for them, else as typed. */
export function asPaste(mode: PasteMode, text: string): string {
	return mode.bracketed ? `\x1b[200~${text}\x1b[201~` : text;
}

/** Whether a paste into that terminal is relayed by the extension: the clipboard is on the person's machine, the program on another. */
export function needsRelay(address: string, remoteName: string | undefined | null): boolean {
	return (remoteName !== undefined && remoteName !== null) || machineOf(address) !== null;
}

/** The size of what is to be written, as a person reads it. */
export function formatSize(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${Math.round(bytes / 1024)} KB`;
	}
	const mega = bytes / (1024 * 1024);
	return `${mega >= 10 ? Math.round(mega) : mega.toFixed(1)} MB`;
}

export interface PasteQuestion {
	message: string;
	copy: string;
}

/** What the person is asked before anything is written: the images, the machine, the folder and the terminal. */
export function question(sizes: readonly number[], machine: string, folder: string, terminal: string): PasteQuestion {
	const total = sizes.reduce((sum, size) => sum + size, 0);
	const what = sizes.length === 1 ? 'an image' : `${sizes.length} images`;
	return {
		message: `The clipboard holds ${what} (${formatSize(total)}).\nCopy it to ${machine}, into ${folder}, and paste its path into ${terminal}?\nNothing is written unless you choose Copy.`,
		copy: 'Copy',
	};
}

/** One file the shell clipboard names, with its size. */
export interface FileOnDisk {
	path: string;
	bytes: number;
}

/** The pasted paths as the program receives them: space-separated; a path with whitespace is quoted whole. */
export function pastePaths(paths: readonly string[]): string {
	return paths.map((path) => (/\s/.test(path) ? `"${path}"` : path)).join(' ');
}

/** Whether a line is one local path, quoted or bare: a drive path or a UNC. A heuristic; the helper's own answer settles it. */
function isPathLine(line: string): boolean {
	return /^"([A-Za-z]:\\.+|\\\\.+)"$/.test(line) || /^([A-Za-z]:\\.+|\\\\.+)$/.test(line);
}

/** Whether the text is lines of local paths and nothing else — text worth asking the helper about. */
export function pathLikeText(text: string): boolean {
	const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
	return lines.length > 0 && lines.every(isPathLine);
}

/** Whether the clipboard's text names exactly the files of its drop list: the lines unquoted, the same paths in some order. */
export function pathsMatchText(text: string, files: readonly FileOnDisk[]): boolean {
	const lines = text.split(/\r?\n/).map((line) => line.trim().replace(/^"|"$/g, '')).filter((line) => line !== '');
	if (lines.length === 0 || lines.length !== files.length) {
		return false;
	}
	const wanted = new Set(files.map((file) => file.path.toLowerCase()));
	return lines.every((line) => wanted.has(line.toLowerCase()));
}

export interface FileQuestion {
	message: string;
	copy: string;
}

/** What the person is asked before files are delivered: how many, which, the folders left behind, the machine, the folder and the terminal. */
export function fileQuestion(names: readonly string[], totalBytes: number, dirs: number, machine: string, folder: string, terminal: string): FileQuestion {
	const count = names.length;
	const what = count === 1 ? '1 file' : `${count} files`;
	const listed = count <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')}, and ${count - 2} more`;
	const folders = dirs > 0 ? `\n${dirs} folder${dirs === 1 ? ' is' : 's are'} not copied.` : '';
	return {
		message: `The clipboard holds ${what} (${listed}; ${formatSize(totalBytes)} in all).\nCopy ${count === 1 ? 'it' : 'them'} to ${machine}, into ${folder}, and paste ${count === 1 ? 'its' : 'their'} path${count === 1 ? '' : 's'} into ${terminal}?${folders}\nNothing is written unless you choose Copy.`,
		copy: 'Copy',
	};
}

/** What the helper of the notifier answers about the shell clipboard; null when it was not asked. */
export interface ClipboardFilesAnswer {
	files: readonly FileOnDisk[];
	dirs: number;
	error?: string;
}

/** What a relayed paste becomes: VS Code's own paste (with a warning to say when the helper failed), or the files flow. The image flow is decided before this one, on the view's answer. */
export type PasteDecision =
	| { kind: 'own'; warning?: string }
	| { kind: 'files'; files: readonly FileOnDisk[]; dirs: number };

/** The relayed paste's decision from the clipboard's text and the helper's answer: path-like text is checked against the drop list, plain text is never delivered, no files is never an error in itself. */
export function pasteDecision(text: string, answer: ClipboardFilesAnswer | null): PasteDecision {
	if (text && !pathLikeText(text)) {
		return { kind: 'own' };
	}
	const files = answer?.files ?? [];
	if (files.length > 0 && (!text || pathsMatchText(text, files))) {
		return { kind: 'files', files, dirs: answer?.dirs ?? 0 };
	}
	if (answer?.error) {
		return { kind: 'own', warning: `the clipboard helper could not read the files: ${answer.error}` };
	}
	return { kind: 'own' };
}

/** What a helper's answer is worth, whatever came back: the files that are files, the folders counted, the reason when the shape is not an answer. */
export function normalizeFiles(value: unknown): ClipboardFilesAnswer {
	const record = (typeof value === 'object' && value !== null ? value : {}) as { files?: unknown; dirs?: unknown; error?: unknown };
	const files: FileOnDisk[] = [];
	if (Array.isArray(record.files)) {
		for (const entry of record.files) {
			const file = (typeof entry === 'object' && entry !== null ? entry : {}) as { path?: unknown; bytes?: unknown };
			if (typeof file.path === 'string' && typeof file.bytes === 'number') {
				files.push({ path: file.path, bytes: file.bytes });
			}
		}
	}
	return {
		files,
		dirs: typeof record.dirs === 'number' ? record.dirs : 0,
		error: typeof record.error === 'string' && record.error ? record.error : undefined,
	};
}

/** Sends the file beside the terminal, on its machine, as `hc put` does; the path it landed at there. */
export function putBeside(executable: string, address: string, file: string): Promise<string> {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(executable, ['put', address, file, '--json'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		let out = '';
		let err = '';
		child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
		child.stderr?.on('data', (chunk: Buffer) => (err = (err + chunk.toString('utf8')).slice(-8 * 1024)));
		child.on('error', (cause) => reject(new Error(`could not run ${executable}: ${cause.message}`)));
		child.on('exit', (code) => {
			if (code !== 0) {
				reject(new Error(err.trim() || `hc put exited with code ${code ?? 'null'}`));
				return;
			}
			const landed = JSON.parse(out) as { path?: unknown };
			if (typeof landed.path !== 'string') {
				reject(new Error(`hc put said nothing about where the file landed: ${out.slice(0, 200)}`));
				return;
			}
			resolvePromise(landed.path);
		});
	});
}
