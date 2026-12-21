import { execFileSync } from 'node:child_process';
import { AUMID } from './helper';

// Run by VS Code once this extension is uninstalled: Windows keeps the notifier's registration in the user's registry.
if (process.platform === 'win32') {
	try {
		execFileSync('reg.exe', ['delete', `HKCU\\Software\\Classes\\AppUserModelId\\${AUMID}`, '/f'], { stdio: 'ignore', windowsHide: true });
	} catch {
		// Not registered: nothing to remove.
	}
}
