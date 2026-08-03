import { describe, expect, it } from "vitest";

import { presentationDomain, presentationNormalizedInputSchema } from "../src/domain/domain";
import { buildPresentationGoal, buildPresentationPlan } from "../src/domain/plan";

const sourceRefs = [{ sourceId: "brief-source" }];
const productionTasks = [
  { title: "制作", description: "プレゼンテーションを制作する", sourceRefs },
];

const baseInput = {
  deckTitle: "PEAR Runtime",
  brief: "PEAR Runtimeの実行ループを紹介する",
  purpose: "Runtimeの価値を説明する",
  audience: "開発者",
  durationMinutes: 10,
  slides: [{ id: "slide-1", title: "概要", bullets: [], isManualEdit: false }],
  productionTasks,
};

describe("presentation AI domain", () => {
  it("rejects an empty deck and duplicate stable slide IDs", () => {
    expect(presentationNormalizedInputSchema.safeParse({ ...baseInput, slides: [] }).success).toBe(
      false,
    );
    expect(
      presentationNormalizedInputSchema.safeParse({
        ...baseInput,
        slides: [
          ...baseInput.slides,
          { id: "slide-1", title: "重複", bullets: [], isManualEdit: false },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects progress that exceeds the deck total", () => {
    expect(
      presentationDomain.schemas.events.safeParse({
        type: "progress_reported",
        phase: "drafting",
        slidesCompleted: 3,
        totalSlides: 2,
      }).success,
    ).toBe(false);
    expect(
      presentationDomain.schemas.worldState.safeParse({
        slidesCompleted: 3,
        totalSlides: 2,
        notes: [],
      }).success,
    ).toBe(false);
  });

  it("builds parallel drafting chunks followed by review and rehearsal", async () => {
    const input = presentationNormalizedInputSchema.parse({
      ...baseInput,
      slides: Array.from({ length: 6 }, (_, index) => ({
        id: `slide-${index + 1}`,
        title: `スライド ${index + 1}`,
        bullets: [],
        isManualEdit: false,
      })),
    });
    const plan = buildPresentationPlan(buildPresentationGoal(input.deckTitle), input);
    const firstDraft = plan.steps.find(({ id }) => id === "phase-draft-1");
    const secondDraft = plan.steps.find(({ id }) => id === "phase-draft-2");
    const review = plan.steps.find(({ id }) => id === "phase-review");
    const rehearsal = plan.steps.find(({ id }) => id === "phase-rehearsal");

    expect(firstDraft?.after).toEqual(["phase-outline"]);
    expect(secondDraft?.after).toEqual(["phase-outline"]);
    expect(review?.after).toEqual(["phase-draft-1", "phase-draft-2"]);
    expect(rehearsal?.after).toEqual(["phase-review"]);

    const result = await presentationDomain.planning.validatePlan(plan, input);
    expect(result).toEqual({ valid: true, issues: [] });
  });

  it("rejects plans with no production steps", async () => {
    const input = presentationNormalizedInputSchema.parse(baseInput);
    const result = await presentationDomain.planning.validatePlan(
      {
        id: "plan",
        version: 1,
        goal: {
          id: "goal",
          description: "Ship",
          successCriteria: [],
          completionPolicy: "automatic",
        },
        steps: [],
        metadata: { domainId: "presentation", domainVersion: 1 },
      },
      input,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain("Plan must contain production steps");
  });
});
