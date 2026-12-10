import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const shared = {
	bundle: true,
	target: 'es2022',
	sourcemap: !production,
	minify: production,
	logLevel: 'info',
};

async function main() {
	// Start from an empty folder, so a production build does not ship the source maps of an earlier dev build.
	fs.mkdirSync('dist', { recursive: true });
	for (const name of fs.readdirSync('dist')) {
		fs.rmSync(path.join('dist', name), { recursive: true, force: true });
	}

	if (watch) {
		console.log('[watch] build started');
	}

	const onEnd = {
		name: 'report-end',
		setup(build) {
			build.onEnd(() => {
				if (watch) {
					console.log('[watch] build finished');
				}
			});
		},
	};

	const extension = await esbuild.context({
		...shared,
		plugins: [onEnd],
		entryPoints: ['./src/extension.ts'],
		outfile: './dist/extension.js',
		external: ['vscode'],
		platform: 'node',
		format: 'cjs',
	});

	const view = await esbuild.context({
		...shared,
		entryPoints: ['./src/webview/main.ts'],
		outfile: './dist/view.js',
		platform: 'browser',
		format: 'iife',
	});

	if (watch) {
		await Promise.all([extension.watch(), view.watch()]);
		return;
	}
	await Promise.all([extension.rebuild(), view.rebuild()]);
	await Promise.all([extension.dispose(), view.dispose()]);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
