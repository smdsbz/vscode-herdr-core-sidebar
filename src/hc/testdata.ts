import type { Terminal } from './types';

/** The `herdr-app` document of a machine with one tab: t4 on the left, t5 above t6 on the right. */
export const SPLIT_DOC = {
	spaces: [
		{
			id: 'spe4fe5049dcd26f872b32bd45b340e496',
			name: '',
			folder: '',
			tabs: [
				{
					id: 'tbd50afc61b7ffb3bf1491e9016a102aaa',
					name: '',
					root: {
						type: 'row',
						id: 'tbd50afc61b7ffb3bf1491e9016a102aaa',
						children: [
							{ type: 'block', id: 'pf642ad55d7b6cc6a77fcbc1af92df1bd', size: { weight: 0.5675398111343384 }, content: { terminal: 't4' } },
							{
								type: 'column',
								id: 's0f6fe549c4aec447a1aef2a71af0b262',
								size: { weight: 0.4324601888656616 },
								children: [
									{ type: 'block', id: 'pdeaec582fb0a234bf17bb5ca21adb4f5', size: { weight: 1.148139238357544 }, content: { terminal: 't5' } },
									{ type: 'block', id: 'pa8fbe0dc68f74910640bc759a30264e4', size: { weight: 0.8518607020378113 }, content: { terminal: 't6' } },
								],
							},
						],
					},
				},
			],
		},
	],
};

const LABELS = { 'herdr.seen': '0', 'herdr.space': 'spe4fe5049dcd26f872b32bd45b340e496', 'herdr.tab': 'tbd50afc61b7ffb3bf1491e9016a102aaa', where: 'warmup-round / 1' };

/** Terminal records as the core lists them (abridged to the fields this extension reads). */
export function terminal(address: string, overrides: Partial<Terminal> = {}): Terminal {
	return {
		address,
		labels: {},
		argv: ['/bin/bash'],
		cwd: '/root',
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

export const REMOTE_TERMINALS: Terminal[] = [
	terminal('smdsbz-gateway-sh/t4', { labels: { ...LABELS, 'herdr.seen': '0' }, foreground: { pid: 1, name: 'bash', argv: ['/bin/bash'], cwd: '/root' } }),
	terminal('smdsbz-gateway-sh/t5', { labels: { ...LABELS, 'herdr.seen': '4' }, cwd: '/root/warmup-round/leetcode', status: { state: 'idle', app: 'bash' }, foreground: { pid: 2, name: 'bash', argv: ['/bin/bash'], cwd: '/root/warmup-round/leetcode' } }),
	terminal('smdsbz-gateway-sh/t6', { labels: LABELS, cwd: '/root/warmup-round/leetcode', foreground: { pid: 3, name: 'bash', argv: ['/bin/bash'], cwd: '/root/warmup-round/leetcode' } }),
];
