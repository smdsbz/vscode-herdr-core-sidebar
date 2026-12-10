# herdr-core sidebar

Pick a [herdr-core](https://herdr.dev/core) terminal from the Secondary Side Bar and drop straight into it. herdr-app tabs are drawn as small layout thumbnails, so you can see at a glance which terminal is where and click the one you want.

<img src="images/overview.png" alt="VS Code with the herdr-core sidebar view in the Secondary Side Bar and a terminal open in the panel" width="960">

## Features

- **A terminal list that stays out of your way.** The list lives in the Secondary Side Bar; a terminal opens as a regular tab in VS Code's own terminal panel, with everything that comes with it.
- **Tabs as thumbnails.** Every herdr-app tab becomes one thumbnail. The boxes sit where the terminals sit in the real tab: a tab split left, top-right and bottom-right is drawn the same way, and clicking a box enters that terminal.
- **The right terminals for the window.** With a project open you see its terminals; in a remote window you see the remote machine's; with nothing open you see them all.
- **Always current.** The list follows hc's event stream, so terminals appear, change status and disappear as it happens. If the core restarts, the list and your open terminals reconnect on their own.
- **Agent status at a glance.** The colored dot next to each tab and terminal is the status the program reported to hc (working, done, blocked or error).

## Requirements

- VS Code 1.146 or later.
- [herdr-core](https://github.com/herdrdev/herdr-core) (`hc`) installed where the extension runs. See the [hc manual](https://herdr.dev/core) for how to install it.
- Optional: [herdr-app](https://herdr.dev). Tabs and thumbnails come from the layout herdr-app stores in hc. Without it, terminals are still listed, as plain lines.

## Quick start

1. Install the extension from the [Extension Marketplace](https://marketplace.visualstudio.com/items?itemName=smdsbz.herdr-core-sidebar), or from a VSIX.
2. Open the **herdr-core sidebar** view in the Secondary Side Bar, or run **herdr-core sidebar: Focus on Terminals View** from the Command Palette.
3. Click a box in a thumbnail, or a line in the list.

The numbered markers in the picture above:

1. The **herdr-core sidebar** view, in the Secondary Side Bar.
2. A **thumbnail**: one box per terminal, in the tab's own arrangement.
3. The terminal opens in VS Code's **terminal panel**. The sidebar stays put, so you can keep picking.

## What you are looking at

The first two lines say what is listed and who you are talking to: the project folder (or `All terminals`) and the hc version and core name.

Everything below follows one way of reading a line: **what / which** on the left, **which machine** on the right.

- **Tab heading.** `space / tab` is taken from herdr-app, for example `my-service / 1`. Its dot shows the most urgent status among the tab's agents. When the tab lives on another machine, the machine's name is shown on the right.
- **Thumbnail.** Each box is one terminal in that tab, with its status dot, its name (or the folder it is in) and a second line with the folder or the program. A box with a highlighted border is already open in VS Code.
- **Rows under a thumbnail.** Terminals that belong to the tab but have no place on screen, such as helpers started by one of its agents, or panes that are stacked or hidden.
- **Loose terminals.** Terminals that are not in any herdr-app tab, for example anything started with `hc run`. They read `folder / name`, and a terminal on another machine carries that machine's name on the right.

<img src="images/all-terminals.png" alt="The herdr-core sidebar view with no folder open: a tab on another machine, a helper row and loose terminals" width="330">

Here no folder is open, so everything is listed. The tab and one loose terminal are on a machine called `build-box`, which is shown on the right; the other terminals are on this machine.

### Status dots

| Dot | Meaning |
| --- | --- |
| Hollow | Running, and the program reports no status (a plain shell) |
| Yellow | `working` |
| Red | `blocked` or `error`: someone is needed |
| Green | `done` |
| Foreground color | `idle` |

The status is whatever the program reported to hc. It is never guessed from the screen.

## Which terminals are listed

| Window | Listed |
| --- | --- |
| A folder is open | Terminals whose current folder, or the folder they were started in, is inside the workspace. Terminals on other machines are left out. |
| Remote window (Remote - SSH, WSL, Dev Containers) | The same rule, applied to the terminals of the remote machine. |
| No folder open | Every terminal hc knows about, including those on machines added with `hc machine add`. |

A herdr-app tab is listed when one of its terminals is in the workspace, or when the tab's space was created in the workspace folder.

## Working with the terminal

- **One VS Code terminal per hc terminal.** Clicking the same box again focuses the tab that is already open.
- **The program keeps running.** Closing the tab only detaches you. What runs in the terminal stays alive in hc.
- **The last viewer to act sets the size.** This is hc's rule for every viewer: when you type in or resize the VS Code terminal, the terminal takes that size everywhere.
- **Lost terminals.** If hc brings a terminal back after a loss (`hc keep`), the tab reconnects once its replacement shell is ready.

## Remote development

In a remote window the extension runs on the remote machine, so it lists that machine's terminals. `hc` has to be installed there too. If it is not on the remote `PATH` (for example it lives in `~/.local/bin`), set **herdr-core-sidebar.executable** in the remote settings to its full path.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `herdr-core-sidebar.executable` | empty | Path to `hc`. When empty, `hc` or `herdr-core` is looked up on `PATH`, then in hc's default install folder. |
| `herdr-core-sidebar.historyLines` | `1000` | Lines of scrollback to show when you enter a terminal. |

## Command

- **herdr-core sidebar: Refresh** (also the refresh button in the view's title bar): drops the connection and reads everything again.

## Developing

```sh
npm install
npm run compile     # or: npm run watch
npm test
```

Press `F5` to launch an Extension Development Host. The extension talks to hc through `hc connect`, so it shows your own terminals as soon as the view opens.

To build a VSIX, run `npx @vscode/vsce package`.

## License

[MIT](LICENSE). This is an independent client of herdr-core, not part of the herdr-core project.
