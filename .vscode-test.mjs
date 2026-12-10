import { fileURLToPath } from 'node:url';
import { defineConfig } from '@vscode/test-cli';

// The integration tests, in a VS Code of their own. VS Code is downloaded into .vscode-test/ unless it is
// there already.
export default defineConfig({
	files: 'out/test/integration/*.suite.js',
	// HC_SESSION keeps the tests off the core the person uses; it is what src/test/integration/harness.ts expects.
	env: { HC_SESSION: 'herdr-core-sidebar-tests' },
	launchArgs: ['--disable-extensions', '--user-data-dir', fileURLToPath(new URL('./.vscode-test/user-data', import.meta.url)), '--disable-workspace-trust'],
	mocha: { ui: 'tdd', timeout: 60000 },
});
