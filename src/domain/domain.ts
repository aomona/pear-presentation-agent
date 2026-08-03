import { defineAiDomain, sourceReferenceSchema } from "@pear-agent/core";
import { z } from "zod";

export const PRESENTATION_DOMAIN_ID = "presentation";
export const PRESENTATION_DOMAIN_VERSION = 1;

export const presentationCompileInputSchema = z.object({
  purpose: z.string().trim().min(1).max(10_000),
  audience: z.string().trim().min(1).max(5_000),
  durationMinutes: z.number().int().min(1).max(480),
  context: z.string().trim().min(1).max(20_000).optional(),
  slideCount: z.number().int().min(1).max(200).optional(),
});

const slideSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  bullets: z.array(z.string().trim().min(1)),
  speakerNotes: z.string().trim().min(1).optional(),
  isManualEdit: z.boolean().default(false),
});

const productionTaskSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  sourceRefs: z.array(sourceReferenceSchema).min(1),
});

export const presentationNormalizedInputSchema = z
  .object({
    deckTitle: z.string().trim().min(1),
    brief: z.string().trim().min(1),
    purpose: z.string().trim().min(1),
    audience: z.string().trim().min(1),
    durationMinutes: z.number().int().min(1).max(480),
    context: z.string().trim().min(1).optional(),
    slideCount: z.number().int().min(1).max(200).optional(),
    slides: z.array(slideSchema).min(1),
    productionTasks: z.array(productionTaskSchema).min(1),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    for (const [index, slide] of value.slides.entries()) {
      if (seen.has(slide.id)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate slide id: ${slide.id}`,
          path: ["slides", index, "id"],
        });
      }
      seen.add(slide.id);
    }
  });

export type PresentationNormalizedInput = z.output<typeof presentationNormalizedInputSchema>;

const stepDataSchema = z.object({
  phase: z.enum(["brief", "outline", "drafting", "review", "rehearsal"]),
  deliverable: z.string().trim().min(1),
});

const worldStateSchema = z
  .object({
    currentPhase: z.string().optional(),
    slidesCompleted: z.number().int().nonnegative().default(0),
    totalSlides: z.number().int().nonnegative().default(0),
    notes: z.array(z.string().trim().min(1)).default([]),
  })
  .refine(({ slidesCompleted, totalSlides }) => slidesCompleted <= totalSlides, {
    message: "slidesCompleted must not exceed totalSlides",
    path: ["slidesCompleted"],
  });

const eventsSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("constraint_changed"), note: z.string().trim().min(1) }),
  z.object({
    type: z.literal("outline_updated"),
    slides: z
      .array(slideSchema.pick({ id: true, title: true }))
      .min(1)
      .superRefine((value, context) => {
        const seen = new Set<string>();
        for (const [index, slide] of value.entries()) {
          if (seen.has(slide.id)) {
            context.addIssue({
              code: "custom",
              message: `Duplicate slide id: ${slide.id}`,
              path: [index, "id"],
            });
          }
          seen.add(slide.id);
        }
      }),
  }),
  z
    .object({
      type: z.literal("progress_reported"),
      phase: z.string().min(1),
      slidesCompleted: z.number().int().nonnegative(),
      totalSlides: z.number().int().nonnegative(),
    })
    .refine(({ slidesCompleted, totalSlides }) => slidesCompleted <= totalSlides, {
      message: "slidesCompleted must not exceed totalSlides",
      path: ["slidesCompleted"],
    }),
]);

export const presentationDomain = defineAiDomain({
  id: PRESENTATION_DOMAIN_ID,
  version: PRESENTATION_DOMAIN_VERSION,
  schemas: {
    compileInput: presentationCompileInputSchema,
    normalizedInput: presentationNormalizedInputSchema,
    stepData: stepDataSchema,
    worldState: worldStateSchema,
    events: eventsSchema,
  },
  interpretation: {
    instructions:
      "ユーザーのプレゼンテーション要求を構造化されたデッキモデルに解釈してください。目的、対象者、所要時間、および任意の制約条件を抽出してください。デッキタイトル、ナラティブブリーフ、安定したIDとタイトルを持つ順序付きスライドアウトライン、およびソース出典を持つ制作タスクを生成してください。各スライドの箇条書き本体は空のままにし、スピーカーノートは省略してください。isManualEdit=trueでマークされた手動編集スライドは内容とIDを保持してください。アウトラインまたはメッセージング戦略に実質的な影響を与える曖昧性がある場合のみ、補足質問を行ってください。",
  },
  planning: {
    instructions:
      "ブリーフ作成、アウトライン作成、ドラフト作成、レビュー、リハーサルをカバーする実用的な制作DAGを構築してください。すべてのステップで人間の実行者を使用してください。アウトラインがサポートする場合は、独立したドラフト作成作業を並列化してください。すべてのステップでソース出典を引用してください。ステップは制作フェーズを表し、個別のスライドではありません。",
    objectives: [
      "次の制作フェーズを明確にする",
      "制約条件と所要時間を尊重する",
      "手動編集とソース出典を保持する",
    ],
    validatePlan(plan, _normalizedInput) {
      const issues: string[] = [];

      plan.steps.forEach((step) => {
        if (!step.sourceRefs?.length) {
          issues.push(`Step ${step.id} has no source provenance`);
        }
        if (step.executor.type !== "human") {
          issues.push(`Step ${step.id} must use a human executor`);
        }
      });

      if (plan.metadata?.domainId !== PRESENTATION_DOMAIN_ID) {
        issues.push(`Plan metadata must specify domainId: ${PRESENTATION_DOMAIN_ID}`);
      }
      if (plan.metadata?.domainVersion !== PRESENTATION_DOMAIN_VERSION) {
        issues.push(`Plan metadata must specify domainVersion: ${PRESENTATION_DOMAIN_VERSION}`);
      }

      const phases = new Set(plan.steps.map((s) => s.domainData.phase));
      const requiredPhases = ["brief", "outline", "drafting", "review", "rehearsal"] as const;
      const missingPhases = requiredPhases.filter((p) => !phases.has(p));
      if (missingPhases.length) {
        issues.push(`Missing production phases: ${missingPhases.join(", ")}`);
      }

      return {
        valid: plan.steps.length > 0 && issues.length === 0 && missingPhases.length === 0,
        issues: plan.steps.length > 0 ? issues : ["Plan must contain production steps", ...issues],
      };
    },
  },
  replanning: {
    instructions:
      "完了した作業と手動編集を保持してください。新しい事実や制約条件の影響を受けるステップのみを更新してください。手動編集されたスライドがある場合は、その内容とIDを保持してください。破壊的な変更を行う前に明示的な確認を要求してください。",
    defaultMode: "confirm",
    reconcileWorldState(_plan, worldState) {
      return worldState;
    },
  },
  realtime: {
    instructions:
      "現在の制作フェーズを簡潔に日本語でガイドしてください。低信頼度の状態変更を確認し、提案された更新によって影響を受ける可能性のある手動編集をフラグ付けしてください。",
    defaultLocale: "ja-JP",
  },
  capabilities: [],
  completionPolicy: "automatic",
});
