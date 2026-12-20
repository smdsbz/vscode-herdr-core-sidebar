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
	cancel: string;
}

/** What the person is asked before anything is written: the images, the machine, the folder and the terminal. */
export function question(sizes: readonly number[], machine: string, folder: string, terminal: string): PasteQuestion {
	const total = sizes.reduce((sum, size) => sum + size, 0);
	const what = sizes.length === 1 ? 'an image' : `${sizes.length} images`;
	return {
		message: `The clipboard holds ${what} (${formatSize(total)}).\nCopy it to ${machine}, into ${folder}, and paste its path into ${terminal}?\nNothing is written unless you choose Copy.`,
		copy: 'Copy',
		cancel: 'Cancel',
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
