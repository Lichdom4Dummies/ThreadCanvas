// oxlint-disable effecttsgo/node-builtin-import -- The scenario reads what the shell wrote.
import * as NodeFS from "node:fs";

import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "A canvas shows a live thread, terminal and file browser together",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo", { "notes.txt": "hello from the canvas\n" });
    await t3.thread({ project, title: "Canvas work", messages: ["Start"] });

    await t3.open("/canvas");
    await screen.getByText("No canvases yet", { exact: true }).waitFor({ timeout: 20_000 });
    await browser.locator('main button:has-text("demo")').tap();
    await screen.getByText("This canvas is empty", { exact: true }).waitFor();

    const add = screen.getByRole("button", "Add", { exact: true });
    await add.tap();
    await screen.getByRole("menuitem", "From another thread or project…").tap();
    await screen.getByRole("option", /Canvas work/).tap();
    await browser.locator('[data-canvas-kind="thread"] [data-side-chat-pane]').waitFor();
    await app.screenshot("thread");

    await add.tap();
    await screen.getByRole("menuitem", "New terminal").tap();
    const input = screen.getByRole("textbox", "Terminal input");
    // The input mounts before fonts and WASM finish loading and its handlers are installed.
    await expect(input).toHaveAttribute("data-workspace-focus-default", "");
    await input.focus();
    await browser.keyboard.type("echo typed > typed.txt\n");
    await expect
      .poll(() => NodeFS.existsSync(`${project}/typed.txt`), { timeout: 15_000 })
      .toBe(true);
    await app.screenshot("terminal");

    await add.tap();
    await screen.getByRole("menuitem", "New file browser").tap();
    await screen.getByRole("treeitem", "typed.txt").waitFor();
    await app.screenshot("files");

    await screen.getByRole("button", "Show everything").tap();
    for (const kind of ["thread", "terminal", "files"]) {
      await expect(browser.locator(`[data-canvas-kind="${kind}"]`)).toBeVisible();
    }
    await app.screenshot("everything");
  },
);
