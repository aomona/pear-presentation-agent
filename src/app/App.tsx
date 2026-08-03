import { pearConfig } from "../pear.config";
import { links, useRoute } from "./navigation";
import { ExecutionEditorPage } from "./pages/ExecutionEditorPage";
import { InputPage } from "./pages/InputPage";
import { PlanPage } from "./pages/PlanPage";
import { PlansPage } from "./pages/PlansPage";
import { PresentationAudiencePage } from "./pages/PresentationAudiencePage";
import { PresentationPresenterPage } from "./pages/PresentationPresenterPage";

export function App() {
  const route = useRoute();

  if (route.page === "edit") return <ExecutionEditorPage sessionId={route.sessionId} />;
  if (route.page === "present") return <PresentationAudiencePage sessionId={route.sessionId} />;
  if (route.page === "presenter") return <PresentationPresenterPage sessionId={route.sessionId} />;

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href={links.plans()}>
          <span className="brand-mark">P</span>
          <span>{pearConfig.appName}</span>
        </a>
        <span className="eyebrow">Plan · Execute · Assess · Replan</span>
      </header>
      <main>
        {route.page === "plans" && <PlansPage />}
        {route.page === "input" && <InputPage planId={route.planId} />}
        {route.page === "plan" && <PlanPage planId={route.planId} />}
      </main>
    </div>
  );
}
