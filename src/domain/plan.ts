import type { ExecutionGoal, ExecutionPlan, SourceReference } from "@pear-agent/core";

import {
  PRESENTATION_DOMAIN_ID,
  PRESENTATION_DOMAIN_VERSION,
  type PresentationNormalizedInput,
} from "./domain.js";

function aggregateSourceRefs(
  tasks: Array<{ sourceRefs: SourceReference[] }>,
): SourceReference[] {
  const seen = new Set<string>();
  const refs: SourceReference[] = [];
  for (const task of tasks) {
    for (const ref of task.sourceRefs) {
      const key = ref.fragment ? `${ref.sourceId}#${ref.fragment}` : ref.sourceId;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push(ref);
      }
    }
  }
  return refs.length > 0 ? refs : [{ sourceId: "user-input" }];
}

function chunkSlides<T>(slides: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < slides.length; i += chunkSize) {
    chunks.push(slides.slice(i, i + chunkSize));
  }
  if (chunks.length === 0) chunks.push([]);
  return chunks;
}

export function buildPresentationGoal(deckTitle: string): ExecutionGoal {
  return {
    id: "finish-presentation",
    description: `完成: ${deckTitle}`,
    successCriteria: [
      {
        id: "all-phases-complete",
        description: "Every planned production phase is complete",
        evaluator: { type: "human_confirmation" },
      },
    ],
    completionPolicy: "automatic",
  };
}

export function buildPresentationPlan(
  goal: ExecutionGoal,
  input: PresentationNormalizedInput,
): ExecutionPlan<{ phase: string; deliverable: string }> {
  const sourceRefs = aggregateSourceRefs(input.productionTasks);
  const steps: ExecutionPlan<{ phase: string; deliverable: string }>["steps"] = [];

  // 1. Brief
  steps.push({
    id: "phase-brief",
    label: "ブリーフ作成",
    summary: "プレゼンテーションの目的、対象、核心メッセージを整理する",
    instructions:
      "デッキの戦略的ブリーフを作成してください。目的、対象者、核心メッセージ、期待される成果を明確に文書化してください。",
    executor: { type: "human" },
    after: [],
    requirements: [],
    estimatedDurationSeconds: 900,
    timers: [],
    sourceRefs,
    domainData: { phase: "brief", deliverable: "presentation-brief" },
  });

  // 2. Outline
  steps.push({
    id: "phase-outline",
    label: "アウトライン作成",
    summary: "スライド構成と流れを設計する",
    instructions: `ブリーフに基づき、${input.durationMinutes}分のプレゼンテーション用スライドアウトラインを作成してください。${input.slideCount ? `目標スライド数: ${input.slideCount}枚。` : ""}各スライドに安定したID、タイトル、箇条書き本体を割り当ててください。手動編集されたスライドがあればその内容を尊重してください。`,
    executor: { type: "human" },
    after: ["phase-brief"],
    requirements: [],
    estimatedDurationSeconds: 1200,
    timers: [],
    sourceRefs,
    domainData: { phase: "outline", deliverable: "slide-outline" },
  });

  // 3. Drafting — parallelized into independent chunks where the outline supports it
  const slideChunks = input.slides.length > 0 ? chunkSlides(input.slides, 5) : [];
  slideChunks.forEach((chunk, index) => {
    steps.push({
      id: `phase-draft-${index + 1}`,
      label: `ドラフト作成 ${index + 1}/${slideChunks.length}`,
      summary: `スライド内容のドラフト作成（${chunk.length}枚）`,
      instructions: `アウトラインに基づき、スライド内容をドラフト化してください。${chunk.map((s) => s.id).join(", ")}`,
      executor: { type: "human" },
      after: ["phase-outline"],
      requirements: [],
      estimatedDurationSeconds: 1800,
      timers: [],
      sourceRefs,
      domainData: { phase: "drafting", deliverable: `slide-draft-${index + 1}` },
    });
  });

  // 4. Review
  const draftStepIds = slideChunks.map((_, i) => `phase-draft-${i + 1}`);
  steps.push({
    id: "phase-review",
    label: "レビュー・推敲",
    summary: "デッキ全体の整合性、明確さ、時間配分を確認する",
    instructions:
      "すべてのドラフトスライドをレビューしてください。メッセージの整合性、視覚的明確さ、時間配分、対象者への適切性を確認し、必要に応じて修正してください。手動編集されたスライドは特に注意して扱ってください。",
    executor: { type: "human" },
    after: draftStepIds.length > 0 ? draftStepIds : ["phase-outline"],
    requirements: [],
    estimatedDurationSeconds: 1200,
    timers: [],
    sourceRefs,
    domainData: { phase: "review", deliverable: "reviewed-deck" },
  });

  // 5. Rehearsal
  steps.push({
    id: "phase-rehearsal",
    label: "リハーサル",
    summary: "発表練習と最終調整を行う",
    instructions: `${input.durationMinutes}分の時間制限内でプレゼンテーションをリハーサルしてください。発表の流れ、トランジション、スピーカーノートを確認し、最終調整を行ってください。`,
    executor: { type: "human" },
    after: ["phase-review"],
    requirements: [],
    estimatedDurationSeconds: input.durationMinutes * 60,
    timers: [],
    sourceRefs,
    domainData: { phase: "rehearsal", deliverable: "rehearsed-presentation" },
  });

  return {
    id: `presentation-${crypto.randomUUID()}`,
    version: 1,
    title: input.deckTitle,
    goal,
    metadata: { domainId: PRESENTATION_DOMAIN_ID, domainVersion: PRESENTATION_DOMAIN_VERSION },
    steps,
  };
}

