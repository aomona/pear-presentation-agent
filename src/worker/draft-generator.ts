import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";

import type { PresentationNormalizedInput } from "../domain/domain.js";

export interface PresentationDraftGenerator {
  generateDrafts(
    input: PresentationNormalizedInput,
  ): Promise<PresentationNormalizedInput["slides"]>;
}

const generatedDraftsSchema = z.object({
  drafts: z.array(
    z.object({
      id: z.string().min(1),
      bullets: z.array(z.string().trim().min(1)).min(1).max(8),
      speakerNotes: z.string().trim().min(1),
    }),
  ),
});

export function createGeminiPresentationDraftGenerator(
  model: LanguageModel,
): PresentationDraftGenerator {
  return {
    async generateDrafts(input) {
      const result = await generateText({
        model,
        output: Output.object({ schema: generatedDraftsSchema }),
        system:
          "あなたはプレゼンテーション編集者です。確定済みアウトラインのタイトル、順序、IDを変更せず、各スライドに簡潔な箇条書きと発表者ノートを作成してください。箇条書きは一項目一文、発表者ノートは指定時間と対象者に合わせてください。",
        prompt: JSON.stringify({
          purpose: input.purpose,
          audience: input.audience,
          durationMinutes: input.durationMinutes,
          context: input.context,
          brief: input.brief,
          slides: input.slides.map(({ id, title }) => ({ id, title })),
        }),
      });

      const output = generatedDraftsSchema.parse(result.output);
      const draftsById = new Map(output.drafts.map((draft) => [draft.id, draft]));
      const expectedIds = new Set(input.slides.map((slide) => slide.id));
      if (
        draftsById.size !== input.slides.length ||
        output.drafts.some((draft) => !expectedIds.has(draft.id))
      ) {
        throw new Error("Generated drafts do not match the confirmed outline");
      }

      return input.slides.map((slide) => {
        const draft = draftsById.get(slide.id);
        if (!draft) throw new Error(`Missing generated draft for slide ${slide.id}`);
        return {
          ...slide,
          bullets: draft.bullets,
          speakerNotes: draft.speakerNotes,
          isManualEdit: false,
        };
      });
    },
  };
}
