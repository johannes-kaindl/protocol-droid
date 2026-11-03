import { afterEach, describe, expect, it } from "vitest";
import type { QualityKind } from "../../src/vendor/code-kit/audio-quality";
import { setLang } from "../../src/vendor/code-kit/i18n";
import { STRINGS, t } from "../../src/i18n/strings";
import { formatElapsed } from "../../src/vendor/code-kit/elapsed";
import { errorText, hintKey, levelFraction, statusLook } from "../../src/obsidian/recording-panel";
import type { SessionState } from "../../src/core/session-machine";

const KINDS: QualityKind[] = ["silent", "too-quiet", "noisy", "clipping", "no-speech"];
const STATES: SessionState[] = ["idle", "starting", "recording", "paused", "interrupted", "finalizing", "done", "failed"];

describe("recording-panel Formatierer", () => {
  afterEach(() => setLang("en"));

  it("formatElapsed: mm:ss, ab einer Stunde h:mm:ss, ungültige Werte werden 00:00", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(59_999)).toBe("00:59");
    expect(formatElapsed(754_000)).toBe("12:34");
    expect(formatElapsed(3_600_000)).toBe("1:00:00");
    expect(formatElapsed(3_661_000)).toBe("1:01:01");
    expect(formatElapsed(-5)).toBe("00:00");
    expect(formatElapsed(Number.NaN)).toBe("00:00");
  });

  it("jeder Befund hat einen Hinweistext in DE und EN", () => {
    for (const kind of KINDS) {
      const key = hintKey(kind);
      expect(STRINGS.en[key], `en ${key}`).toBeTruthy();
      expect(STRINGS.de[key], `de ${key}`).toBeTruthy();
    }
    setLang("de");
    expect(t(hintKey("silent"))).toMatch(/^Kein Signal\./);
  });

  it("errorText übersetzt jeden Fehlercode, hängt das Detail an und fällt bei Unbekanntem zurück", () => {
    for (const code of ["permission-denied", "no-device", "unsupported", "start-failed", "write-failed", "no-audio", "finalize-failed", "note-update-failed", "announce-failed", "log-write-failed", "busy"]) {
      expect(errorText(code), code).toBe(t(`error.${code}` as never));
    }
    expect(errorText("write-failed: disk full")).toBe(`${t("error.write-failed")} (disk full)`);
    expect(errorText("ganz-neu")).toBe(t("error.unknown"));
    expect(errorText(null)).toBeNull();
  });

  it("levelFraction bildet -60..0 dBFS auf 0..1 ab und klemmt", () => {
    expect(levelFraction(-60)).toBe(0);
    expect(levelFraction(-30)).toBe(0.5);
    expect(levelFraction(0)).toBe(1);
    expect(levelFraction(12)).toBe(1);
    expect(levelFraction(-120)).toBe(0);
    expect(levelFraction(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("statusLook: jeder Zustand hat ein Icon (Status nie nur über Farbe), Befunde wärmen die Aufnahme", () => {
    for (const s of STATES) {
      expect(statusLook(s, false).icon, s).not.toBe("");
      expect(STRINGS.en[`state.${s}`], s).toBeTruthy();
    }
    expect(statusLook("recording", false)).toEqual({ cls: "is-ok", icon: "circle-check" });
    expect(statusLook("recording", true)).toEqual({ cls: "is-warning", icon: "alert-triangle" });
    expect(statusLook("failed", false).cls).toBe("is-error");
    expect(statusLook("starting", false).cls).toBe("is-checking");
  });
});
