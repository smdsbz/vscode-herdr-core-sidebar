# herdr-core sidebar

Pick a [herdr-core](https://herdr.dev/core) terminal from the Secondary Side Bar and drop straight into it. The list follows the layout [herdr-app](https://herdr.dev) keeps in hc: machines, their spaces, and their tabs, split ones drawn as small thumbnails, so you can see at a glance which terminal is where, click the one you want, and change the layout without leaving VS Code.

<img src="images/overview.png" alt="VS Code with the herdr-core sidebar view in the Secondary Side Bar and a terminal open in the panel" width="960">

The numbered markers in the picture:

1. The **herdr-core sidebar** view, in the Secondary Side Bar.
2. A **thumbnail**: one box per terminal, in the tab's own arrangement. A terminal of the tab without a box of its own, here the helper `my-service / fix-login`, is a line under the thumbnail, joined to it by a tree line. A terminal that is in no tab, here `my-service / scratch`, is a line under its machine.
3. The terminal opens in VS Code's **terminal panel**. The sidebar stays put, so you can keep picking.

## Features

- **A terminal list that stays out of your way.** The list lives in the Secondary Side Bar; a terminal opens as a regular tab in VS Code's own terminal panel, with everything that comes with it.
- **Tabs as thumbnails.** A tab split into several terminals becomes one thumbnail. The boxes sit where the terminals sit in the real tab: a tab split left, top-right and bottom-right is drawn the same way, and clicking a box enters that terminal. A tab with a single terminal on screen is not drawn: its terminals are lines under the tab's row.
- **Change the layout from the sidebar.** Start a space on any machine, add a tab, split a terminal to the right or down, rename, and close. It is the layout herdr-app keeps in hc, so both stay in step.
- **Arrange by drag, or start a terminal in no tab.** Every terminal's row and pane drags: dropped on a pane it splits it, on a pane of its own tab it swaps the two, on a tab's or space's row it moves there; tab and space rows drag to reorder. **New Loose Terminal** in a machine row's or space row's context menu starts a terminal in no tab, and the list sorts those by age, newest first.
- **Start an agent with one right-click.** **New Agent Terminal…** in the context menu of a space row or a machine row opens the agents of the `herdr-core-sidebar.agentExecutables` setting, each by its logo; choosing one starts it in a new tab of that space, with no shell to open first.
- **Every terminal, the project's in front.** The list holds every terminal hc knows about, on this computer and on the machines added over ssh. With a project open, the spaces related to it are expanded and the rest is folded, so its terminals are the ones in front; with nothing open, everything is expanded.
- **Always current.** The list follows hc's event stream, so terminals appear, change status and disappear as it happens. If the core restarts, the list and your open terminals reconnect on their own: a core that cannot be reached is tried again every five seconds, five times. After that, Refresh connects again.
- **Agent status at a glance.** Every terminal starts with a mark: the logo of its agent, or a terminal glyph, with what it reported to hc drawn over it (working, blocked or error), and whether you have looked at it since it last stopped working. A tab shows no mark; its lines speak for it.
- **Told when an agent needs you.** A terminal that is open in VS Code reports that it is blocked, has failed or is done: a notification says so, with a button that takes you to it.
- **Other machines, from the sidebar.** Add a machine you reach with ssh, and have hc installed there when it has none.
- **Paste an image where the clipboard is not.** In a terminal whose program runs on another machine, **Ctrl+V** pastes text as always, and an image after one question: it is written beside the program and its path is pasted, which an agent CLI takes as an attached image. A terminal of this computer is left to VS Code alone.

## Requirements

- VS Code 1.146 or later.
- [herdr-core](https://github.com/herdrdev/herdr-core) (`hc`) where the extension runs. When it is not there, the view offers to install it: see [Installing hc](#installing-hc).
- Optional: [herdr-app](https://herdr.dev). Spaces, tabs and thumbnails come from the layout herdr-app stores in hc. This sidebar reads and changes that layout the way herdr-app does, so no running herdr-app is needed. Without one, terminals are still listed, as plain lines.

## Installing hc

When the extension cannot find `hc` where it runs, the view says so and offers **Install hc**. One click downloads hc's own installer ([install.sh](https://releases.herdr.dev/core/install.sh), or [install.ps1](https://releases.herdr.dev/core/install.ps1) on Windows) and runs it; the list then connects by itself.

- **It is hc's install command, run for you.** hc goes where that installer puts it: `~/.local/bin` on Linux and macOS, `%LOCALAPPDATA%\Programs\herdr-core` on Windows, which is added to your PATH.
- **In a remote window it is installed on the remote machine**, where the extension runs.
- **No terminal is needed.** If the installer fails, a notification says why, and the button stays for another try.

## What you are looking at

The first two lines say what is in front of you and who you are talking to: the full path of the project's folders (or `All terminals`) and the hc version and core name.

Below that the list has three levels, as herdr-app arranges them. Each row that is not a terminal starts with an icon that says which level it is, and every terminal starts with its mark. What a row can do sits at its right. A guide line, in the colors of VS Code's own tree, joins each level to the one above it, from a space down.

- **Machine row.** Marked with a monitor: `This computer`, or a machine added over ssh (see [Other machines](#other-machines)). The row folds: click it to hide or show what the machine holds; folded, its monitor's screen is filled. Its new-folder button starts a new space there, and its context menu offers **New Loose Terminal**, a terminal in no tab. A machine that hc cannot reach at the moment offers none; instead its row says why, `needs login` or `unreachable`, with a button to log in to it.
- **Space row.** Marked with an open folder; folded, a solid closed one. A place to work on that machine, usually one project. The row folds: click it to hide or show its tabs. Its name is the one someone gave it, else the folder its first terminal is in. Its new-window button adds a tab to it, the pencil renames it, and the trash deletes it. Its context menu offers **New Loose Terminal** too, started in the space's folder, and the terminal hangs under that space.
- **Tab row.** Marked with a layout. A piece of work in the space, with a name or a number. A tab does not fold. A tab shows no mark: what its terminals are doing is told by their own lines. The pencil renames it, and the trash closes it.
- **Thumbnail.** Only a tab with more than one terminal on screen has one. Each box is one terminal in that tab, with its mark, its name (when nobody named it: its agent and what it reports, or its program) and a second line with the folder it is in. Behind its name, each box shows that terminal's screen as it is: read as text every few seconds, at the terminal's own size and scaled till it fills the box, so the terminal's size never changes for it. A box with a highlighted border is already open in VS Code. Right-click a box to split it, to move it to another tab or out of its own, to detach it, or to close that terminal. A name too wide for its box is cut short with `…`, and so is one too wide for a line; hover to see the details.
- **Rows under a tab.** A tab with a single terminal on screen has no thumbnail: that terminal is a line under the tab's row, `tools / db-migrate` below, and the terminals that belong to the tab but have no place on screen are lines under it, such as helpers started by one of its agents, or panes that are stacked or hidden. Right-click a line to move it to another tab or out of its own, to detach it, or to close that terminal; a helper's line also offers **Keep Terminal**, to have hc bring it back after a loss (see [Loose terminals](#loose-terminals)); the first line of such a tab can be split too.
- **Helpers as a tree.** The helpers an agent starts hang from the terminal that started it, each one level further in and joined to it by tree lines, helpers of helpers included. Under a thumbnail they hang from the thumbnail itself, in the order of the boxes. Every helper is always listed, and reads `folder / name` like any terminal.
- **Loose terminals.** Lines under a machine: terminals that are in no space, for example anything started with `hc run`. They read `folder / name`. **New Loose Terminal** in a machine row's or a space row's context menu starts one, where a new space would start from a machine row it starts where a new space would start; from a space row it starts in that space's folder, and the terminal hangs under that space instead of under the machine, and goes when the space goes. Nobody orders them by hand: the list sorts them by when they were made, newest first. Right-click one for **Keep Terminal**: a kept terminal is brought back by hc after a loss — a new shell, or the program's own resume — and stays where it is; **Unkeep Terminal** takes it back, and one that was lost and waits to be brought back ends when it is unkept. Into a tab is kept already, and moving out or detaching lets it go.
- **Folding.** A folded row says so in its icon: a solid closed folder for a space, a monitor with its screen filled for a machine. While the pointer is over a machine row or a space row, that icon gives way to an arrow that says whether the row is expanded; click the row to fold or unfold it. With a project open, the spaces related to it are expanded and the others are folded, and so is a machine with nothing of the project in it. A folded row says nothing of what it holds. What you fold or unfold by hand stays so while the view is open, and is forgotten once the view is opened again.

<img src="images/all-terminals.png" alt="The herdr-core sidebar view with no folder open: two machines, their spaces, tabs as thumbnails or lines, and loose terminals" width="330">

Here no folder is open, so everything is expanded, grouped by machine: two spaces on this computer, and one on a machine called `build-box`. `my-service / fix-login` is a helper of the first tab, so it sits under that tab's thumbnail. `my-service / scratch` is in no space, so it sits under its machine, where a space would. `tools / db-migrate` is the one terminal on screen of its tab, so the tab has no thumbnail: the terminal is a line under the tab's row.

### Marks

Every terminal starts with one mark: a base — the logo of its agent, or a terminal glyph — with what its program reported to hc drawn over it. What is drawn never sits on the base: it is cut in with a hair of space around it. A base with nothing over it is a terminal that reports nothing (a plain shell). A tab shows no mark, as its lines speak for it, and a space and a machine never had one.

| Over the base | Meaning |
| --- | --- |
| Nothing | Running, and the program reports no status (a plain shell) |
| A yellow disc with a turning arrow | `working` |
| A red triangle with an exclamation mark | `blocked`: someone is needed |
| A red disc with a cross | `error`: someone is needed |
| A green disc with a tick | `done`: the agent stopped working, and nobody has looked since |
| Two Z's | `idle`: at rest, or a turn somebody looked at |

<img src="images/marks.png" alt="The six marks of a terminal's line, on four bases: the logos of Qoder and Claude, the generic agent's glyph and the terminal's, each in all six states" width="330">

The shapes tell the states apart without the colors, as the marks of one grey do. The status is whatever the program reported to hc. It is never guessed from the screen. Looking at a terminal turns its green tick back to idle, here and in every Herdr client.

## Changing the layout

| To | Do this |
| --- | --- |
| Start a space | The new-folder button on a machine row, then type its name. Leave the name empty to call the space after the folder its first terminal starts in. |
| Add a tab to a space | The new-window button on the space row, then type its name. Leave the name empty to call the tab by its number. The tab starts with one terminal. |
| Start a terminal in no tab | **New Loose Terminal** in the context menu of a machine row (it starts where a new space would) or of a space row (in the space's folder). |
| Start an agent in a new tab | **New Agent Terminal…** in the context menu of a space row, or of a machine row (which asks for the space first). It lists the agents of the setting, each by its logo; choosing one starts it in the space's folder, in a new tab at the end. |
| Split a terminal | Right-click its box, or its line when it is the only terminal on screen in its tab: **Split Right** or **Split Down**. |
| Move a terminal into a tab | Drag its box or line onto a pane of that tab (it splits), onto the tab's row (it joins beside its last pane), or onto a space's row (a new tab at its end); or right-click it: **Move to Tab…**, then the space, then the tab or **A new tab**. |
| Take a terminal out of its tab | Right-click its box or line: **Move out of Tab**. The tab goes with it when its last pane leaves, as closing does. |
| Keep a terminal after a loss | Right-click a terminal that is in no tab — a loose one, or a helper: **Keep Terminal**. hc brings it back where it was; **Unkeep Terminal** takes it back. Being placed in a tab keeps it already, as herdr-app keeps what it places, and moving out or detaching lets it go. |
| Reorder tabs or spaces | Drag a tab's row within its space, or a space's row within its machine; a line shows where it lands. |
| Rename a space or a tab | The pencil on its row. An empty name goes back to the automatic one. |
| Detach a terminal | Right-click its box or line: **Detach**, offered while it is open in VS Code. Its tab closes, and nothing else: the terminal keeps running in hc and stays in the list, and a click on its line opens it again. |
| Close one terminal | Right-click its box or line: **Delete Terminal**. |
| Close a tab or a space | The trash on its row. |

<img src="images/agent-terminal.png" alt="The context menu of a space row opened onto the agents of the setting: twelve entries from qoder to goose, each by its own logo" width="330">
<img src="images/context-menu.png" alt="Right-clicking a terminal in its thumbnail offers Split Right, Split Down, Detach, Move to Tab…, Move out of Tab and Delete Terminal; the rows above show the buttons of the machine, the space and the tab" width="330">

Dragging says what a drop would do: over a pane, the half of it the terminal takes; over the middle of a pane of its own tab, the whole pane, since there the two swap; over a tab's row or a space's row, the whole row. A row being reordered shows a line where it would land. Without a mouse, a terminal's context menu has **Move to Tab…**, which asks for the space, then the tab or **A new tab**. Whatever a drop would leave empty closes, as deleting does. The layout document is written first and the labels after, in herdr-app's order, so a running herdr-app stays in step.

- **Where a new terminal starts.** A new space starts with one tab and one terminal, in the project folder on this computer, or in the home folder of another machine. A new tab starts in the space's folder. A loose terminal starts where a new space would start from a machine row, and in the space's folder from a space row. A split terminal takes half of the box it splits from, and starts where that terminal is now. An agent terminal starts in the space's folder, as a new tab does.
- **Closing ends what is inside.** A terminal ends the helpers its agent started, a tab ends its terminals, and a space ends all of its tabs. As in herdr-app, a tab whose last pane is closed is gone, and so is a space whose last tab is closed.
- **A terminal that ends leaves the layout.** Whatever started it: when its program ends, its pane leaves the document, the tab going with it when it was the last one and the space with that, as herdr-app closes a pane. After a reconnect the layouts are read against the terminal table once more, so nothing dead stays behind. This holds for an agent's exit as for a shell's `exit`.
- **VS Code asks first whenever closing takes more than that one terminal with it**: closing a tab or a space, and closing the last terminal of a tab, since its tab goes with it, and its space when that was the space's last tab. Closing one terminal of several asks nothing.

Every machine is listed, with a project open or without, so a new space can be started on any machine hc reaches.

The layout lives in hc, in the `herdr-app` document of each machine. This sidebar changes it the way herdr-app does, so a change made here shows up in herdr-app too, and the other way round.

## Which terminals are listed

Every terminal hc knows about is in the list, on this computer and on the other machines. What a project changes is what is expanded:

| Window | Expanded by default |
| --- | --- |
| A folder is open | This computer, and in it the spaces that are related to the project: one created in a workspace folder, or with a terminal whose current folder, or the folder it was started in, is inside the workspace. The other spaces are folded, and so is every other machine. |
| Remote window (Remote - SSH, WSL, Dev Containers) | The same rule, applied to the terminals of the remote machine. |
| No folder open | Everything. |

The line at the top names the project by the full path of its folders. A space that is related is expanded as a whole, with every tab it has. A terminal that is in no space is a line at the end of its machine, in the project or not.

## Other machines

A machine you reach with ssh is listed here too, with its spaces and its terminals, as after `hc machine add`.

- **Add a machine.** The **+** in the view's title bar, or **herdr-core sidebar: Add Machine**, asks how ssh reaches it: `user@host`, `host:2222`, or a Host from your SSH config. The machine is called by its host name.
- **A machine without hc.** When hc is not installed there, or too old to talk to, a dialog asks first. **Install hc**, or **Update hc** for one too old, copies this hc over ssh, starts it there, and adds the machine. Terminals already running there keep running.
- **ssh must not ask anything here.** A password, a code or a new host key needs a person at a terminal. When ssh stops for one, the notification offers **Run in a terminal**: it runs `hc machine add` in a VS Code terminal, where ssh and hc can ask.
- **A machine that drops.** Its row then says `needs login` (ssh wants a password or a code again) or `unreachable`, and offers **Log in in a terminal**, which runs `hc machine login` there.

With a project open, the row of another machine is folded: click it to see its spaces and its terminals, as [above](#which-terminals-are-listed).

## Working with the terminal

- **One VS Code terminal per hc terminal.** Clicking the same box again focuses the tab that is already open.
- **Named as the list names it.** A tab is called what the list calls the terminal, then its address in brackets, and is renamed when that changes. So **Switch Active Terminal** (the quick pick that starts with `term`) lists the open terminals under the names you know from the sidebar.

    <img src="images/tab-names.png" alt="The sidebar list with three open terminals, the terminal panel with their three tabs, and the quick pick listing them under the same names" width="960">

    In the picture: **1** the list calls the terminal `claude · Running tests`: the agent, then what it reports. Its box is narrow, so there the name is cut short with `…`. **2** its tab adds the address, `claude · Running tests (t2)`. **3** the quick pick lists every open terminal under the name of its tab. The list calls a terminal by the name given in hc, as `review`; else by its agent and what it reports; else by the program it runs, as `bash`, with its folder on the line under it. A name typed into a tab by hand lasts until the list's name changes.

- **The program keeps running.** Closing the VS Code tab only detaches you. What runs in the terminal stays alive in hc. **Detach**, in the terminal's right-click menu, does the same from the list.
- **The history on entering follows VS Code's own setting.** Entering a terminal gets from hc as many lines of scrollback as `terminal.integrated.scrollback` gives the terminal, so what is sent fills what it keeps.
- **A green tick goes away once you look.** `done` means the agent stopped working and nobody has looked since. Bringing its terminal to the front in VS Code, or looking at the agent in another Herdr client, turns the mark back to idle everywhere: hc keeps the last turn somebody looked at on the terminal, as its `herdr.seen` label.
- **The last viewer to act sets the size.** This is hc's rule for every viewer: when you type in or resize the VS Code terminal, the terminal takes that size everywhere.
- **Right-click follows VS Code's own setting.** These are ordinary VS Code terminals, so right-click does what `terminal.integrated.rightClickBehavior` says, as in any other terminal: with `default` it opens VS Code's menu, which has **Paste**; with `nothing` no menu opens, unless you hold **Shift** while right-clicking. A program that asked for the terminal to send it mouse events, as vim with `mouse=a`, gets every plain right-click, whatever the setting.
- **Paste an image where the clipboard is not.** A terminal whose program runs on another machine than your clipboard does gets its paste keys taken over: **Ctrl+V** and **Ctrl+Shift+V** on Windows and Linux, **Cmd+V** on macOS. That is every terminal of the sidebar in a remote window, and in a local window the terminals of a machine added over ssh. Text is pasted exactly as VS Code pastes it into any terminal. An image cannot cross to the other machine by itself, so before anything is written you are asked:

    > The clipboard holds an image (1.2 MB).
    > Copy it to build-box, into /home/me/.cache/herdr-core-sidebar, and paste its path into review (build-box/t5)?
    > Nothing is written unless you choose Copy.

    **Copy** writes the image into the folder of **herdr-core-sidebar.imagePasteDirectory**, one folder for the whole machine: on the remote machine in a remote window, where the program can read it; for a machine added over ssh it is written on this computer and sent beside the terminal with `hc put`. Then its path is pasted into the terminal as a paste, which an agent CLI takes as an attached image: qoder and Claude Code both do. **Cancel**, or **Esc**, writes nothing. Reading the image takes the focus for about a tenth of a second: the sidebar is shown for it, and opens if it was collapsed, and the focus returns to the terminal. A terminal of this computer in a local window is left alone: its paste keys stay VS Code's, and qoder and Claude Code read the clipboard's image themselves with **Alt+V**. A paste by right-click is VS Code's everywhere, and pastes text only.
- **Paste files where the clipboard is not.** In a terminal whose program runs on another machine, **Ctrl+V** pastes files copied in the file manager too, after one question: it names the files and their size, and **Copy** sends each file beside the program with `hc put` and pastes the landed paths, which the program reads with its own file tools. Folders in the selection are named in the question and not copied. Files of this machine, in a terminal of this machine over ssh, are pasted as their paths with nothing asked and nothing written. Text that is only a copied path ("Copy as path") pastes as the text it is; when the clipboard also carries the files themselves, they are offered for delivery instead. When the files cannot be read, a warning says so and VS Code pastes instead.

- **Copying reaches the clipboard of the machine you are at.** A program in a terminal asks for the clipboard with an escape sequence (OSC 52), as tmux with `set-clipboard on` and vim's OSC 52 plugins do: to put text on it, and to read it back. The sidebar's terminals are VS Code's own, so the request goes to the clipboard of the machine the window is on, as in a terminal VS Code opens over ssh: in a remote window, text copied by the remote machine lands on your clipboard, and a program asking for the clipboard is given yours. A program that writes the clipboard of its own machine instead, as `xclip`, `wl-copy` or `Set-Clipboard`, is not seen by any terminal, and that text stays there. An image has no such request: to bring one from the other machine, open the file in VS Code and copy it in its image view.
- **Lost terminals.** If hc brings a terminal back after a loss (`hc keep`), the tab reconnects once its replacement shell is ready.

## Notifications

A terminal that is open in VS Code tells you when its agent needs you. When the status it reports to hc changes, a notification of the operating system appears in the corner of the screen, whatever has the focus:

| The agent is now | The notification reads, title over body |
| --- | --- |
| `blocked` | `fix-login (build-box/t5) is blocked` over `Allow this command?` |
| `error` | `fix-login (build-box/t5) reported an error` over `tests failed` |
| `done` | `fix-login (build-box/t5) is done` over `All tests pass` |

It names the terminal by the name given in hc, else by the program it runs, then its address. Under the title comes what the agent reported to hc; when it said nothing, the notification is the title alone.

- **Only terminals open in VS Code, and only a change.** Terminals that are just listed tell nothing. Nor does a status that stays the same, or one the terminal already had when you opened it. An agent that goes back to work and gets blocked again is news again.
- **Nothing about the terminal that is in front while the window has the focus.** In each window, the terminal whose tab is the one in front is told nothing while that window has the focus: when you look at that window, the terminal itself shows what happened. The notification of the operating system comes whenever the window has no focus, the terminal in front included: you are not at the window then, which is what it is for. In the window itself the terminal in front is told nothing either way, and a terminal that is open in that window but not in front is told there.
- **A killed terminal is said to be closed.** When a terminal that is open in VS Code is killed, by `hc kill` or by a delete from this sidebar, its tab closes and a notification says so: `fix-login (build-box/t5)` over `was closed.` There is nothing left to go to, and it comes whether you are at that terminal or not. A terminal whose program ends by itself closes its tab without a word.
- **An agent that ends with another exit code says so, once.** A terminal whose program was one of the setting's agents, ended by exiting with a code other than zero, is told wherever it was open or not: a warning, `qoder (t9)` over `exited with code 3.` It says the code and nothing of what the terminal printed; ending with code zero says nothing, and the terminal in front is not told, as it shows its own end. An agent typed into a plain shell is not one of these: an empty program name is no agent of its own.
- **Clicking the notification brings VS Code to the front and opens the terminal**: its tab to the front, or the terminal opened again if that tab was closed. If the terminal is gone from hc by then, a notification in the window says so instead. The notification has no button of its own; its close button dismisses it.
- **It is herdr-core sidebar notifier that shows it.** This extension runs where the terminals are, and the notification has to be shown where you are: that is the notifier, a second extension installed with this one and listed beside it. On Windows it shows a toast that stays until you close or click it, silent, under the name herdr-core sidebar, and a click comes back here. On macOS it is a notification through the system's `osascript`; on Linux one through `notify-send`, which libnotify provides and which needs a graphical session. On those two a click does nothing: open the terminal from VS Code. Windows holds a notification back while a full-screen application is running or Do Not Disturb is on; it is then in the notification center only.
- **Without the notifier, the window tells you instead.** With **herdr-core-sidebar.notifier.enable** off, and wherever no notification of the operating system could be shown, the notification is the one inside the window: **Go to terminal**, the first and highlighted button, brings the terminal's tab to the front, or opens the terminal again if that tab was closed; **Dismiss** closes the notification, as its × does. It hides itself after 10 seconds (12 for a warning) once VS Code has the focus, and once hidden it remains in the Notification Center, behind the bell in the status bar. When no notification of the operating system comes, two output channels say why: **herdr-core sidebar**, where the terminals are, whether the notification was asked for and what came back; **herdr-core sidebar notifier**, on the computer you are at, what was run to show it and what it answered.

## Remote development

In a remote window the extension runs on the remote machine, so it lists that machine's terminals. `hc` has to be installed there too: the view offers to install it there, as [above](#installing-hc). `hc` is looked up on the remote `PATH` and in its default install folder; when it lives elsewhere, set **herdr-core-sidebar.executable** in the remote settings to its full path. The notifications are shown on this computer, wherever the terminals are: herdr-core sidebar notifier runs here, as [Notifications](#notifications) says.

Pasting is as on this computer, as [under Working with the terminal](#working-with-the-terminal): text as VS Code pastes it, an image after one question, written on the remote machine where the program can read it. Copying is the same road the other way: what a program in the terminal asks to put on the clipboard reaches the clipboard of this computer, as [Copying reaches the clipboard of the machine you are at](#working-with-the-terminal) says.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `herdr-core-sidebar.executable` | empty | Path to `hc`. When empty, `hc` or `herdr-core` is looked up on `PATH`, then in hc's default install folder. |
| `herdr-core-sidebar.agentExecutables` | `qoder`, `qwen`, `claude`, `codex`, `opencode`, `pi`, `gemini`, `copilot`, `grok`, `cursor`, `amp`, `goose` | The agent CLIs, each by the command that starts it; one that is not on PATH by the path of its executable. A terminal that runs one of them is an agent's terminal, and its line starts with that agent's mark. An agent of the list that this sidebar has no logo for shows the generic agent's glyph. New Agent Terminal offers each of them. |
| `herdr-core-sidebar.imagePasteDirectory` | empty | Where an image pasted into a terminal of the sidebar is kept before its path is pasted: one folder for the whole machine. When empty, `herdr-core-sidebar` under the system's temporary directory. Nothing there is deleted by the extension. |
| `herdr-core-sidebar.notifier.enable` | on | Whether the notifications of [Notifications](#notifications) are notifications of the operating system, shown by herdr-core sidebar notifier. Off, and wherever the notifier cannot show one, they are the notifications inside the window. |

## Commands

- **herdr-core sidebar: Add Machine** (also the **+** in the view's title bar): adds a machine you reach with ssh. See [Other machines](#other-machines).
- **herdr-core sidebar: Refresh** (also the refresh button in the view's title bar): drops the connection and reads everything again, and starts the connecting over when hc could not be reached.
- **herdr-core sidebar: Paste**: pastes into the terminal in front, relaying an image when the clipboard is not where the program runs. It is what the terminal's paste keys run in such a terminal; the palette offers it only there.

## Developing

```sh
npm install
npm run compile     # or: npm run watch; the notifier under packages/notifier is built by compile too
npm test
npm run test:integration
```

Press `F5` to launch an Extension Development Host. The extension talks to hc through `hc connect`, so it shows your own terminals as soon as the view opens.

`npm test` needs no VS Code. `npm run test:integration` runs the tests in `src/test/integration` inside a VS Code of their own, which the first run downloads. They need `hc` installed. They start an hc core of their own and do not touch yours, and they open a VS Code window for a few seconds.

To build a VSIX, run `npx @vscode/vsce package`.

Releases go to the VS Code Marketplace through [a workflow](.github/workflows/publish.yml). It runs when a tag named after the version, such as `v0.0.1`, is pushed: the tests run first, then the extension is published by trusted publishing, which stores no token in the repository.

The extension and the notifier under `packages/notifier` carry the same version, and the workflow refuses a tag that names another. To bump it, run `npm version <major|minor|patch> --workspaces --include-workspace-root --no-git-tag-version` at the root; `--include-workspace-root` is needed because the root is not a workspace by default. It changes both `package.json` files and the lockfile. Commit that as `chore: bump version to X.Y.Z` and tag it `vX.Y.Z`.

## License

[MIT](LICENSE). This is an independent client of herdr-core, not part of the herdr-core project.

The icons are glyphs of [Codicon](https://github.com/microsoft/vscode-codicons), © Microsoft Corporation, licensed under CC-BY-4.0, and the marks stand on the logos of Qoder, Cursor, Amp, Goose, Qwen Code, OpenCode and Pi. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
