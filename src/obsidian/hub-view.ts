import { ItemView, type App, type WorkspaceLeaf } from "obsidian";
import { buildHubInto, type HubController } from "../vendor/kit-obsidian/hub";
import { t } from "../i18n/strings";
import { RecordingPanel, type LivePanelDeps } from "./recording-panel";
import type { RecordingSession } from "./recording-session";

/** Der EINE Ansichtstyp des Plugins (UI-STANDARD §1, Hub §4). */
export const VIEW_TYPE_PROTOCOL_DROID = "protocol-droid-view";

export class ProtocolDroidView extends ItemView {
  private hub: HubController<"recording"> | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly session: RecordingSession, private readonly live?: LivePanelDeps) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_PROTOCOL_DROID; }
  getDisplayText(): string { return t("view.title"); }
  getIcon(): string { return "mic"; }

  onOpen(): Promise<void> {
    this.hub = buildHubInto(this.contentEl, [new RecordingPanel(this.session, (path) => { void this.app.workspace.openLinkText(path, "", false); }, this.live)], "recording", { rootClasses: ["pd-hub"] });
    return Promise.resolve();
  }

  onClose(): Promise<void> {
    this.hub?.destroy();
    this.hub = null;
    this.contentEl.empty();
    return Promise.resolve();
  }
}

/** Öffnet die Ansicht und macht sie SICHTBAR (`revealLeaf`: ohne den Aufruf entsteht sie bei eingeklappter Seitenleiste mit 0×0 Pixeln). */
export async function activateView(app: App): Promise<void> {
  const existing = app.workspace.getLeavesOfType(VIEW_TYPE_PROTOCOL_DROID)[0];
  if (existing) {
    await app.workspace.revealLeaf(existing);
    return;
  }
  const leaf = app.workspace.getRightLeaf(false);
  if (!leaf) return;
  await leaf.setViewState({ type: VIEW_TYPE_PROTOCOL_DROID, active: true });
  await app.workspace.revealLeaf(leaf);
}
