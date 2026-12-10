import type { Terminal } from './types';

/** The `herdr-app` document of a machine with one tab: t4 on the left, t5 above t6 on the right. */
export const SPLIT_DOC = {
	spaces: [
		{
			id: 'sp10337b534a8a83afcad19357780f70db',
			name: '',
			folder: '',
			tabs: [
				{
					id: 'tb55cd9ff003609ab2bc17f89cfa40447a',
					name: '',
					root: {
						type: 'row',
						id: 'tb55cd9ff003609ab2bc17f89cfa40447a',
						children: [
							{ type: 'block', id: 'p9cd7f00976a79190b2f2e2836c5ceddd', size: { weight: 0.5675398111343384 }, content: { terminal: 't4' } },
							{
								type: 'column',
								id: 'sd5256ae969c7c0ff9f7d4ce39ba7efe5',
								size: { weight: 0.4324601888656616 },
								children: [
									{ type: 'block', id: 'pecd84feadd7ecc7045fa9d6a98c29d80', size: { weight: 1.148139238357544 }, content: { terminal: 't5' } },
									{ type: 'block', id: 'p4dc923ee002cd39731a6526a05a77015', size: { weight: 0.8518607020378113 }, content: { terminal: 't6' } },
								],
							},
						],
					},
				},
			],
		},
	],
};

/** Terminal records as the core lists them (abridged to the fields this extension reads). */
export function terminal(address: string, overrides: Partial<Terminal> = {}): Terminal {
	return {
		address,
		labels: {},
		argv: ['/bin/bash'],
		cwd: '/home/me',
		state: 'live',
		created_ms: 1796782081474,
		screen: 'exact',
		cols: 200,
		rows: 120,
		name: null,
		title: '',
		turn: 0,
		parent: null,
		...overrides,
	};
}

const LABELS = { 'herdr.seen': '0', 'herdr.space': SPLIT_DOC.spaces[0].id, 'herdr.tab': SPLIT_DOC.spaces[0].tabs[0].id, where: 'api-server / 1' };
const FOLDER = '/srv/api-server';
const bash = { pid: 1, name: 'bash', argv: ['/bin/bash'], cwd: FOLDER };

/** Three terminals of one tab on a machine called build-box. */
export const REMOTE_TERMINALS: Terminal[] = [
	terminal('build-box/t4', { labels: LABELS, name: 'shell', cwd: FOLDER, foreground: bash }),
	terminal('build-box/t5', { labels: { ...LABELS, 'herdr.seen': '4' }, name: 'watch', cwd: FOLDER, argv: ['npm'], status: { state: 'working', app: 'npm' }, foreground: { pid: 2, name: 'npm', argv: ['npm'], cwd: FOLDER } }),
	terminal('build-box/t6', { labels: LABELS, name: 'psql', cwd: FOLDER, argv: ['psql'], foreground: { pid: 3, name: 'psql', argv: ['psql'], cwd: FOLDER } }),
];
