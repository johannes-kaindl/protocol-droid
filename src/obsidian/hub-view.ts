import { ItemView, Platform, type App, type WorkspaceLeaf } from "obsidian";
import { buildHubInto, type HubController, type HubPanel } from "../vendor/kit-obsidian/hub";
import { openNote } from "../vendor/kit-obsidian/open-note";
import { t } from "../i18n/strings";
import { RecordingPanel, type LivePanelDeps } from "./recording-panel";
import type { RecordingSession } from "./recording-session";
import { MeetingsPanel, type MeetingsHost } from "./meetings-panel";

export type HubTabId = "recording" | "meetings";

/** Der EINE Ansichtstyp des Plugins (UI-STANDARD §1, Hub §4). */
export const VIEW_TYPE_PROTOCOL_DROID = "protocol-droid-view";

export class ProtocolDroidView extends ItemView {
  private hub: HubController<HubTabId> | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly session: RecordingSession, private readonly live?: LivePanelDeps, private readonly meetings?: MeetingsHost, private readonly recover?: () => void, private readonly warmLive?: () => void) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_PROTOCOL_DROID; }
  getDisplayText(): string { return t("view.title"); }
  getIcon(): string { return "mic"; }

  onOpen(): Promise<void> {
    const panels: HubPanel<HubTabId>[] = [new RecordingPanel(this.session, (path) => { void openNote(this.app, path); }, this.live, this.recover, Platform.isMobile)];
    if (this.meetings !== undefined) panels.push(new MeetingsPanel(this.meetings));
    this.hub = buildHubInto<HubTabId>(this.contentEl, panels, "recording", { rootClasses: ["pd-hub"] });
    this.warmLive?.();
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
