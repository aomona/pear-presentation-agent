import { useEffect } from "react";

import { links } from "../navigation";
import { usePresentationDeck, usePresentationPlayback } from "./presentation-session";

export function PresentationAudiencePage({ sessionId }: { sessionId: string }) {
  const deck = usePresentationDeck(sessionId);
  const slideCount = deck.data?.slides.length ?? 0;
  const playback = usePresentationPlayback(sessionId, slideCount);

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
  if (!slide) return <main className="presentation-loading">表示するスライドがありません。</main>;

  return (
    <main className="audience-view" aria-label={`スライド ${playback.index + 1}`}>
      <article className="presented-slide">
        <h1>{slide.title}</h1>
        <ul>
          {slide.bullets.map((bullet, index) => (
            <li key={`${slide.id}-${index}`}>{bullet}</li>
          ))}
        </ul>
      </article>
    </main>
  );
}
