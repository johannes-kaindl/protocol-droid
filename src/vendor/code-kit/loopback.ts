// vendored from code-kit@0.69.0, src/ts/pure/loopback.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (2026-11-03), lifted out of protocol-droid (`acceptedAssetBase`), after the same check had been built three times with different
// coverage: protocol-droid (a regex, no `[::1]`), audio-interface `isLocalServiceUrl` (URL-parsed, `[::1]`, tested against `127.0.0.1.evil.test`) and
// mailstone `isLoopback` (host only). This is the strictest of the three.

/** The host names that mean "this machine": `127.0.0.1`, `localhost` and `::1`, the last one with the brackets `URL.hostname` gives it
 *  (`[::1]`) and without them (`::1`, how an account field or a config file holds it). Exact match, case-insensitive; nothing else.
 *  The argument is a HOST NAME without a port: `127.0.0.1:80` and `[::1]:80` are not hosts and fail. No other spelling of a loopback address
 *  counts (`::ffff:127.0.0.1`, `0:0:0:0:0:0:0:1`, `127.1`, `localhost.`): each would be one more thing a setting could say to get a key sent in
 *  clear over http, and no caller needs them (measured against the old `isLoopback` of mailstone, which knew `127.0.0.1`, `::1` and `localhost`).
 *  Since the bare `::1` counts, a caller that held the address unbracketed no longer has to bracket it first (mailstone did). */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
}

/** True only for an `http:` URL whose host IS a loopback host. For a setting that is read from a synced file and decides where something is
 *  fetched from or sent to: a value somebody else wrote there must not point at a foreign host.
 *  `http://127.0.0.1.evil.test` fails (the hostname is the whole name, not its prefix), `https:` fails (a loopback service has no certificate),
 *  credentials in front of the host (`http://127.0.0.1@evil.test`) end up with the real host `evil.test` and fail. Anything that is not a string fails. */
export function isLoopbackHttpUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "http:" && isLoopbackHost(url.hostname);
}
