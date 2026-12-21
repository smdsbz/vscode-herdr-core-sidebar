/** What herdr-core sidebar asks for: the address of the terminal it is about, and the title and body of the notification. */
export interface Ask {
	id: string;
	title: string;
	body: string;
}

/** What is answered: whether a notification is on the person's screen, whether a click on it finds its way back to VS Code, and why not when none is. */
export interface Answer {
	shown: boolean;
	click: boolean;
	error?: string;
}

export const EXTENSION_ID = 'smdsbz.herdr-core-sidebar-notifier';
/** The command herdr-core sidebar runs, in whatever extension host it runs itself; VS Code routes it to this extension's. As the manifest's activation event and the sidebar name it, without the publisher. */
export const SHOW_COMMAND = '_herdr-core-sidebar-notifier.show';
/** The command this extension runs when the person clicks the notification; herdr-core sidebar registers it. */
export const FOLLOW_COMMAND = '_herdr-core-sidebar.openFromNotification';
/** What Windows calls this extension when it shows a notification: registered under this name in the user's registry. */
export const AUMID = EXTENSION_ID;
export const DISPLAY_NAME = 'herdr-core sidebar';

/** The program that shows a notification on a platform, and whether a click on it comes back. */
export interface Helper {
	file: string;
	args: readonly string[];
	/** Whether the program answers in a JSON line of its own; else its exit code is the answer. */
	answers: boolean;
	click: boolean;
}

export interface HelperOptions {
	/** The PowerShell script, for Windows. */
	script: string;
	/** The icon shown with the notification, for Windows. */
	icon: string;
	/** The scheme VS Code registers in the operating system: `vscode.env.uriScheme`. */
	scheme: string;
	env: NodeJS.ProcessEnv;
}

/** The request the PowerShell script takes: the JSON object as one base64 argument, which no quoting can mangle. */
export function windowsRequest(ask: Ask, options: Pick<HelperOptions, 'icon' | 'scheme'>): string {
	return Buffer.from(JSON.stringify({ aumid: AUMID, displayName: DISPLAY_NAME, iconUri: options.icon, title: ask.title, body: ask.body, launch: launchUri(options.scheme, ask.id) }), 'utf8').toString('base64');
}

/** The helper of that platform for that notification, or undefined where there is none or nobody would see it. */
export function helperFor(platform: NodeJS.Platform, ask: Ask, options: HelperOptions): Helper | undefined {
	switch (platform) {
		case 'win32':
			return {
				file: 'powershell.exe',
				args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', options.script, '-Ask', windowsRequest(ask, options)],
				answers: true,
				click: true,
			};
		case 'darwin':
			return {
				file: '/usr/bin/osascript',
				args: ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', ask.title, ask.body],
				answers: false,
				click: false,
			};
		case 'linux':
			if (options.env.DISPLAY === undefined && options.env.WAYLAND_DISPLAY === undefined) {
				return undefined;
			}
			return {
				file: 'notify-send',
				args: ['--app-name', DISPLAY_NAME, '--', ask.title, ...(ask.body ? [ask.body] : [])],
				answers: false,
				click: false,
			};
		default:
			return undefined;
	}
}

/** The address a notification was about, as its click hands it back. */
export function idFromQuery(query: string): string | undefined {
	return new URLSearchParams(query).get('id') ?? undefined;
}

/** An argument this long is the Windows request, which holds the body in base64. */
const REQUEST_LENGTH = 120;

/** The helper's command line as the log shows it: the body's length where its text would be, and the request's. */
export function described(helper: Helper, ask: Ask): string {
	return [helper.file, ...helper.args.map((arg) => (arg === ask.body ? `<body of ${arg.length} characters>` : arg.length > REQUEST_LENGTH ? `<argument of ${arg.length} characters>` : arg))].join(' ');
}

function launchUri(scheme: string, id: string): string {
	return `${scheme}://${EXTENSION_ID}/open?id=${encodeURIComponent(id)}`;
}
