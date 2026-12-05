// Plugin-Hülle: der ganze Code liegt in der App `protocol-droid` von obsidian-kit (vendort nach `src/vendor/kit-app/protocol-droid/`, `tools/kit-sync`).
// Hier bleiben nur die Release-Fakten und das erzeugte Engine-Manifest, die der Build dieses Repos liefert.
import { Plugin } from "obsidian";
import { ASSET_RELEASE, RELEASE_BASE_URL } from "./core/engine-manifest";
import { ASSET_SETS } from "./core/engine-manifest.generated";
import { mountProtocolDroid } from "./vendor/kit-app/protocol-droid";

export default class ProtocolDroidPlugin extends Plugin {
  async onload(): Promise<void> {
    await mountProtocolDroid(this, { releaseBaseUrl: RELEASE_BASE_URL, assetRelease: ASSET_RELEASE, sets: ASSET_SETS });
  }
}
