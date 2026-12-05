// vendored from obsidian-kit@0.126.0, src/apps/protocol-droid/worker/network-guard-install.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Seiteneffekt-Import: sperrt das Netz im Worker-Scope, bevor irgendein anderes Modul geladen wird. MUSS der allererste Import von pd-worker.ts sein:
// transformers.js und ONNX Runtime laden beim Import ihre Umgebung und könnten sonst schon vor dem Wächter eine Anfrage absetzen. Der Wächter selbst
// ist der Kit-Baustein `network-guard` (code-kit); Messung des CDP-Network-Logs der Ladeprobe: Aufgabe 3 Schritt 7.
import { installNetworkGuard } from "../../../code-kit/network-guard";

installNetworkGuard(self as unknown as Record<string, unknown>, { message: "pd-worker: kein Netz" });
