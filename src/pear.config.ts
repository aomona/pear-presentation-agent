export const pearConfig = {
  appName: "PEAR Presentation",
  domainId: "presentation",
  actorId: "demo-presenter",
  apiBaseUrl: import.meta.env.VITE_PEAR_API_URL || window.location.origin,
} as const;

export function getPearContext() {
  return {
    actorId: pearConfig.actorId,
    roles: ["developer"],
  };
}
