import { useQuery } from "@tanstack/react-query";
import { usePearContext } from "@pear-agent/react";
import { useState } from "react";

import { buildPresentationGoal } from "../../domain/plan";
import { pearConfig } from "../../pear.config";
import { links } from "../navigation";

export function PlansPage() {
  const { client } = usePearContext();
  const [title, setTitle] = useState("PEAR Runtimeの紹介");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plans = useQuery({
    queryKey: ["plans", pearConfig.domainId],
    queryFn: () => client.listPlans({ domainId: pearConfig.domainId }),
  });

  async function createDraft() {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    setCreating(true);
    setError(null);
    try {
      const artifact = await client.createPlan({
        domainId: pearConfig.domainId,
        goal: buildPresentationGoal(cleanTitle),
        title: cleanTitle,
      });
      window.location.hash = links.input(artifact.id).slice(1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="page-stack library-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Presentation library</p>
          <h1>伝わる構成を、実行できる計画に。</h1>
          <p>目的と対象者からアウトラインを作り、制作の進捗と再計画まで管理します。</p>
        </div>
      </div>

      <form
        className="panel create-row"
        onSubmit={(event) => {
          event.preventDefault();
          void createDraft();
        }}
      >
        <label htmlFor="deck-title">新しいプレゼンテーション</label>
        <div className="inline-form">
          <input
            id="deck-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="プレゼンテーション名"
          />
          <button type="submit" disabled={creating || !title.trim()}>
            {creating ? "作成中…" : "新規作成"}
          </button>
        </div>
        {error && (
          <p className="error-message" role="alert">
            {error}
          </p>
        )}
      </form>

      <div className="plan-grid" aria-live="polite">
        {plans.isLoading && <div className="panel muted">読み込み中…</div>}
        {plans.isError && <div className="panel error-message">{plans.error.message}</div>}
        {plans.data?.length === 0 && (
          <div className="panel empty-state">
            まだプレゼンテーションがありません。最初の1件を作成してください。
          </div>
        )}
        {plans.data?.map((plan) => (
          <a className="plan-card" href={links.input(plan.id)} key={plan.id}>
            <span className={`status status-${plan.status}`}>{plan.status}</span>
            <h2>{plan.title ?? "名称未設定"}</h2>
            <p>バージョン {plan.version}</p>
            <span className="text-link">開く →</span>
          </a>
        ))}
      </div>
    </section>
  );
}
