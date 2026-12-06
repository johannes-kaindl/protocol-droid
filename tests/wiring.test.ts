// Verdrahtung der Plugin-Hülle: `onload` ruft die App mit den Release-Fakten und dem erzeugten Manifest, und die styles.css ist die erzeugte Fassung der vendorten
// CSS-Konstanten. Die Fachtests laufen in obsidian-kit (`tests/apps/protocol-droid/`); die Proben am Manifest dieses Repos stehen in `engine-manifest.test.ts`.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { findVendoredCss, missingKitCss } from "./vendor/kit/kit-css";
import ProtocolDroidPlugin from "../src/main";
import * as app from "../src/vendor/kit-app/protocol-droid";
import { ASSET_RELEASE, RELEASE_BASE_URL } from "../src/core/engine-manifest";
import { ASSET_SETS } from "../src/core/engine-manifest.generated";
import { buildStyles } from "../scripts/build-styles.mjs";

vi.mock("../src/vendor/kit-app/protocol-droid", async (original) => ({ ...(await original<typeof app>()), mountProtocolDroid: vi.fn() }));

describe("Plugin-Hülle", () => {
  it("onload ruft mountProtocolDroid mit dem Plugin, der Release-Basis, ASSET_RELEASE und dem erzeugten Manifest", async () => {
    const plugin = Object.create(ProtocolDroidPlugin.prototype) as ProtocolDroidPlugin;
    await plugin.onload();
    expect(app.mountProtocolDroid).toHaveBeenCalledWith(plugin, { releaseBaseUrl: RELEASE_BASE_URL, assetRelease: ASSET_RELEASE, sets: ASSET_SETS });
  });
});

describe("styles.css", () => {
  const css = readFileSync("styles.css", "utf8");
  it("ist die erzeugte Fassung (nach jedem Neu-Vendoring: npm run styles)", () => {
    expect(css).toBe(buildStyles());
  });
  it("trägt jede *_CSS-Konstante der vendorten Bausteine wortgleich, ohne Einsetzungs-Rest", () => {
    const dir = "src/vendor/kit-obsidian";
    expect(findVendoredCss(dir).map((c) => c.name).sort()).toEqual(["COPY_BUTTON_CSS", "HUB_CSS", "MODEL_ROW_CSS", "SETTINGS_OVERVIEW_CSS", "SETTING_BODY_HOST_CSS", "STATUS_INDICATOR_CSS", "STREAM_AREA_CSS"]);
    expect(missingKitCss(dir, css)).toEqual([]);
    expect(css).not.toContain("${");
  });
});
