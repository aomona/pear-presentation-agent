import { useQuery } from "@tanstack/react-query";
import { executionGoalSchema } from "@pear-agent/core";
import { PEAR_CONTEXT_HEADER, useExecutionSession, usePearContext } from "@pear-agent/react";
import { useEffect, useRef, useState } from "react";

import {
  presentationNormalizedInputSchema,
  type PresentationNormalizedInput,
} from "../../domain/domain";
import { buildPresentationPlan } from "../../domain/plan";
import { getPearContext, pearConfig } from "../../pear.config";
import { links } from "../navigation";

type Slide = PresentationNormalizedInput["slides"][number];

export function PlanPage({ planId }: { planId: string }) {
  const { client } = usePearContext();
  const session = useExecutionSession();
  const artifact = useQuery({
    queryKey: ["plan", planId],
    queryFn: () => client.getPlan(planId),
  });
  const [deck, setDeck] = useState<PresentationNormalizedInput | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [starting, setStarting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draggedId = useRef<string | null>(null);
  const saveGeneration = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (!artifact.data?.normalizedInput || deck) return;
    const parsed = presentationNormalizedInputSchema.safeParse(artifact.data.normalizedInput);
    if (parsed.success) {
      setDeck(parsed.data);
      setSelectedId(parsed.data.slides[0]?.id ?? null);
    } else {
      setError("アウトラインを読み込めませんでした。ブリーフから作り直してください。");
    }
  }, [artifact.data, deck]);

  useEffect(() => {
    if (!dirty || !deck) return;
    const generation = ++saveGeneration.current;
    const snapshot = deck;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      saveQueue.current = saveQueue.current
        .catch(() => undefined)
        .then(() =>
          client.updatePlan(planId, {
            normalizedInput: snapshot,
            summary: "アウトラインを編集",
          }),
        )
        .then(() => {
          if (generation !== saveGeneration.current) return;
          setDirty(false);
          setSaveState("saved");
        })
        .catch((caught: unknown) => {
          if (generation !== saveGeneration.current) return;
          setSaveState("error");
          setError(caught instanceof Error ? caught.message : String(caught));
        });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [client, deck, dirty, planId]);

  function updateDeck(
    updater: (current: PresentationNormalizedInput) => PresentationNormalizedInput,
  ) {
    setDeck((current) => (current ? updater(current) : current));
    setDirty(true);
  }

  function updateSlide(id: string, patch: Partial<Slide>) {
    updateDeck((current) => ({
      ...current,
      slides: current.slides.map((slide) =>
        slide.id === id ? { ...slide, ...patch, isManualEdit: true } : slide,
      ),
    }));
  }

  function addSlide() {
    const slide: Slide = {
      id: crypto.randomUUID(),
      title: "タイトルを入力",
      bullets: [],
      isManualEdit: true,
    };
    updateDeck((current) => ({ ...current, slides: [...current.slides, slide] }));
    setSelectedId(slide.id);
  }

  function removeSlide(id: string) {
    updateDeck((current) => ({
      ...current,
      slides: current.slides.filter((slide) => slide.id !== id),
    }));
    setSelectedId((current) => (current === id ? null : current));
  }

  function moveSlide(id: string, offset: number) {
    updateDeck((current) => {
      const from = current.slides.findIndex((slide) => slide.id === id);
      const to = Math.max(0, Math.min(from + offset, current.slides.length - 1));
      if (from < 0 || from === to) return current;
      const slides = [...current.slides];
      const [slide] = slides.splice(from, 1);
      if (!slide) return current;
      slides.splice(to, 0, slide);
      return { ...current, slides };
    });
  }

  function dropBefore(targetId: string) {
    const sourceId = draggedId.current;
    if (!sourceId || sourceId === targetId) return;
    updateDeck((current) => {
      const slides = [...current.slides];
      const from = slides.findIndex((slide) => slide.id === sourceId);
      const to = slides.findIndex((slide) => slide.id === targetId);
      const [slide] = slides.splice(from, 1);
      if (!slide || from < 0 || to < 0) return current;
      slides.splice(from < to ? to - 1 : to, 0, slide);
      return { ...current, slides };
    });
    draggedId.current = null;
  }

  async function generateDrafts() {
    if (!deck) return;
    setGenerating(true);
    setError(null);
    try {
      const response = await fetch(`${pearConfig.apiBaseUrl}/presentation/drafts`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [PEAR_CONTEXT_HEADER]: JSON.stringify(getPearContext()),
        },
        body: JSON.stringify(deck),
      });
      const body = (await response.json()) as {
        slides?: PresentationNormalizedInput["slides"];
        error?: string;
      };
      if (!response.ok || !body.slides)
        throw new Error(body.error ?? "本文ドラフトを生成できませんでした");
      const next = presentationNormalizedInputSchema.parse({ ...deck, slides: body.slides });
      setDeck(next);
      setDirty(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setGenerating(false);
    }
  }

  async function startExecution() {
    if (!artifact.data || !deck || deck.slides.length === 0) return;
    setStarting(true);
    setError(null);
    try {
      const plan = buildPresentationPlan(executionGoalSchema.parse(artifact.data.goal), deck);
      await client.updatePlan(planId, {
        status: "ready",
        normalizedInput: deck,
        plan,
        summary: "アウトラインを確定",
      });
      const created = await session.create({
        domainId: artifact.data.domainId,
        actorIds: [pearConfig.actorId],
        planArtifactId: planId,
      });
      await session.startSession();
      window.location.hash = links.execute(created.sessionId).slice(1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setStarting(false);
    }
  }

  if (artifact.isLoading) return <div className="panel muted">アウトラインを読み込み中…</div>;
  if (artifact.isError) return <div className="panel error-message">{artifact.error.message}</div>;
  if (!deck)
    return <div className="panel error-message">{error ?? "アウトラインがありません。"}</div>;

  const selected = deck.slides.find((slide) => slide.id === selectedId) ?? deck.slides[0];

  return (
    <section className="page-stack outline-page">
      <div className="page-heading compact-heading">
        <div>
          <p className="eyebrow">Outline review</p>
          <h1>{deck.deckTitle}</h1>
          <p>構成を確定してから本文ドラフトを生成します。</p>
        </div>
        <span className={`save-status is-${saveState}`} role="status">
          {saveState === "saving"
            ? "保存中…"
            : saveState === "saved"
              ? "保存済み"
              : saveState === "error"
                ? "保存に失敗しました"
                : ""}
        </span>
      </div>

      <div className="outline-workspace">
        <ol className="outline-list" aria-label="スライド構成">
          {deck.slides.map((slide, index) => (
            <li
              key={slide.id}
              draggable
              onDragStart={() => {
                draggedId.current = slide.id;
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => dropBefore(slide.id)}
              className={slide.id === selected?.id ? "is-selected" : ""}
            >
              <button
                type="button"
                className="outline-select"
                onClick={() => setSelectedId(slide.id)}
              >
                <span className="slide-index">{String(index + 1).padStart(2, "0")}</span>
                <span>{slide.title}</span>
              </button>
              <div className="mini-actions">
                <button
                  type="button"
                  aria-label="上へ移動"
                  disabled={index === 0}
                  onClick={() => moveSlide(slide.id, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="下へ移動"
                  disabled={index === deck.slides.length - 1}
                  onClick={() => moveSlide(slide.id, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="danger-text"
                  aria-label="削除"
                  onClick={() => removeSlide(slide.id)}
                >
                  削除
                </button>
              </div>
            </li>
          ))}
          <li>
            <button type="button" className="add-slide-button" onClick={addSlide}>
              ＋ スライドを追加
            </button>
          </li>
        </ol>

        {selected ? (
          <div className="panel form-stack outline-editor">
            <label htmlFor="outline-title">スライドタイトル</label>
            <input
              id="outline-title"
              value={selected.title}
              onChange={(event) => updateSlide(selected.id, { title: event.target.value })}
            />
            <p className="muted">
              本文と発表者ノートは、構成確定後にAIで生成するか、制作画面で手動入力できます。
            </p>
          </div>
        ) : (
          <div className="panel empty-state">
            スライドがありません。「スライドを追加」で作成してください。
          </div>
        )}
      </div>

      {error && (
        <div className="panel error-message" role="alert">
          {error}
        </div>
      )}
      <div className="button-row end">
        <a className="button secondary" href={links.input(planId)}>
          ブリーフへ戻る
        </a>
        <button
          type="button"
          className="secondary-button"
          disabled={generating || deck.slides.length === 0}
          onClick={() => void generateDrafts()}
        >
          {generating ? "本文を生成中…" : "本文ドラフトを生成"}
        </button>
        <button
          type="button"
          disabled={starting || deck.slides.length === 0}
          onClick={() => void startExecution()}
        >
          {starting ? "制作を開始中…" : "構成を確定して制作へ"}
        </button>
      </div>
    </section>
  );
}
