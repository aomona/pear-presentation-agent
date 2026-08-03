import { describe, expect, it } from "vitest";

import { presentationDomain } from "../src/domain/domain";

describe("presentation AI domain", () => {
  it("keeps deterministic validation around AI plans", async () => {
    const result = await presentationDomain.planning.validatePlan(
      {
        id: "plan",
        version: 1,
        goal: { id: "goal", description: "Ship", successCriteria: [], completionPolicy: "automatic" },
        steps: [],
        metadata: { domainId: "presentation", domainVersion: 1 },
      },
      {
        deckTitle: "Test Deck",
        brief: "Test brief",
        purpose: "Test purpose",
        audience: "Test audience",
        durationMinutes: 10,
        slides: [],
        productionTasks: [
          { title: "Task", description: "Desc", sourceRefs: [{ sourceId: "src" }] },
        ],
      },
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain("Plan must contain production steps");
  });
});
