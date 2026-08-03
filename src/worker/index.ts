import { createGoogleGenerativeAI } from "@ai-sdk/google";
import {
  DEFAULT_GEMINI_TEXT_MODEL,
  createAiPlanImprover,
  createAiPlanCompiler,
  createAiPlanGenerator,
  createAiReplanGenerator,
  createAiSourceInterpreter,
} from "@pear-agent/ai";
import {
  AuthorizationError,
  ExecutionSessionAgent,
  allowAllAuthorize,
  createPearWorker,
  D1CompileRepository,
  resolvePearContextFromHeader,
  runPlanCompileJob,
  type AuthorizeFn,
  type PearEnv,
  type PlanCompileWorkflowParams,
  type ReplanAssessInput,
  type ReplanGeneratePatchInput,
  type ReplanRuntime,
} from "@pear-agent/cloudflare";
import { executionGoalSchema, executionPlanSchema, replanAssessmentSchema } from "@pear-agent/core";
import { generateText, Output } from "ai";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

import { presentationDomain, presentationNormalizedInputSchema } from "../domain/domain.js";
import { buildPresentationPlan } from "../domain/plan.js";
import {
  createGeminiPresentationDraftGenerator,
  type PresentationDraftGenerator,
} from "./draft-generator.js";

export { ExecutionSessionAgent };

type PresentationEnv = PearEnv & { PEAR_INSECURE_ALLOW_ALL?: string };

function createPresentationDraftGenerator(
  env: PresentationEnv,
): PresentationDraftGenerator | undefined {
  if (!env.GEMINI_API_KEY) return undefined;
  const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
  const model = google(DEFAULT_GEMINI_TEXT_MODEL);
  return createGeminiPresentationDraftGenerator(model);
}

function createPresentationCompileRuntime(env: PresentationEnv) {
  if (!env.GEMINI_API_KEY) return undefined;
  const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
  const model = google(DEFAULT_GEMINI_TEXT_MODEL);
  return createAiPlanCompiler({
    domainVersion: presentationDomain.version,
    interpretationInstructions: presentationDomain.interpretation.instructions,
    planningInstructions: presentationDomain.planning.instructions,
    planningObjectives: presentationDomain.planning.objectives,
    interpreter: createAiSourceInterpreter({
      model,
      normalizedInputSchema: presentationDomain.schemas.normalizedInput,
    }),
    planner: createAiPlanGenerator({ model, stepDataSchema: presentationDomain.schemas.stepData }),
    validateCompileInput: (input) => presentationDomain.schemas.compileInput.parse(input),
    validateNormalizedInput: (input) => presentationDomain.schemas.normalizedInput.parse(input),
    async validatePlan({ plan, normalizedInput }) {
      const validation = await presentationDomain.planning.validatePlan(
        executionPlanSchema(presentationDomain.schemas.stepData).parse(plan),
        presentationDomain.schemas.normalizedInput.parse(normalizedInput),
      );
      if (!validation.valid) throw new Error(validation.issues.join("; "));
    },
  });
}

function createPresentationReplanRuntime(env: PearEnv): ReplanRuntime {
  const model = env.GEMINI_API_KEY
    ? createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY })(DEFAULT_GEMINI_TEXT_MODEL)
    : undefined;
  const patchGenerator = model
    ? createAiReplanGenerator({
        model,
        stepDataSchema: presentationDomain.schemas.stepData,
      })
    : undefined;

  function requireModel() {
    if (!model || !patchGenerator) {
      throw Object.assign(new Error("GEMINI_API_KEY is not configured"), { status: 503 });
    }
  }

  function operationalLastEventId(input: ReplanGeneratePatchInput): string | null {
    return (
      input.recentEvents
        .filter(
          ({ type }) =>
            type !== "replan_proposed" &&
            type !== "replan_failed" &&
            type !== "plan_updated" &&
            !type.startsWith("continuation_"),
        )
        .at(-1)?.id ?? null
    );
  }

  return {
    generator: {
      async assess(input: ReplanAssessInput) {
        requireModel();
        const result = await generateText({
          model: model!,
          output: Output.object({ schema: replanAssessmentSchema }),
          system: [
            "Assess whether this presentation production plan needs partial replanning.",
            "Use only recent event ids and existing plan step ids.",
            "Preserve completed work and return needsReplan=false when no step is affected.",
            input.instructions,
          ].join("\n"),
          prompt: JSON.stringify({
            goal: input.goal,
            plan: input.plan,
            worldState: input.worldState,
            recentEvents: input.recentEvents,
            normalizedInput: input.normalizedInput,
            stepStates: input.stepStates,
          }),
        });
        return replanAssessmentSchema.parse(result.output);
      },
      async generatePatch(input: ReplanGeneratePatchInput) {
        requireModel();
        return patchGenerator!.generatePatch({
          domainId: input.domainId,
          instructions: input.instructions,
          plan: input.plan,
          normalizedInput: input.normalizedInput,
          assessment: input.assessment,
          affectedStepIds: input.affectedStepIds,
          causeRefs: input.assessment.causeEventIds.map((eventId) => ({
            type: "runtime_event" as const,
            eventId,
          })),
          baseLastEventId: operationalLastEventId(input),
          context: {
            mode: input.mode,
            worldState: input.worldState,
            recentEvents: input.recentEvents,
          },
        });
      },
    },
    async resolveConfiguration(domainId: string) {
      if (domainId !== presentationDomain.id) {
        throw new Error(`Unknown domain for replan: ${domainId}`);
      }
      return {
        instructions: presentationDomain.replanning.instructions,
        domainVersion: presentationDomain.version,
        defaultMode: presentationDomain.replanning.defaultMode,
        stepDataSchema: presentationDomain.schemas.stepData,
        capabilityPolicies: presentationDomain.capabilities.map(
          ({ id, executionMode, riskLevel }) => ({ id, executionMode, riskLevel }),
        ),
        reconcileWorldState: (plan, worldState) =>
          presentationDomain.replanning.reconcileWorldState(
            executionPlanSchema(presentationDomain.schemas.stepData).parse(plan),
            worldState,
          ),
      };
    },
  };
}

export class PlanCompileWorkflow extends WorkflowEntrypoint<
  PresentationEnv,
  PlanCompileWorkflowParams
> {
  async run(event: Readonly<WorkflowEvent<PlanCompileWorkflowParams>>, step: WorkflowStep) {
    try {
      return await step.do(
        "compile-plan",
        {
          retries: { limit: 2, delay: "5 seconds", backoff: "exponential" },
          timeout: "30 minutes",
        },
        async () => {
          const runtime = createPresentationCompileRuntime(this.env);
          if (!runtime) throw new Error("GEMINI_API_KEY is not configured");
          const result = await runPlanCompileJob({
            env: this.env,
            params: event.payload,
            runtime,
            durableRetry: true,
          });
          return { jobId: result.job.id, status: result.job.status };
        },
      );
    } catch (error) {
      const repository = new D1CompileRepository(this.env.DB);
      const job = await repository.getJob(event.payload.jobId);
      if (job && ["queued", "running", "waiting"].includes(job.status)) {
        await repository.updateJob(job.id, {
          status: "failed",
          error: error instanceof Error ? error.message.slice(0, 4_000) : "Compile failed",
        });
      }
      throw error;
    }
  }
}

const denyAllAuthorize: AuthorizeFn = () => {
  throw new AuthorizationError(
    "Authorization is not configured. Replace denyAllAuthorize before deploying.",
  );
};

function createPresentationWorker(authorize: AuthorizeFn) {
  return createPearWorker({
    authorize,
    realtimeInstructions: presentationDomain.realtime.instructions,
    realtimeLocale: presentationDomain.realtime.defaultLocale,
    planGenerator: {
      async generatePlan(input) {
        return buildPresentationPlan(
          executionGoalSchema.parse(input.goal),
          presentationNormalizedInputSchema.parse(input.normalizedInput),
        );
      },
    },
    planLibrary: {
      createPlanImprover(env) {
        if (!env.GEMINI_API_KEY) return undefined;
        const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
        return createAiPlanImprover({
          model: google(DEFAULT_GEMINI_TEXT_MODEL),
          stepDataSchema: presentationDomain.schemas.stepData,
          instructions: presentationDomain.planning.instructions,
        });
      },
      async validatePlanEdit({ plan, normalizedInput }) {
        const validation = await presentationDomain.planning.validatePlan(
          executionPlanSchema(presentationDomain.schemas.stepData).parse(plan),
          presentationDomain.schemas.normalizedInput.parse(normalizedInput),
        );
        if (!validation.valid) throw new Error(validation.issues.join("; "));
      },
      createCompileRuntime(env) {
        return createPresentationCompileRuntime(env);
      },
    },
    createReplanRuntime: createPresentationReplanRuntime,
  });
}

const lockedWorker = createPresentationWorker(denyAllAuthorize);
const localDevelopmentWorker = createPresentationWorker(allowAllAuthorize);

async function handlePresentationDrafts(request: Request, env: PresentationEnv): Promise<Response> {
  try {
    const body = await request.json().catch(() => ({}));
    const parseResult = presentationNormalizedInputSchema.safeParse(body);
    if (!parseResult.success) {
      return new Response(
        JSON.stringify({ error: "Invalid input", issues: parseResult.error.issues }),
        { status: 400, headers: { "content-type": "application/json" } },
      );
    }
    const generator = createPresentationDraftGenerator(env);
    if (!generator) {
      return new Response(JSON.stringify({ error: "Gemini API key is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }
    const slides = await generator.generateDrafts(parseResult.data);
    return new Response(JSON.stringify({ slides }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = error instanceof Error ? error.message : String(error);
    console.error("Draft generation failed", { name, message });
    const statusCandidate =
      error && typeof error === "object"
        ? "statusCode" in error
          ? error.statusCode
          : "status" in error
            ? error.status
            : undefined
        : undefined;
    const status =
      statusCandidate === 429
        ? 429
        : typeof statusCandidate === "number" && statusCandidate >= 500
          ? 503
          : 500;
    return new Response(JSON.stringify({ error: "Draft generation failed" }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }
}

export default {
  async fetch(request: Request, env: PresentationEnv, context: ExecutionContext) {
    const localDevelopment = env.PEAR_INSECURE_ALLOW_ALL === "true";
    const authorize = localDevelopment ? allowAllAuthorize : denyAllAuthorize;
    const worker = localDevelopment ? localDevelopmentWorker : lockedWorker;
    const url = new URL(request.url);
    if (url.pathname === "/presentation/drafts") {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { "content-type": "application/json" },
        });
      }
      try {
        const requestContext = resolvePearContextFromHeader(request);
        await authorize({ type: "plan.create", domainId: presentationDomain.id }, requestContext);
      } catch (caught) {
        const status =
          caught &&
          typeof caught === "object" &&
          "status" in caught &&
          typeof caught.status === "number"
            ? caught.status
            : 403;
        return new Response(JSON.stringify({ error: "Not authorized" }), {
          status,
          headers: { "content-type": "application/json" },
        });
      }
      return handlePresentationDrafts(request, env);
    }
    return worker.fetch(request, env, context);
  },
};
