import { executionGoalSchema } from "@pear-agent/core";
import { usePearContext, usePlanCompiler } from "@pear-agent/react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  presentationCompileInputSchema,
  presentationNormalizedInputSchema,
} from "../../domain/domain";
import { buildPresentationPlan } from "../../domain/plan";
import { links } from "../navigation";

const DEFAULT_TASKS = [
  ["ブリーフ作成", "目的、対象者、核心メッセージを整理する"],
  ["アウトライン作成", "発表時間に収まるスライド構成を設計する"],
  ["ドラフト作成", "各スライドの本文とノートを作成する"],
  ["レビュー", "一貫性、明確さ、時間配分を確認する"],
  ["リハーサル", "発表を通して最終調整する"],
] as const;

export function InputPage({ planId }: { planId: string }) {
  const { client } = usePearContext();
  const compiler = usePlanCompiler(planId);
  const [purpose, setPurpose] = useState("PEAR Runtimeの価値を紹介する");
  const [audience, setAudience] = useState("実行支援アプリを開発するエンジニア");
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [context, setContext] = useState("Plan → Execute → Assess → Replan の流れを具体例で示す");
  const [slideCount, setSlideCount] = useState<string>("8");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [manualCreating, setManualCreating] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const sourceAdded = useRef(false);
  const clarification = compiler.result?.clarification;

  useEffect(() => setAnswers({}), [clarification?.id]);

  const compileInput = useMemo(
    () =>
      presentationCompileInputSchema.safeParse({
        purpose,
        audience,
        durationMinutes,
        context: context.trim() || undefined,
        slideCount: slideCount.trim() ? Number(slideCount) : undefined,
      }),
    [audience, context, durationMinutes, purpose, slideCount],
  );

  async function ensureBriefSource() {
    if (sourceAdded.current) return;
    await compiler.addTextSource({
      label: "Presentation brief",
      content: JSON.stringify(compileInput.success ? compileInput.data : {}),
      mediaType: "application/json",
    });
    sourceAdded.current = true;
  }

  async function compile() {
    if (!compileInput.success) return;
    await ensureBriefSource();
    const result = await compiler.compile(compileInput.data);
    if (result.artifact) window.location.hash = links.plan(planId).slice(1);
  }

  async function continueCompile() {
    if (!clarification || !compileInput.success) return;
    const result = await compiler.answerAndCompile(clarification.id, answers, compileInput.data);
    if (result.artifact) window.location.hash = links.plan(planId).slice(1);
  }

  async function createManually() {
    if (!compileInput.success) return;
    setManualCreating(true);
    setManualError(null);
    try {
      const artifact = await client.getPlan(planId);
      const sourceRefs = [{ sourceId: "user-input" }];
      const normalized = presentationNormalizedInputSchema.parse({
        deckTitle: artifact.title ?? "新しいプレゼンテーション",
        brief: [compileInput.data.purpose, compileInput.data.context].filter(Boolean).join(" — "),
        ...compileInput.data,
        slides: [
          {
            id: crypto.randomUUID(),
            title: "タイトルを入力",
            bullets: [],
            isManualEdit: true,
          },
        ],
        productionTasks: DEFAULT_TASKS.map(([title, description]) => ({
          title,
          description,
          sourceRefs,
        })),
      });
      const plan = buildPresentationPlan(executionGoalSchema.parse(artifact.goal), normalized);
      await client.updatePlan(planId, {
        normalizedInput: normalized,
        plan,
        summary: "手動作成用のアウトラインを開始",
      });
      window.location.hash = links.plan(planId).slice(1);
    } catch (caught) {
      setManualError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setManualCreating(false);
    }
  }

  return (
    <section className="page-stack brief-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Brief</p>
          <h1>誰に、何を、何分で伝えますか？</h1>
          <p>入力内容からアウトラインと制作計画を作成します。本文は構成確認後に生成します。</p>
        </div>
      </div>

      <div className="panel form-stack">
        <label htmlFor="purpose">目的</label>
        <textarea
          id="purpose"
          value={purpose}
          onChange={(event) => setPurpose(event.target.value)}
          rows={3}
        />
        <label htmlFor="audience">対象者</label>
        <input
          id="audience"
          value={audience}
          onChange={(event) => setAudience(event.target.value)}
        />
        <div className="form-grid two-columns">
          <label>
            発表時間（分）
            <input
              type="number"
              min={1}
              max={480}
              value={durationMinutes}
              onChange={(event) => setDurationMinutes(Number(event.target.value))}
            />
          </label>
          <label>
            スライド枚数（任意）
            <input
              type="number"
              min={1}
              max={200}
              value={slideCount}
              onChange={(event) => setSlideCount(event.target.value)}
              placeholder="自動"
            />
          </label>
        </div>
        <label htmlFor="context">補足</label>
        <textarea
          id="context"
          value={context}
          onChange={(event) => setContext(event.target.value)}
          rows={4}
        />
        {!compileInput.success && (
          <p className="error-message" role="alert">
            目的・対象者・時間を確認してください。
          </p>
        )}
      </div>

      {clarification && (
        <div className="panel form-stack" aria-live="polite">
          <h2>構成を決めるために確認してください</h2>
          {clarification.questions.map((item) => (
            <label key={item.id}>
              {item.question}
              <textarea
                value={answers[item.id] ?? ""}
                onChange={(event) =>
                  setAnswers((current) => ({ ...current, [item.id]: event.target.value }))
                }
              />
            </label>
          ))}
          <button
            type="button"
            disabled={
              compiler.status === "loading" ||
              clarification.questions.some((item) => !(answers[item.id] ?? "").trim())
            }
            onClick={() => void continueCompile()}
          >
            回答して続ける
          </button>
        </div>
      )}

      {(compiler.error || manualError) && (
        <div className="panel error-message" role="alert">
          <strong>AIでの作成を完了できませんでした。</strong>
          <p>{compiler.error?.message ?? manualError}</p>
          <p>APIキーが未設定でも、手動での作成は引き続き利用できます。</p>
        </div>
      )}

      <div className="button-row end">
        <a className="button secondary" href={links.plans()}>
          一覧へ戻る
        </a>
        <button
          type="button"
          className="secondary-button"
          disabled={!compileInput.success || manualCreating}
          onClick={() => void createManually()}
        >
          {manualCreating ? "準備中…" : "手動で作成"}
        </button>
        <button
          type="button"
          disabled={!compileInput.success || compiler.status === "loading"}
          onClick={() => void compile()}
        >
          {compiler.status === "loading" ? "アウトラインを作成中…" : "AIでアウトラインを作成"}
        </button>
      </div>
    </section>
  );
}
