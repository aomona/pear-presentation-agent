import { useEffect, useState } from "react";

export type Route =
  | { page: "plans" }
  | { page: "input"; planId: string }
  | { page: "plan"; planId: string }
  | { page: "edit"; sessionId: string }
  | { page: "present"; sessionId: string }
  | { page: "presenter"; sessionId: string };

function readRoute(): Route {
  const parts = window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "plans" && parts[1] && parts[2] === "input") {
    return { page: "input", planId: decodeURIComponent(parts[1]) };
  }
  if (parts[0] === "plans" && parts[1] && parts[2] === "review") {
    return { page: "plan", planId: decodeURIComponent(parts[1]) };
  }
  if (parts[0] === "sessions" && parts[1]) {
    const sessionId = decodeURIComponent(parts[1]);
    if (parts[2] === "present") return { page: "present", sessionId };
    if (parts[2] === "presenter") return { page: "presenter", sessionId };
    return { page: "edit", sessionId };
  }
  return { page: "plans" };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const update = () => setRoute(readRoute());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}

export const links = {
  plans: () => "#/plans",
  input: (planId: string) => `#/plans/${encodeURIComponent(planId)}/input`,
  plan: (planId: string) => `#/plans/${encodeURIComponent(planId)}/review`,
  execute: (sessionId: string) => `#/sessions/${encodeURIComponent(sessionId)}/edit`,
  audience: (sessionId: string) => `#/sessions/${encodeURIComponent(sessionId)}/present`,
  presenter: (sessionId: string) => `#/sessions/${encodeURIComponent(sessionId)}/presenter`,
};
