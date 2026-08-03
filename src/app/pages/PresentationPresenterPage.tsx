import { useEffect, useState } from "react";

import { links } from "../navigation";
import { usePresentationDeck, usePresentationPlayback } from "./presentation-session";

function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const rest = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}

export function PresentationPresenterPage({ sessionId }: { sessionId: string }) {
  const deck = usePresentationDeck(sessionId);
  const slideCount = deck.data?.slides.length ?? 0;
  const playback = usePresentationPlayback(sessionId, slideCount);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function exit(event: KeyboardEvent) {
      if (event.key === "Escape") window.location.hash = links.execute(sessionId).slice(1);
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [sessionId]);

  if (deck.isLoading) return <main className="presentation-loading">読み込み中…</main>;
  if (deck.isError)
    return <main className="presentation-loading error-message">{deck.error.message}</main>;
  const slide = deck.data?.slides[playback.index];
  const next = deck.data?.slides[playback.index + 1];
  if (!slide) return <main className="presentation-loading">表示するスライドがありません。</main>;

  return (
    <main className="presenter-view">
      <section className="presenter-stage">
        <article className="presented-slide presenter-current">
          <h1>{slide.title}</h1>
          <ul>
            {slide.bullets.map((bullet, index) => (
              <li key={`${slide.id}-${index}`}>{bullet}</li>
            ))}
          </ul>
        </article>
        <div className="next-slide-wrap">
          <span>次のスライド</span>
          {next ? (
            <article className="next-slide-preview">
              <h2>{next.title}</h2>
            </article>
          ) : (
            <div className="next-slide-preview is-empty">終了</div>
          )}
        </div>
      </section>
      <aside className="presenter-sidebar">
        <div className="presenter-meta">
          <span>
            {playback.index + 1} / {slideCount}
          </span>
          <time>{formatElapsed(elapsed)}</time>
        </div>
        <section className="presenter-notes">
          <h2>ノート</h2>
          <p>{slide.speakerNotes || "ノートはありません。"}</p>
        </section>
        <div className="presenter-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={playback.index === 0}
            onClick={() => playback.select(playback.index - 1)}
          >
            前へ
          </button>
          <button
            type="button"
            disabled={playback.index === slideCount - 1}
            onClick={() => playback.select(playback.index + 1)}
          >
            次へ
          </button>
          <a className="button secondary" href={links.execute(sessionId)}>
            発表を終了
          </a>
        </div>
      </aside>
    </main>
  );
}
