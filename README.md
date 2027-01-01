# ThreadCanvas: an unofficial canvas for T3 Code

The ideal work surface for an ADHD-brained multi-taskpilled agent maxer is unambiguously a canvas. T3 Code is incredible. But it lacks a canvas. Now it has one.

ThreadCanvas adds a zoomable canvas to [T3 Code](https://github.com/pingdotgg/t3code), where you can arrange live threads, terminals, file browsers and web browsers side by side. Each project can have its own canvases.

> ThreadCanvas is an unofficial project. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. This is literally just my preferred way to work, and I'm sharing it. Have fun. 

## Requirements

- The T3 Code desktop app, version 0.1.18
- [Git](https://git-scm.com/)
- [Vite+](https://viteplus.dev/guide/) (`vp`)
- About 3 GB of free disk space

## Install

```sh
git clone https://github.com/Lichdom4Dummies/ThreadCanvas.git
cd ThreadCanvas
./install.sh
```

The script downloads the T3 Code source, adds the canvas and builds it. When it finishes, it prints the path to a `dist` folder.

In T3 Code, open **View → Use Custom Frontend…**, choose that folder, then select **Trust and Use**. On Windows and Linux, tap **Alt** to show the menu.

> Custom frontends run with the T3 Code desktop app's permissions, including access to your conversations and the ability to run commands. Only install ones you trust.

## Use

Click the canvas button at the bottom of the sidebar. It opens the canvas for your current project, or asks you to choose one. Use **Add** to place something on the canvas.

## Update

Each version of ThreadCanvas is made for one version of T3 Code, listed in [`T3CODE_VERSION`](T3CODE_VERSION). To update, run `git pull`, then `./install.sh` again. If it prints a different folder, choose that one in T3 Code.

## Uninstall

In T3 Code, choose **View → Restore Bundled Frontend**, then delete the ThreadCanvas folder.

## Known limitations

- The canvas text is only available in English.
- The install script has only been tested on Linux.

## License

[MIT](LICENSE). ThreadCanvas is based on the T3 Code source code, copyright T3 Tools Inc.
