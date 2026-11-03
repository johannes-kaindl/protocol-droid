import { describe, expect, it } from "vitest";
import {
  initialSession,
  reduceSession,
  tick,
  type SessionEffect,
  type SessionInput,
  type SessionModel,
  type SessionState,
} from "../../src/core/session-machine";

const m = (state: SessionState, extra: Partial<SessionModel> = {}): SessionModel => ({ ...initialSession(), state, ...extra });
const run = (model: SessionModel, ...inputs: SessionInput[]): { model: SessionModel; effects: SessionEffect[] } => {
  let cur = model;
  const effects: SessionEffect[] = [];
  for (const i of inputs) {
    const r = reduceSession(cur, i);
    cur = r.model;
    effects.push(...r.effects);
  }
  return { model: cur, effects };
};
const journal = (kind: Extract<SessionEffect, { type: "journal-event" }>["kind"]): SessionEffect => ({ type: "journal-event", kind });
const started: SessionInput = { type: "started", mimeType: "audio/webm" };

describe("session-machine: Brief-Tests", () => {
  it("zweiter start während laufender aufnahme ist wirkungslos", () => {
    const r1 = run(initialSession(), { type: "start" }, started);
    expect(r1.model.state).toBe("recording");
    const r2 = reduceSession(r1.model, { type: "start" });
    expect(r2.model).toEqual(r1.model);
    expect(r2.effects).toEqual([]);
    // auch im Doppelklick vor der Bestätigung durch den Rekorder: genau ein open-recorder
    const dbl = run(initialSession(), { type: "start" }, { type: "start" });
    expect(dbl.model.state).toBe("starting");
    expect(dbl.effects).toEqual([{ type: "open-recorder" }]);
  });

  it("track-ende bucht unterbrechung, fortsetzen öffnet segment 2", () => {
    const rec = run(initialSession(), { type: "start" }, started).model;
    expect(rec.segment).toBe(1);
    const ended = reduceSession(rec, { type: "track-ended" });
    expect(ended.model.state).toBe("interrupted");
    expect(ended.effects).toEqual([journal("interrupted")]);
    const resumed = reduceSession(ended.model, { type: "resume" });
    expect(resumed.model.state).toBe("starting");
    expect(resumed.effects).toEqual([{ type: "open-recorder" }]);
    const again = reduceSession(resumed.model, started);
    expect(again.model.state).toBe("recording");
    expect(again.model.segment).toBe(2);
    expect(again.effects).toEqual([journal("segment")]);
  });

  it("zeit zählt nicht in paused und interrupted", () => {
    expect(tick(m("recording"), 1000).elapsedMs).toBe(1000);
    expect(tick(m("paused", { elapsedMs: 500 }), 1000).elapsedMs).toBe(500);
    expect(tick(m("interrupted", { elapsedMs: 500 }), 1000).elapsedMs).toBe(500);
    for (const s of ["idle", "starting", "finalizing", "done", "failed"] as const) {
      expect(tick(m(s, { elapsedMs: 7 }), 1000).elapsedMs, s).toBe(7);
    }
  });

  it("write-failed führt zu failed mit close-recorder und finalize", () => {
    const rec = run(initialSession(), { type: "start" }, started).model;
    const r = reduceSession(rec, { type: "write-failed", reason: "disk full" });
    expect(r.model.state).toBe("failed");
    expect(r.model.error).toBe("disk full");
    expect(r.effects).toEqual([{ type: "close-recorder" }, { type: "show-error", reason: "disk full" }, { type: "finalize" }]);
  });

  it("unload während recording erzeugt close-recorder und journal-event stop, aber kein finalize", () => {
    const rec = run(initialSession(), { type: "start" }, started).model;
    const r = reduceSession(rec, { type: "unload" });
    expect(r.effects).toEqual([{ type: "close-recorder" }, journal("stop")]);
    expect(r.effects.some((e) => e.type === "finalize")).toBe(false);
    expect(r.model.state).toBe("idle");
  });

  it("start-failed führt zu failed ohne journal-effekte", () => {
    const r = run(initialSession(), { type: "start" }, { type: "start-failed", reason: "NotAllowedError" });
    expect(r.model.state).toBe("failed");
    expect(r.model.error).toBe("NotAllowedError");
    expect(r.effects).toEqual([{ type: "open-recorder" }, { type: "show-error", reason: "NotAllowedError" }]);
    expect(r.effects.some((e) => e.type === "journal-event")).toBe(false);
  });
});

describe("session-machine: Zusatztests (Rulings)", () => {
  it("started außerhalb von starting schließt das verirrte handle", () => {
    for (const s of ["idle", "recording", "paused", "interrupted", "finalizing", "done", "failed"] as const) {
      const model = m(s, { segment: 1, elapsedMs: 42 });
      const r = reduceSession(model, started);
      expect(r.model, s).toEqual(model);
      expect(r.effects, s).toEqual([{ type: "close-recorder" }]);
    }
  });

  it("start-failed beim fortsetzen führt zu interrupted", () => {
    const r = run(m("interrupted", { segment: 1 }), { type: "resume" }, { type: "start-failed", reason: "device gone" });
    expect(r.model.state).toBe("interrupted");
    expect(r.model.error).toBe("device gone");
    expect(r.effects).toEqual([{ type: "open-recorder" }, { type: "show-error", reason: "device gone" }]);
  });

  it("start aus done und failed beginnt neu", () => {
    for (const s of ["done", "failed"] as const) {
      const r = reduceSession(m(s, { elapsedMs: 9000, segment: 3, error: "alt" }), { type: "start" });
      expect(r.model, s).toEqual({ state: "starting", elapsedMs: 0, segment: 0, error: null });
      expect(r.effects, s).toEqual([{ type: "open-recorder" }]);
    }
  });

  it("start aus idle: open-recorder, erster started bucht start und segment", () => {
    const r = run(initialSession(), { type: "start" }, started);
    expect(r.model).toEqual({ state: "recording", elapsedMs: 0, segment: 1, error: null });
    expect(r.effects).toEqual([{ type: "open-recorder" }, journal("start"), journal("segment")]);
  });

  it("eine unbekannte eingabe in einem zustand ist wirkungslos", () => {
    const cases: [SessionState, SessionInput][] = [
      ["idle", { type: "pause" }],
      ["idle", { type: "stop" }],
      ["recording", { type: "resume" }],
      ["paused", { type: "pause" }],
      ["paused", { type: "start-failed", reason: "x" }],
      ["interrupted", { type: "pause" }],
      ["interrupted", { type: "track-ended" }],
      ["finalizing", { type: "pause" }],
      ["finalizing", { type: "write-failed", reason: "x" }],
      ["done", { type: "stop" }],
      ["done", { type: "unload" }],
      ["failed", { type: "resume" }],
      ["starting", { type: "pause" }],
      ["starting", { type: "write-failed", reason: "x" }],
      ["idle", { type: "finalized" }],
    ];
    for (const [state, input] of cases) {
      const model = m(state, { segment: state === "starting" ? 0 : 1, elapsedMs: 5 });
      const r = reduceSession(model, input);
      expect(r.model, `${state}/${input.type}`).toEqual(model);
      expect(r.effects, `${state}/${input.type}`).toEqual([]);
    }
  });

  it("reduceSession mutiert das eingabemodell nie", () => {
    const model = Object.freeze(m("recording", { segment: 1 }));
    const inputs: SessionInput[] = [
      { type: "pause" }, { type: "stop" }, { type: "track-ended" }, { type: "write-failed", reason: "x" }, { type: "unload" }, started,
    ];
    for (const i of inputs) expect(() => reduceSession(model, i)).not.toThrow();
    expect(() => tick(model, 5)).not.toThrow();
  });
});

describe("session-machine: Übergangstabelle", () => {
  it("pause und resume", () => {
    const rec = m("recording", { segment: 1 });
    const p = reduceSession(rec, { type: "pause" });
    expect(p.model.state).toBe("paused");
    expect(p.effects).toEqual([{ type: "pause-recorder" }, journal("pause")]);
    const r = reduceSession(p.model, { type: "resume" });
    expect(r.model.state).toBe("recording");
    expect(r.effects).toEqual([{ type: "resume-recorder" }, journal("resume")]);
  });

  it("track-ended aus paused bucht ebenfalls eine unterbrechung", () => {
    const r = reduceSession(m("paused", { segment: 1 }), { type: "track-ended" });
    expect(r.model.state).toBe("interrupted");
    expect(r.effects).toEqual([journal("interrupted")]);
  });

  it("stop aus recording und paused: close-recorder, stop, finalize", () => {
    for (const s of ["recording", "paused"] as const) {
      const r = reduceSession(m(s, { segment: 1, elapsedMs: 1234 }), { type: "stop" });
      expect(r.model.state, s).toBe("finalizing");
      expect(r.model.elapsedMs, s).toBe(1234);
      expect(r.effects, s).toEqual([{ type: "close-recorder" }, journal("stop"), { type: "finalize" }]);
    }
  });

  it("stop aus interrupted schließt keinen rekorder", () => {
    const r = reduceSession(m("interrupted", { segment: 1 }), { type: "stop" });
    expect(r.model.state).toBe("finalizing");
    expect(r.effects).toEqual([journal("stop"), { type: "finalize" }]);
  });

  it("write-failed aus interrupted hat kein close-recorder", () => {
    const r = reduceSession(m("interrupted", { segment: 1 }), { type: "write-failed", reason: "gone" });
    expect(r.model.state).toBe("failed");
    expect(r.effects).toEqual([{ type: "show-error", reason: "gone" }, { type: "finalize" }]);
  });

  it("write-failed aus paused schließt den rekorder", () => {
    const r = reduceSession(m("paused", { segment: 1 }), { type: "write-failed", reason: "x" });
    expect(r.effects[0]).toEqual({ type: "close-recorder" });
  });

  it("finalized: finalizing wird done, failed bleibt failed mit fehler", () => {
    expect(reduceSession(m("finalizing", { segment: 1 }), { type: "finalized" })).toEqual({
      model: { state: "done", elapsedMs: 0, segment: 1, error: null },
      effects: [],
    });
    const f = m("failed", { error: "boom" });
    expect(reduceSession(f, { type: "finalized" })).toEqual({ model: f, effects: [] });
  });

  it("unload aus paused, interrupted und starting", () => {
    expect(reduceSession(m("paused", { segment: 1 }), { type: "unload" })).toEqual({
      model: expect.objectContaining({ state: "idle" }) as SessionModel,
      effects: [{ type: "close-recorder" }, journal("stop")],
    });
    expect(reduceSession(m("interrupted", { segment: 1 }), { type: "unload" }).effects).toEqual([journal("stop")]);
    const s = reduceSession(m("starting"), { type: "unload" });
    expect(s.model.state).toBe("idle");
    expect(s.effects).toEqual([]);
    // das später eintreffende started schließt das Handle
    expect(reduceSession(s.model, started).effects).toEqual([{ type: "close-recorder" }]);
  });

  it("stop während starting verwirft den start", () => {
    const r = reduceSession(m("starting"), { type: "stop" });
    expect(r.model.state).toBe("idle");
    expect(r.effects).toEqual([]);
  });

  it("zustandsautomat: jedes paar zustand × eingabe ist definiert", () => {
    const STATES: SessionState[] = ["idle", "starting", "recording", "paused", "interrupted", "finalizing", "done", "failed"];
    const INPUTS: SessionInput[] = [
      { type: "start" }, { type: "started", mimeType: "audio/webm" }, { type: "start-failed", reason: "x" }, { type: "pause" }, { type: "resume" },
      { type: "track-ended" }, { type: "write-failed", reason: "x" }, { type: "stop" }, { type: "finalized" }, { type: "finalize-failed", reason: "x" }, { type: "unload" },
    ];
    type Row = [SessionState, string[]];
    // Nur die Paare, die etwas bewirken; jedes andere Paar lässt das Modell (dieselbe Referenz) und die Effekte leer.
    const table: Partial<Record<SessionState, Partial<Record<SessionInput["type"], Row>>>> = {
      idle: { start: ["starting", ["open-recorder"]] },
      starting: {
        started: ["recording", ["journal-event", "journal-event"]], "start-failed": ["failed", ["show-error"]], stop: ["idle", []], unload: ["idle", []],
      },
      recording: {
        pause: ["paused", ["pause-recorder", "journal-event"]], "track-ended": ["interrupted", ["journal-event"]],
        "write-failed": ["failed", ["close-recorder", "show-error", "finalize"]], stop: ["finalizing", ["close-recorder", "journal-event", "finalize"]],
        unload: ["idle", ["close-recorder", "journal-event"]],
      },
      paused: {
        resume: ["recording", ["resume-recorder", "journal-event"]], "track-ended": ["interrupted", ["journal-event"]],
        "write-failed": ["failed", ["close-recorder", "show-error", "finalize"]], stop: ["finalizing", ["close-recorder", "journal-event", "finalize"]],
        unload: ["idle", ["close-recorder", "journal-event"]],
      },
      interrupted: {
        resume: ["starting", ["open-recorder"]], "write-failed": ["failed", ["show-error", "finalize"]],
        stop: ["finalizing", ["journal-event", "finalize"]], unload: ["idle", ["journal-event"]],
      },
      finalizing: { finalized: ["done", []], "finalize-failed": ["failed", ["show-error"]] },
      done: { start: ["starting", ["open-recorder"]] },
      failed: { start: ["starting", ["open-recorder"]] },
    };
    for (const state of STATES) {
      for (const input of INPUTS) {
        const model = m(state);
        const r = reduceSession(model, input);
        const label = `${state} × ${input.type}`;
        // Ein verirrtes `started` (kein Start läuft) schließt das übrig gebliebene Handle, ändert sonst nichts.
        const expected: Row | undefined = table[state]?.[input.type] ?? (input.type === "started" && state !== "starting" ? [state, ["close-recorder"]] : undefined);
        if (expected === undefined) {
          expect(r.model, label).toBe(model);
          expect(r.effects, label).toEqual([]);
        } else {
          expect(r.model.state, label).toBe(expected[0]);
          expect(r.effects.map((e) => e.type), label).toEqual(expected[1]);
        }
      }
    }
  });
});

describe("tick", () => {
  it("ignoriert negative und nicht-endliche werte", () => {
    const rec = m("recording", { elapsedMs: 100 });
    for (const dt of [-5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(tick(rec, dt).elapsedMs, String(dt)).toBe(100);
    }
    expect(tick(rec, 0).elapsedMs).toBe(100);
  });

  it("mutiert nicht", () => {
    const rec = Object.freeze(m("recording"));
    expect(tick(rec, 10).elapsedMs).toBe(10);
    expect(rec.elapsedMs).toBe(0);
  });

  it("finalize-failed: aus finalizing wird failed mit Fehler und show-error, sonst wirkungslos", () => {
    const r = reduceSession(m("finalizing"), { type: "finalize-failed", reason: "no-audio" });
    expect(r.model).toMatchObject({ state: "failed", error: "no-audio" });
    expect(r.effects).toEqual([{ type: "show-error", reason: "no-audio" }]);
    for (const st of ["idle", "starting", "recording", "paused", "interrupted", "done", "failed"] as const) {
      const x = reduceSession(m(st, { error: "alt" }), { type: "finalize-failed", reason: "neu" });
      expect(x.model).toEqual(m(st, { error: "alt" }));
      expect(x.effects).toEqual([]);
    }
  });

  it("stop und unload während des Fortsetzens (segment ≥ 1) sichern das erste Segment", () => {
    const stop = reduceSession(m("starting", { segment: 1, error: "x" }), { type: "stop" });
    expect(stop.model.state).toBe("finalizing");
    expect(stop.effects).toEqual([journal("stop"), { type: "finalize" }]);
    const unload = reduceSession(m("starting", { segment: 1 }), { type: "unload" });
    expect(unload.model.state).toBe("idle");
    expect(unload.effects).toEqual([journal("stop")]);
  });

  it("resume aus interrupted löscht den alten Fehler", () => {
    const r = reduceSession(m("interrupted", { segment: 1, error: "start-failed: x" }), { type: "resume" });
    expect(r.model).toMatchObject({ state: "starting", error: null });
  });
});
