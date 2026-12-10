import type { Dot } from '../hc/types';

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
	/** Already open as a VS Code terminal. */
	open: boolean;
}

export interface PaneView extends ItemView {
	/** Null for a pane that is not a terminal (a mod pane). */
	address: string | null;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface RowView extends ItemView {
	address: string;
	/** How the line names it: "folder / name", read like a tab heading's "space / tab". */
	row: string;
	/** The machine it is on, when no heading above the line already names it (null for this machine). */
	machine: string | null;
}

/** A tab of a herdr-app space, drawn as its split layout. */
export interface TabGroupView {
	kind: 'tab';
	key: string;
	title: string;
	machine: string | null;
	settled: boolean;
	dot: Dot;
	panes: PaneView[];
	/** Its terminals without a pane on screen: stacked, hidden, or helpers of its agents. */
	rows: RowView[];
}

export interface ListGroupView {
	kind: 'list';
	key: string;
	/** The tab's "space / tab"; empty for loose terminals, which have no heading. */
	title: string;
	machine: string | null;
	dot: Dot;
	rows: RowView[];
}

export type GroupView = TabGroupView | ListGroupView;

export interface ViewState {
	connection: { state: 'connecting' | 'ready' | 'error'; detail: string };
	/** What is listed: empty when every terminal is, else the project folders. */
	scope: string;
	groups: GroupView[];
}

export type ToWebviewMessage = { type: 'state'; state: ViewState } | { type: 'theme' };

export type FromWebviewMessage = { type: 'open'; address: string } | { type: 'refresh' } | { type: 'theme'; facts: ThemeFacts } | { type: 'ready' };
