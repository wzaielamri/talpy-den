// The status bar item: the panel icon of the widget, one item, as the core works it out
// (core/src/windowView.ts statusBarView). A status bar can only show text and icons, so the count of chats that
// need you goes in the text (with the warning background), then, with two or more accounts, the one VS Code's
// Claude runs on (core/src/accountSwitch.ts), then the 5-hour usage: of that account, when it has numbers.
// Clicking it opens Talpy Den; its hover has a link to change the default account. The icon is Talpy, held
// still in the panel icon's pose for the state (the extension's icon font, media/talpy-glyphs.woff, made by
// tools/talpy_font.py): a spinner had VS Code redraw its window 60 times a second while a chat worked, about
// 8% of a core, under other windows too.

import * as vscode from "vscode";
import type { StatusBarView } from "../../core/src/ports";
import { statusBarText } from "../../core/src/shared/model";

export class StatusBar implements vscode.Disposable {
  private item = vscode.window.createStatusBarItem("talpyDen.status", vscode.StatusBarAlignment.Right, 100);

  constructor() {
    this.item.name = "Talpy Den";
    this.item.command = "talpyDen.view.focus";
    this.item.text = "$(talpy-den-none)";
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }

  render(view: StatusBarView): void {
    this.item.text = statusBarText(view);
    this.item.backgroundColor = view.warning ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
    this.item.color = view.usageHigh ? new vscode.ThemeColor("errorForeground") : undefined;
    const tip = new vscode.MarkdownString(undefined, true);
    tip.appendMarkdown("**Talpy Den**" + (view.demo ? " (demo data)" : "") + "\n\n");
    for (const line of view.lines) tip.appendText(line + "\n\n");
    if (view.account) {
      // (the one link the hover can follow: switching accounts)
      tip.isTrusted = { enabledCommands: ["talpyDen.switchAccount"] };
      tip.appendMarkdown("---\n\n");
      tip.appendText(view.account.tip + " ");
      tip.appendMarkdown(`[$(account) ${view.account.link}](command:talpyDen.switchAccount)`);
    }
    this.item.tooltip = tip;
    this.item.accessibilityInformation = { label: view.label };
  }
}
