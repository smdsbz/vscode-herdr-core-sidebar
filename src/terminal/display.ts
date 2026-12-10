import * as vscode from 'vscode';
import type { Display } from '../hc/connection';
import { parseHexColor } from '../hc/color';

/** The terminal's colors as the workbench shows them; null where nobody knows. */
export interface ThemeFacts {
	fg: string | null;
	bg: string | null;
	cursor: string | null;
}

/** What the core answers the program's color and cell-size queries with. */
export function terminalDisplay(theme: ThemeFacts): Display {
	const settings = vscode.workspace.getConfiguration('terminal.integrated');
	const fontSize = settings.get<number>('fontSize', 14);
	const lineHeight = settings.get<number>('lineHeight', 1);
	const letterSpacing = settings.get<number>('letterSpacing', 0);
	return {
		fg: parseHexColor(settings.get<string>('foreground')) ?? theme.fg,
		bg: parseHexColor(settings.get<string>('background')) ?? theme.bg,
		cursor: parseHexColor(settings.get<string>('cursorForeground')) ?? theme.cursor,
		cell: [Math.max(1, Math.round(fontSize * 0.6 + letterSpacing)), Math.max(1, Math.round(fontSize * lineHeight))],
	};
}
