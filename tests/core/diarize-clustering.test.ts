import { describe, expect, it } from "vitest";
import { PYANNOTE_31_CLUSTERING } from "../../src/vendor/code-kit/diarization";
import { clusteringFor, SHORT_CLUSTER_BELOW, SHORT_MIN_CLUSTER_SIZE } from "../../src/core/diarize-clustering";

describe("clusteringFor", () => {
  it("wenige Einbettungen (60 s ≙ 24): kleinere Mindestgröße, Schwelle bleibt", () => {
    expect(clusteringFor(PYANNOTE_31_CLUSTERING, 24)).toEqual({ ...PYANNOTE_31_CLUSTERING, minClusterSize: SHORT_MIN_CLUSTER_SIZE });
  });
  it("ab der Grenze bleibt die Vorgabe (lange Aufnahmen sind mit 12 gemessen)", () => {
    expect(clusteringFor(PYANNOTE_31_CLUSTERING, SHORT_CLUSTER_BELOW)).toBe(PYANNOTE_31_CLUSTERING);
    expect(clusteringFor(PYANNOTE_31_CLUSTERING, SHORT_CLUSTER_BELOW - 1).minClusterSize).toBe(SHORT_MIN_CLUSTER_SIZE);
  });
  it("hebt nie an: eine kleinere Vorgabe bleibt, numSpeakers bleibt erhalten", () => {
    const klein = { threshold: 0.7, minClusterSize: 3 };
    expect(clusteringFor(klein, 10)).toBe(klein);
    expect(clusteringFor({ ...PYANNOTE_31_CLUSTERING, numSpeakers: 2 }, 10).numSpeakers).toBe(2);
  });
});
