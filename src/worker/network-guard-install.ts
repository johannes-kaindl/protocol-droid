// Seiteneffekt-Import: sperrt das Netz im Worker-Scope, bevor irgendein anderes Modul geladen wird (siehe network-guard.ts).
import { installNetworkGuard } from "./network-guard";

installNetworkGuard(self as unknown as Record<string, unknown>);
