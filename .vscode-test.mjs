import { fileURLToPath } from 'node:url';
import { defineConfig } from '@vscode/test-cli';

// The integration tests, in a VS Code of their own. VS Code is downloaded into .vscode-test/ unless it is
// there already.
export default defineConfig({
	files: 'out/test/integration/*.suite.js',
	// The test host loads the sidebar and a stand-in with the notifier's id: the sidebar's manifest depends on the
	// notifier, and VS Code activates an extension only when what it depends on is loaded. The stand-in registers
	// nothing; the stub of the harness takes the command, so no helper is started by a test. The notifier itself is
	// not loaded: its command has the stub's name, and one command is not registered twice in one extension host.
	extensionDevelopmentPath: [root(), fileURLToPath(new URL('./src/test/integration/notifier-stand-in', import.meta.url))],
	// The notifier is loaded above; it is not on the Marketplace to be installed from.
	skipExtensionDependencies: true,
	// HC_SESSION keeps the tests off the core the person uses; it is what src/test/integration/harness.ts expects.
	env: { HC_SESSION: 'herdr-core-sidebar-tests' },
	launchArgs: ['--disable-extensions', '--user-data-dir', fileURLToPath(new URL('./.vscode-test/user-data', import.meta.url)), '--disable-workspace-trust'],
	mocha: { ui: 'tdd', timeout: 60000 },
});

function root() {
	return fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');
}
