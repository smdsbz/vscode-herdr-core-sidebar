import { baseName, type Terminal } from './types';

/**
 * The agent CLIs this sidebar has a mark for, each by the command that starts it, with the other names
 * the same program goes by.
 */
const KNOWN = {
	qoder: ['qodercli'],
	qwen: ['qwen-code'],
	claude: ['claude-code'],
	codex: [],
	opencode: [],
	pi: [],
	gemini: ['gemini-cli'],
	copilot: ['github-copilot'],
	grok: ['grok-build'],
	cursor: ['cursor-agent', 'agent'],
	amp: [],
	goose: [],
};

/** What a terminal's mark is drawn on: the logo of its agent, the generic agent's, or the terminal's glyph. */
export type Base = 'terminal' | 'fallback' | keyof typeof KNOWN;

/** Every agent CLI this sidebar has a mark for: the default of the setting that lists them. */
export const DEFAULT_AGENTS: readonly string[] = Object.keys(KNOWN);

/** A command as a name to compare by: the name of its file, in lower case, without its extension. */
function commandName(command: string | undefined): string {
	const file = command ? baseName(command) : '';
	const dot = file.lastIndexOf('.');
	return (dot > 0 ? file.slice(0, dot) : file).toLowerCase();
}

/** What every name stands on: the logo of the agent a listed command is, the generic agent’s for a command nobody has a logo for. */
function mapOf(agents: readonly string[]): Map<string, Base> {
	const listed = new Set(agents.map(commandName));
	const byName = new Map<string, Base>();
	for (const [command, also] of Object.entries(KNOWN)) {
		if (listed.has(command)) {
			for (const name of [command, ...also]) {
				byName.set(name, command as Base);
			}
		}
	}
	for (const command of listed) {
		if (!byName.has(command)) {
			byName.set(command, 'fallback');
		}
	}
	return byName;
}

/** The base of the mark a command of the setting is drawn on, where it is offered: its agent’s logo, or the generic agent’s. */
export function baseForCommand(command: string, agents: readonly string[]): Base {
	return mapOf(agents).get(commandName(command)) ?? 'fallback';
}

/** What a command of the setting is called where it is offered: its file’s name, without its extension. */
export function agentLabel(command: string): string {
	const file = baseName(command);
	const dot = file.lastIndexOf('.');
	return dot > 0 ? file.slice(0, dot) : file;
}

/**
 * The base of a terminal's mark. A terminal is an agent's when a program running in it is one of
 * `agents`, the commands of the agent CLIs: its mark then stands on that agent's logo, or on the
 * generic one for an agent this sidebar has no logo for. Any other terminal stands on the terminal's
 * glyph. The names are looked at in turn: the app the program reports as, the program in the
 * foreground, the one the terminal was started with. A name that is another spelling of a listed one,
 * as `qodercli` of `qoder`, counts for it.
 */
export function baseOf(t: Terminal | undefined, agents: readonly string[]): Base {
	if (!t) {
		return 'terminal';
	}
	const byName = mapOf(agents);
	for (const name of [t.status?.app, t.foreground?.argv?.[0], t.foreground?.name, t.argv?.[0]]) {
		const base = byName.get(commandName(name));
		if (base) {
			return base;
		}
	}
	return 'terminal';
}
