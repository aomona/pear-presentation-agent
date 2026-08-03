import { useQuery } from "@tanstack/react-query";
import { usePearContext } from "@pear-agent/react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  presentationNormalizedInputSchema,
  type PresentationNormalizedInput,
} from "../../domain/domain";

export function usePresentationDeck(sessionId: string) {
  const { client } = usePearContext();
  return useQuery({
    queryKey: ["presentation-deck", sessionId],
    queryFn: async () =>
      presentationNormalizedInputSchema.parse(await client.getNormalizedInput(sessionId)),
  });
}

export function usePresentationPlayback(sessionId: string, slideCount: number) {
  const [index, setIndex] = useState(0);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const indexRef = useRef(0);
  const slideCountRef = useRef(slideCount);

  const select = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(nextIndex, Math.max(0, slideCountRef.current - 1)));
    indexRef.current = clamped;
    setIndex(clamped);
    channelRef.current?.postMessage({ type: "slide-selected", index: clamped });
  }, []);
  useEffect(() => {
    slideCountRef.current = slideCount;
    setIndex((current) => {
      const clamped = Math.max(0, Math.min(current, Math.max(0, slideCount - 1)));
      indexRef.current = clamped;
      return clamped;
    });
  }, [slideCount]);

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const channel = new BroadcastChannel(`pear-presentation-${sessionId}`);
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent<{ type?: string; index?: number }>) => {
      if (event.data.type === "playback-ready") {
        channel.postMessage({ type: "slide-selected", index: indexRef.current });
      } else if (event.data.type === "slide-selected" && Number.isInteger(event.data.index)) {
        const clamped = Math.max(
          0,
          Math.min(event.data.index ?? 0, Math.max(0, slideCountRef.current - 1)),
        );
        indexRef.current = clamped;
        setIndex(clamped);
      }
    };
    channel.postMessage({ type: "playback-ready" });
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
        return;
      }
      if (["ArrowRight", "PageDown", " "].includes(event.key)) {
        event.preventDefault();
        select(index + 1);
      } else if (["ArrowLeft", "PageUp"].includes(event.key)) {
        event.preventDefault();
        select(index - 1);
      } else if (event.key === "Home") {
        event.preventDefault();
        select(0);
      } else if (event.key === "End") {
        event.preventDefault();
        select(slideCount - 1);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [index, select, slideCount]);

  return { index, select };
}

export type PresentationDeck = PresentationNormalizedInput;
