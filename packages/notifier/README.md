# herdr-core sidebar notifier

Installs with **herdr-core sidebar** and does nothing by itself: it is the half of that extension that runs on the computer you are at, whatever machine the terminals are on, and shows its notifications as notifications of the operating system.

- **Windows**: a notification in the corner of the screen. Clicking it brings VS Code to the front and opens the terminal the notification is about. The notification is registered under this extension's own name, `herdr-core sidebar`, in your registry; uninstalling this extension removes that entry.
- **macOS**: a notification through the system's `osascript`. Clicking it does nothing: open the terminal from VS Code.
- **Linux**: a notification through `notify-send` (libnotify). Clicking it does nothing.

Everything else is in [herdr-core sidebar](https://github.com/smdsbz/vscode-herdr-core-sidebar).
