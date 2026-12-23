import type { Base } from '../hc/agents';
import type { Dot, MachineState } from '../hc/types';

/** The colors of a terminal in the workbench, as its webview measures them. */
export interface ThemeFacts {
	fg: string | null;
	bg: string | null;
	cursor: string | null;
}

export interface ItemView {
	label: string;
	sub: string;
	dot: Dot;
	tooltip: string;
/** What its mark is drawn on: its agent's logo, the generic agent's, or the terminal's glyph. */
base: Base;
	/** Already open as a VS Code terminal. */
	open: boolean;
	/** hc's keep: brought back after a loss. The menu's wording and the tooltip carry it. */
	kept: boolean;

/** Live, so a drag can move it into a tab; a finished one stays where it is. */
live: boolean;
}

export interface PaneView extends ItemView {
	/** Null for a pane that is not a terminal (a mod pane). */
	address: string | null;
	/** Its id in the tab's arrangement, to split from or close it; null when the document gives none. */
	paneId: string | null;
	x: number;
	y: number;
	w: number;
	h: number;
}

/**
 * One level of the tree lines in front of a line under a tab: `stem` is where a level's line passes
 * by, `branch` and `end` where the line comes down from above and turns into this one, `end` as
 * the last on its level, and `none` where a level is not reached.
 */
export type Guide = 'stem' | 'branch' | 'end' | 'none';

export interface RowView extends ItemView {
	address: string;
	/** How the line names it: "folder / name". */
	row: string;
	/** Its pane, to split from, when the line is the tab's only one on screen; null for a terminal with no pane on screen. */
	paneId: string | null;
	/** The tree lines in front of the line, one per level from its tab down to it: a helper sits a level under the terminal that started it. None under a machine. */
	tree: Guide[];

/** In a tab of the terminal’s own — a pane, or stacked behind one — so the menu can take it out. A helper follows the terminal that started it, so it cannot. */
inTab: boolean;
}

/** A tab of a space on a machine: where a change is made. The machine is null for this one. */
export interface Place {
	machine: string | null;
	spaceId: string | null;
	tabId?: string | null;
}

/** A tab of a herdr-app space. Split, it is drawn as its layout; with one pane on screen, it is lines. */
export interface TabView {
	key: string;
	spaceId: string | null;
	tabId: string | null;
/** Given, else its number, as herdr-app calls it. */
title: string;
	/** Its panes at their places, while it is drawn as its layout. */
	panes: PaneView[];
	/** The tab's one terminal on screen when it is lines, then its terminals without a pane on screen: stacked, hidden, or helpers of its agents, each helper a level under the terminal that started it. */
	rows: RowView[];
}

/** No status of its own: its tabs may each be on a task of their own. */
export interface SpaceView {
	key: string;
	spaceId: string | null;
	/** Given, else where its first terminal is, as herdr-app calls it. */
	title: string;
	/** Whether the open project is in this space, so that the row starts expanded: the space was made in the project, or a terminal of one of its tabs is inside it. True while no project is open. */
	related: boolean;
	tabs: TabView[];
	/** Its terminals that are in no tab but were started under this space, newest first. */
	rows: RowView[];
}

export interface MachineView {
	/** Null for this computer. */
	machine: string | null;
	title: string;
	/** Whether and how hc reaches it now. Only a connected machine offers a new space. */
	state: MachineState;
	/** Why hc says it cannot reach it now, shown as the line's tooltip. */
	why: string | null;
	/** Whether the open project is on this machine or in it, so that the row starts expanded: this computer always; another machine with a related space or a related terminal of its own. True while no project is open. */
	related: boolean;
	spaces: SpaceView[];
	/** Its terminals that are in no space. */
	rows: RowView[];
}

export interface ViewState {
	/** `missing` when no hc was found: the sidebar offers to install it. */
	connection: { state: 'connecting' | 'ready' | 'error'; detail: string; missing?: boolean; installing?: boolean };
	/** The open project, by the full path of each of its folders, as the line at the top names it. Empty when no folder is open. */
	scope: string;
/** Whether VS Code reduces motion, so that the disc of a working turn stands still: `on` always, `auto` as the system says, `off` never. */
reduceMotion: 'on' | 'auto' | 'off';
	/** The commands of the agent CLIs, as the setting lists them: what New Agent Terminal offers. */
	agents: string[];
	/** Nothing while hc is not connected: there are no machines to show yet. */
	machines: MachineView[];
}

/** The screen of one boxed terminal, as `terminal.read` returned it last, at the size the terminal itself is. */
export interface OverviewShot {
	address: string;
	/** The visible screen as text: the rows of the screen, soft wraps joined. */
	text: string;
	cols: number;
	rows: number;
}

/** `opened`: the view became visible again. The webview is kept while the view is hidden, so what is to hold for one opening only starts over when it is told. `readClipboard`: the images on the clipboard, which only the webview can read, as it runs where the clipboard is. */
/** `overview`: the screens of the boxes on screen, read again every few seconds. */
export type ToWebviewMessage = { type: 'state'; state: ViewState } | { type: 'theme' } | { type: 'opened' } | { type: 'readClipboard' } | { type: 'overview'; shots: OverviewShot[] };

/** What the sidebar asks for. A change names its place so it lands on the right machine. */
export type FromWebviewMessage =
	| { type: 'open'; address: string }
	/** The boxes on screen now, so only their screens are read. */
	| { type: 'watchOverviews'; addresses: string[] }
	/** Closes the VS Code terminal of a core terminal; the core terminal keeps running. */
	| { type: 'detach'; address: string }
	| { type: 'refresh' }
	| { type: 'theme'; facts: ThemeFacts }
	| { type: 'ready' }
	/** The images on the clipboard, by MIME type with their bytes in base64; none when the clipboard holds none or reading it was refused. */
	| { type: 'clipboardImages'; images: { mime: string; data: string }[] }
	| { type: 'newSpace'; machine: string | null }
	| { type: 'newTab'; place: Place }
	| { type: 'renameSpace'; place: Place }
	| { type: 'deleteSpace'; place: Place }
	| { type: 'renameTab'; place: Place }
	| { type: 'deleteTab'; place: Place }
	| { type: 'split'; place: Place; paneId: string; direction: 'right' | 'down' }
	/** Ends the terminal; its pane leaves the layout when it has one. */
	| { type: 'deleteTerminal'; address: string }
	/** Turns hc's keep for the terminal. Taking keep from one that was lost and waits for recovery ends it. */
	| { type: 'setKeep'; address: string; keep: boolean }
	/** Runs hc's installer, offered when no hc was found. */
	| { type: 'install' }
	/** Adds a machine by the address ssh reaches it at; the sidebar asks for it. */
	| { type: 'addMachine' }
	/** The terminal where hc asks the person to log in to that machine. */
| { type: 'loginMachine'; machine: string }
	| { type: 'newLooseTerminal'; machine: string | null; spaceId: string | null }
	/** Starts the agent CLI in a new tab of the space, as the menu that offered it asked. */
	| { type: 'newAgentTerminal'; machine: string | null; spaceId: string; command: string }
	| { type: 'moveToPane'; address: string; place: Place; paneId: string; direction: 'left' | 'right' | 'up' | 'down' }
	| { type: 'swapWithPane'; address: string; place: Place; paneId: string }
	| { type: 'moveToTab'; address: string; place: Place }
	| { type: 'moveToNewTab'; address: string; machine: string | null; spaceId: string }
	| { type: 'moveOutOfTab'; address: string }
	/** Asks for the tab to move the terminal into: the way without a mouse. */
	| { type: 'pickTabToMoveTo'; address: string }
	/** Moves the tab in front of `beforeTabId`, or to the end of its space when null. */
	| { type: 'moveTab'; machine: string | null; spaceId: string; tabId: string; beforeTabId: string | null }
	/** Moves the space in front of `beforeSpaceId`, or to the end of its machine when null. */
	| { type: 'moveSpace'; machine: string | null; spaceId: string; beforeSpaceId: string | null };
