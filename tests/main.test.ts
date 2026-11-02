import { afterEach, describe, expect, it } from "vitest";
import { makeFakeApp } from "./vendor/kit/obsidian-mock";
import { getLang, setLang } from "../src/vendor/code-kit/i18n";
import ProtocolDroidPlugin from "../src/main";

describe("ProtocolDroidPlugin", () => {
  afterEach(() => setLang("en"));

  it("lädt und entlädt, ohne zu werfen", () => {
    const plugin = new ProtocolDroidPlugin(makeFakeApp() as never, { id: "protocol-droid" } as never);
    expect(() => plugin.onload()).not.toThrow();
    expect(getLang()).toMatch(/^(en|de)$/);
    expect(() => plugin.onunload()).not.toThrow();
  });
});
