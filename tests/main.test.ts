import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFakeApp } from "./vendor/kit/obsidian-mock";
import { getLang, setLang } from "../src/vendor/code-kit/i18n";
import ProtocolDroidPlugin from "../src/main";

const locale = vi.hoisted(() => ({ value: "en" }));
vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLanguage: () => locale.value,
}));

function loaded(): ProtocolDroidPlugin {
  const plugin = new ProtocolDroidPlugin(makeFakeApp() as never, { id: "protocol-droid" } as never);
  plugin.onload();
  return plugin;
}

describe("ProtocolDroidPlugin", () => {
  afterEach(() => {
    locale.value = "en";
    setLang("en");
  });

  it("onload übernimmt die Sprache der Obsidian-Locale", () => {
    locale.value = "de";
    loaded();
    expect(getLang()).toBe("de");
    locale.value = "en-GB";
    loaded();
    expect(getLang()).toBe("en");
  });

  it("onunload wirft nicht", () => {
    expect(() => loaded().onunload()).not.toThrow();
  });
});
