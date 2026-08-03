import type { PlanChange } from "@pear-agent/core";
import {
  PearClientError,
  useExecutionSession,
  usePearContext,
  useRuntimeSnapshot,
} from "@pear-agent/react";
import { useEffect, useRef, useState } from "react";

import type { PresentationNormalizedInput } from "../../domain/domain";
import { links } from "../navigation";
import { usePresentationDeck } from "./presentation-session";

type Deck = PresentationNormalizedInput;
type Slide = Deck["slides"][number];
type SaveState = "idle" | "saving" | "saved" | "error";
type UndoState = { slide: Slide; index: number } | null;

function phaseOf(step: { domainData?: unknown }) {
  const value = step.domainData as { phase?: unknown } | undefined;
  return typeof value?.phase === "string" ? value.phase : "";
}

export function ExecutionEditorPage({ sessionId }: { sessionId: string }) {
  const { client } = usePearContext();
  const runtime = useRuntimeSnapshot(sessionId);
  const actions = useExecutionSession(sessionId);
  const storedDeck = usePresentationDeck(sessionId);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [outlineDirty, setOutlineDirty] = useState(false);
  const [constraintDirty, setConstraintDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [undo, setUndo] = useState<UndoState>(null);
  const [confirmStepId, setConfirmStepId] = useState<string | null>(null);
  const [planChange, setPlanChange] = useState<PlanChange | null>(null);
  const [replanning, setReplanning] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bulletDraft, setBulletDraft] = useState<string | null>(null);
  const [eventSyncFailed, setEventSyncFailed] = useState(false);
  const draggedId = useRef<string | null>(null);
  const undoTimer = useRef<number | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const saveGeneration = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const restoreDeletedRef = useRef<() => void>(() => undefined);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!storedDeck.data || deck) return;
    setDeck(storedDeck.data);
    setSelectedId(storedDeck.data.slides[0]?.id ?? null);
  }, [deck, storedDeck.data]);
  useEffect(() => setBulletDraft(null), [selectedId]);

  useEffect(() => {
    if (!dirty || !deck) return;
    const generation = ++saveGeneration.current;
    const snapshot = deck;
    const reportOutline = outlineDirty;
    const reportConstraint = constraintDirty;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      saveQueue.current = saveQueue.current
        .catch(() => undefined)
        .then(async () => {
          await client.putNormalizedInput(sessionId, snapshot);
          try {
            if (reportOutline && snapshot.slides.length > 0) {
              await client.reportDomainEvent(sessionId, {
                domainType: "outline_updated",
                payload: { slides: snapshot.slides.map(({ id, title }) => ({ id, title })) },
              });
            }
            if (reportConstraint) {
              await client.reportDomainEvent(sessionId, {
                domainType: "constraint_changed",
                payload: {
                  note: `目的: ${snapshot.purpose}; 対象者: ${snapshot.audience}; 時間: ${snapshot.durationMinutes}分`,
                },
              });
            }
            return null;
          } catch (caught) {
            return caught instanceof Error ? caught.message : String(caught);
          }
        })
        .then((eventError) => {
          if (generation !== saveGeneration.current) return;
          setDirty(false);
          setSaveState("saved");
          setSavedAt(new Date());
          if (eventError) {
            setEventSyncFailed(true);
            setError(`保存は完了しましたが、制作イベントを記録できませんでした: ${eventError}`);
          } else {
            setOutlineDirty(false);
            setConstraintDirty(false);
            setEventSyncFailed(false);
            setError(null);
          }
        })
        .catch((caught: unknown) => {
          if (generation !== saveGeneration.current) return;
          setSaveState("error");
          setError(caught instanceof Error ? caught.message : String(caught));
        });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [client, constraintDirty, deck, dirty, outlineDirty, sessionId]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const isTextEditing = Boolean(
        target?.closest('input, textarea, select, [contenteditable="true"]'),
      );
      if (!isTextEditing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        restoreDeletedRef.current();
      }
      if (event.key === "Escape") {
        setDrawerOpen(false);
        setConfirmStepId(null);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  useEffect(() => {
    if (!drawerOpen || !drawerRef.current) return;
    const panel = drawerRef.current;
    panel.querySelector<HTMLElement>("button, a[href], input")?.focus();
    function trap(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled)",
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    panel.addEventListener("keydown", trap);
    return () => {
      panel.removeEventListener("keydown", trap);
      drawerTriggerRef.current?.focus();
    };
  }, [drawerOpen]);

  function mutateDeck(
    updater: (current: Deck) => Deck,
    options: { outline?: boolean; constraint?: boolean } = {},
  ) {
    setDeck((current) => (current ? updater(current) : current));
    setDirty(true);
    if (options.outline) setOutlineDirty(true);
    if (options.constraint) setConstraintDirty(true);
  }

  function updateSlide(id: string, patch: Partial<Slide>, outline = false) {
    mutateDeck(
      (current) => ({
        ...current,
        slides: current.slides.map((slide) =>
          slide.id === id ? { ...slide, ...patch, isManualEdit: true } : slide,
        ),
      }),
      { outline },
    );
  }

  function addSlide() {
    const slide: Slide = {
      id: crypto.randomUUID(),
      title: "タイトルを入力",
      bullets: [],
      isManualEdit: true,
    };
    mutateDeck((current) => ({ ...current, slides: [...current.slides, slide] }), {
      outline: true,
    });
    setSelectedId(slide.id);
    setAnnouncement(`スライド ${deck ? deck.slides.length + 1 : 1} を追加しました`);
  }

  function deleteSlide(id: string) {
    if (!deck) return;
    if (deck.slides.length <= 1) {
      setError("プレゼンテーションには1枚以上のスライドが必要です。");
      return;
    }
    const index = deck.slides.findIndex((slide) => slide.id === id);
    const slide = deck.slides[index];
    if (!slide) return;
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setUndo({ slide, index });
    mutateDeck(
      (current) => ({ ...current, slides: current.slides.filter((item) => item.id !== id) }),
      { outline: true },
    );
    const next = deck.slides[index + 1] ?? deck.slides[index - 1];
    setSelectedId(next?.id ?? null);
    setAnnouncement(`スライド ${index + 1} を削除しました`);
    undoTimer.current = window.setTimeout(() => setUndo(null), 8_000);
  }

  function restoreDeleted() {
    if (!undo) return;
    mutateDeck(
      (current) => {
        const slides = [...current.slides];
        slides.splice(Math.min(undo.index, slides.length), 0, undo.slide);
        return { ...current, slides };
      },
      { outline: true },
    );
    setSelectedId(undo.slide.id);
    setUndo(null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setAnnouncement("削除したスライドを元に戻しました");
  }
  restoreDeletedRef.current = restoreDeleted;

  function moveSlide(id: string, offset: number) {
    if (!deck) return;
    const from = deck.slides.findIndex((slide) => slide.id === id);
    const to = Math.max(0, Math.min(from + offset, deck.slides.length - 1));
    if (from < 0 || from === to) return;
    const slides = [...deck.slides];
    const [slide] = slides.splice(from, 1);
    if (!slide) return;
    slides.splice(to, 0, slide);
    mutateDeck((current) => ({ ...current, slides }), { outline: true });
    setAnnouncement(`スライド ${from + 1} を ${to + 1} 番目に移動しました`);
  }

  function dropBefore(targetId: string) {
    const sourceId = draggedId.current;
    if (!sourceId || !deck) return;
    const from = deck.slides.findIndex((slide) => slide.id === sourceId);
    const target = deck.slides.findIndex((slide) => slide.id === targetId);
    if (from < 0 || target < 0 || from === target) return;
    moveSlide(sourceId, target - from);
    draggedId.current = null;
  }

  async function updateStep(stepId: string, status: string) {
    if (!deck) return;
    try {
      if (status === "ready" || status === "paused") {
        await actions.startStep({ stepId });
      } else if (status === "active") {
        await actions.completeStep({ stepId });
        const step = runtime.snapshot?.plan.steps.find((item) => item.id === stepId);
        await client.reportDomainEvent(sessionId, {
          domainType: "progress_reported",
          payload: {
            phase: step ? phaseOf(step) : "production",
            slidesCompleted: deck.slides.filter((slide) => slide.isManualEdit).length,
            totalSlides: deck.slides.length,
          },
        });
      }
      setConfirmStepId(null);
      await runtime.refetch();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function requestReplan() {
    setReplanning(true);
    setError(null);
    try {
      const result = await client.requestReplan(sessionId, "confirm");
      if (result.kind === "not_needed") {
        setAnnouncement("現在の計画に変更は不要です");
      } else {
        setPlanChange(result.planChange);
        setAnnouncement("リプランの変更を確認してください");
      }
    } catch (caught) {
      if (caught instanceof PearClientError && caught.status === 422) {
        setError(
          "再計画にはGEMINI_API_KEYの設定が必要です。スライド編集と発表は引き続き利用できます。",
        );
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setReplanning(false);
    }
  }

  async function applyPlanChange() {
    if (!planChange) return;
    try {
      await client.confirmPlanPatch(sessionId, planChange.patch.id);
      setPlanChange(null);
      setAnnouncement("リプランを適用しました");
      await runtime.refetch();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  const selected = deck?.slides.find((slide) => slide.id === selectedId) ?? deck?.slides[0];
  const snapshot = runtime.snapshot;
  const completed = snapshot
    ? Object.values(snapshot.stepStates).filter(({ status }) => status === "completed").length
    : 0;
  const allComplete = Boolean(snapshot && completed === snapshot.plan.steps.length);
  const selectedDraftStep =
    selected && deck
      ? `phase-draft-${Math.floor(deck.slides.findIndex((slide) => slide.id === selected.id) / 5) + 1}`
      : null;
  const statusText =
    saveState === "saving"
      ? "保存中…"
      : saveState === "saved" && savedAt
        ? `保存済み ${savedAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`
        : saveState === "error"
          ? "保存に失敗しました"
          : "";

  if (storedDeck.isError || runtime.error) {
    return (
      <div className="panel error-message">
        {storedDeck.error?.message ?? runtime.error?.message}
      </div>
    );
  }
  if (storedDeck.isLoading || runtime.status === "loading" || !snapshot) {
    return <div className="panel muted">制作セッションを読み込み中…</div>;
  }
  if (!deck) return <div className="panel error-message">デッキを読み込めませんでした。</div>;

  return (
    <section className="editor-shell">
      <header className="editor-header">
        <a className="brand compact-brand" href={links.plans()}>
          PEAR Presentation
        </a>
        <div className="editor-title">
          <strong>{deck.deckTitle}</strong>
          <span>
            {completed} / {snapshot.plan.steps.length} ステップ完了
          </span>
        </div>
        <div className="editor-header-actions">
          <span className={`save-status is-${saveState}`} role="status">
            {statusText}
          </span>
          {saveState === "error" && (
            <button type="button" className="text-button" onClick={() => setDirty(true)}>
              再試行
            </button>
          )}
          {eventSyncFailed && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setEventSyncFailed(false);
                setDirty(true);
              }}
            >
              イベントを再送
            </button>
          )}
          <button
            ref={drawerTriggerRef}
            type="button"
            className="secondary-button pear-drawer-toggle"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            制作ステップ
          </button>
          <a className="button secondary" href={links.presenter(sessionId)}>
            発表を開始
          </a>
        </div>
      </header>

      <div className="desktop-required">
        この編集画面は1024px以上のデスクトップで利用してください。
      </div>
      <div className="editor-workspace">
        <aside className="thumbnail-rail" aria-label="スライド">
          <div className="column-heading">
            <span>スライド</span>
            <button type="button" onClick={addSlide}>
              ＋ 追加
            </button>
          </div>
          {undo && (
            <div className="undo-bar" role="status">
              スライドを削除しました{" "}
              <button type="button" onClick={restoreDeleted}>
                元に戻す
              </button>
            </div>
          )}
          {deck.slides.length === 0 && (
            <div className="empty-state">
              スライドがありません。
              <button type="button" onClick={addSlide}>
                スライドを追加
              </button>
            </div>
          )}
          <ol className="thumbnail-list">
            {deck.slides.map((slide, index) => {
              const chip = `D${Math.floor(index / 5) + 1}`;
              const stepStatus =
                snapshot.stepStates[`phase-draft-${Math.floor(index / 5) + 1}`]?.status;
              return (
                <li
                  key={slide.id}
                  className={slide.id === selected?.id ? "is-selected" : ""}
                  draggable
                  onDragStart={() => {
                    draggedId.current = slide.id;
                  }}
                  onDragEnd={() => {
                    draggedId.current = null;
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => dropBefore(slide.id)}
                >
                  <button
                    type="button"
                    className="thumbnail-card"
                    onClick={() => setSelectedId(slide.id)}
                    onKeyDown={(event) => {
                      if (event.ctrlKey && event.key === "ArrowUp") {
                        event.preventDefault();
                        moveSlide(slide.id, -1);
                      }
                      if (event.ctrlKey && event.key === "ArrowDown") {
                        event.preventDefault();
                        moveSlide(slide.id, 1);
                      }
                      if (event.key === "Delete") {
                        event.preventDefault();
                        deleteSlide(slide.id);
                      }
                    }}
                  >
                    <span className={`step-chip is-${stepStatus ?? "blocked"}`}>
                      {stepStatus === "completed" ? "✓" : chip}
                    </span>
                    <span className="thumbnail-title">{slide.title}</span>
                    <span className="slide-index">{String(index + 1).padStart(2, "0")}</span>
                  </button>
                  <div className="thumbnail-actions">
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
                      aria-label={`スライド ${index + 1} を削除`}
                      disabled={deck.slides.length <= 1}
                      onClick={() => deleteSlide(slide.id)}
                    >
                      削除
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>

        <main className="slide-editor">
          {selected ? (
            <>
              <article className="slide-canvas">
                <input
                  className="canvas-title"
                  aria-label="スライドタイトル"
                  value={selected.title}
                  onChange={(event) =>
                    updateSlide(selected.id, { title: event.target.value }, true)
                  }
                  onBlur={(event) => {
                    if (!event.target.value.trim()) {
                      updateSlide(selected.id, { title: "タイトルを入力" }, true);
                    }
                  }}
                />
                <textarea
                  className="canvas-body"
                  aria-label="箇条書き。1行に1項目"
                  value={bulletDraft ?? selected.bullets.join("\n")}
                  onChange={(event) => setBulletDraft(event.target.value)}
                  onBlur={() => {
                    if (bulletDraft === null) return;
                    updateSlide(selected.id, {
                      bullets: bulletDraft
                        .split("\n")
                        .map((item) => item.trim())
                        .filter(Boolean),
                    });
                    setBulletDraft(null);
                  }}
                  placeholder="1行に1つ、要点を入力"
                />
              </article>
              <label className="speaker-notes">
                発表者ノート
                <textarea
                  value={selected.speakerNotes ?? ""}
                  onChange={(event) =>
                    updateSlide(selected.id, { speakerNotes: event.target.value || undefined })
                  }
                  placeholder="このスライドで話す内容"
                />
              </label>
            </>
          ) : (
            <div className="empty-state">スライドを追加して編集を始めてください。</div>
          )}
        </main>

        <aside
          ref={drawerRef}
          className={`pear-panel ${drawerOpen ? "is-open" : ""}`}
          aria-label="制作ステップ"
          role={drawerOpen ? "dialog" : undefined}
          aria-modal={drawerOpen || undefined}
        >
          <div className="column-heading">
            <span>制作ステップ</span>
            <button type="button" className="drawer-close" onClick={() => setDrawerOpen(false)}>
              閉じる
            </button>
          </div>
          <div
            className="progress"
            aria-label={`${completed} / ${snapshot.plan.steps.length} 完了`}
          >
            <span
              style={{
                width: `${snapshot.plan.steps.length ? (completed / snapshot.plan.steps.length) * 100 : 0}%`,
              }}
            />
          </div>
          <ol className="pear-step-list">
            {snapshot.plan.steps.map((step) => {
              const status = snapshot.stepStates[step.id]?.status ?? "blocked";
              const activeForSlide = step.id === selectedDraftStep;
              return (
                <li
                  key={step.id}
                  className={`pear-step is-${status} ${activeForSlide ? "is-slide-linked" : ""}`}
                >
                  <button
                    type="button"
                    className="step-main"
                    onClick={() => {
                      if (phaseOf(step) === "drafting")
                        setSelectedId(
                          deck.slides[(Number(step.id.split("-").at(-1)) - 1) * 5]?.id ?? null,
                        );
                    }}
                  >
                    <span className="step-chip">
                      {step.id.startsWith("phase-draft-")
                        ? `D${step.id.split("-").at(-1)}`
                        : status === "completed"
                          ? "✓"
                          : "•"}
                    </span>
                    <span>
                      <strong>{step.label}</strong>
                      <small>{status}</small>
                    </span>
                  </button>
                  {(status === "ready" || status === "paused") && (
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={actions.status === "loading"}
                      onClick={() => void updateStep(step.id, status)}
                    >
                      開始
                    </button>
                  )}
                  {status === "active" && confirmStepId !== step.id && (
                    <button type="button" onClick={() => setConfirmStepId(step.id)}>
                      完了にする
                    </button>
                  )}
                  {confirmStepId === step.id && (
                    <div className="inline-confirm">
                      <span>このステップを完了にしますか？</span>
                      <button type="button" onClick={() => void updateStep(step.id, status)}>
                        完了にする
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setConfirmStepId(null)}
                      >
                        キャンセル
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          <section className="constraint-panel">
            <h2>制約</h2>
            <label>
              目的
              <input
                value={deck.purpose}
                onChange={(event) =>
                  mutateDeck((current) => ({ ...current, purpose: event.target.value }), {
                    constraint: true,
                  })
                }
              />
            </label>
            <label>
              対象者
              <input
                value={deck.audience}
                onChange={(event) =>
                  mutateDeck((current) => ({ ...current, audience: event.target.value }), {
                    constraint: true,
                  })
                }
              />
            </label>
            <label>
              発表時間（分）
              <input
                type="number"
                min={1}
                max={480}
                value={deck.durationMinutes}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (!Number.isInteger(parsed)) return;
                  const durationMinutes = Math.min(480, Math.max(1, parsed));
                  mutateDeck((current) => ({ ...current, durationMinutes }), {
                    constraint: true,
                  });
                }}
              />
            </label>
            <button
              type="button"
              className="secondary-button"
              disabled={replanning || dirty}
              onClick={() => void requestReplan()}
            >
              {replanning ? "評価中…" : "再計画を提案"}
            </button>
          </section>

          {planChange && (
            <section className="replan-diff" aria-live="polite">
              <h2>リプランの変更</h2>
              <p>{planChange.patch.summary}</p>
              <ul>
                {planChange.patch.operations.map((operation, index) => (
                  <li key={`${operation.type}-${index}`} className={`diff-${operation.type}`}>
                    {operation.type === "add_step"
                      ? `追加: ${operation.step.label}`
                      : operation.type === "update_step"
                        ? `更新: ${operation.step.label}`
                        : `削除: ${operation.stepId}`}
                  </li>
                ))}
              </ul>
              <p className="manual-preservation">手動編集したスライドは保持します。</p>
              <div className="button-row">
                <button type="button" onClick={() => void applyPlanChange()}>
                  適用する
                </button>
                <button type="button" className="text-button" onClick={() => setPlanChange(null)}>
                  破棄する
                </button>
              </div>
            </section>
          )}

          <div className="pear-panel-footer">
            <a
              className={`button ${allComplete ? "" : "secondary"}`}
              href={links.presenter(sessionId)}
            >
              発表へ進む
            </a>
            <a
              className="text-link"
              href={links.audience(sessionId)}
              target="_blank"
              rel="noreferrer"
            >
              観客画面を開く
            </a>
          </div>
        </aside>
      </div>
      {error && (
        <div className="editor-error" role="alert">
          {error}
        </div>
      )}
      <div className="visually-hidden" aria-live="polite" role="status">
        {announcement}
      </div>
    </section>
  );
}
