"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bot,
  Database,
  FileCode2,
  FlaskConical,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";

type TabId = "observability" | "teams" | "prompts" | "agent" | "playground";

interface TraceMetrics {
  total_requests?: number;
  p50_latency_ms?: number;
  p95_latency_ms?: number;
  avg_overhead_ms?: number;
  error_rate?: number;
  cache_hit_rate?: number;
  total_spend_inr?: number;
  total_pii_redacted?: number;
}

interface TeamRow {
  id: string;
  name: string;
  routing_policy: "cheapest" | "fastest" | "best_quality";
  rpm_limit: number;
  token_budget: number;
  tokens_used: number;
  budget_inr: number;
  spend_inr: number;
  blocked_topics: string[];
  keys?: Array<{ id: string; key_prefix: string; label: string; is_active: boolean }>;
}

interface TraceRow {
  id: string;
  request_id: string;
  team_name: string | null;
  requested_model: string;
  selected_provider: string | null;
  selected_model: string | null;
  total_tokens: number;
  cost_inr: string;
  latency_ms: number;
  gateway_overhead_ms: number;
  cache_hit: boolean;
  fallback_occurred: boolean;
  status_code: number;
  pii_redacted_count: number;
  schema_repaired: boolean;
  request_preview: string;
  response_preview: string;
  error_message: string | null;
  created_at: string;
}

interface PromptItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  active_version_id: string | null;
  versions: Array<{
    id: string;
    version: number;
    template: string;
    variables: string[];
    system_notes: string;
  }>;
}

interface OrderRow {
  order_id: string;
  customer_name: string;
  item_summary: string;
  amount_inr: number;
  status: string;
  issue_reported: string;
  refund_eligible: boolean;
  refund_reason: string;
}

export default function TomatoConsole() {
  const [tab, setTab] = useState<TabId>("observability");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  // Observability state
  const [metrics, setMetrics] = useState<TraceMetrics>({});
  const [spendByTeam, setSpendByTeam] = useState<TeamRow[]>([]);
  const [traces, setTraces] = useState<TraceRow[]>([]);
  const [circuitBreakers, setCircuitBreakers] = useState<
    Record<string, { state: string; recentFailures: number }>
  >({});

  // Teams state
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamPolicy, setNewTeamPolicy] = useState<"cheapest" | "fastest" | "best_quality">("cheapest");
  const [newTeamRpm, setNewTeamRpm] = useState(60);
  const [newTeamBudget, setNewTeamBudget] = useState(500);
  const [newTeamTopics, setNewTeamTopics] = useState("competitor_pricing");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  // Prompts & Evals state
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [datasets, setDatasets] = useState<Array<{ id: string; name: string; description: string }>>([]);
  const [evalRuns, setEvalRuns] = useState<Array<{ id: string; dataset_name: string; summary: Array<Record<string, unknown>>; created_at: string }>>([]);
  const [newTemplate, setNewTemplate] = useState("");
  const [evalLoading, setEvalLoading] = useState(false);

  // Refund Agent state
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [agentInput, setAgentInput] = useState(
    "Hi, my order ORD-1001 arrived 90 minutes late and was cold. Can I get a refund?"
  );
  const [agentOutput, setAgentOutput] = useState<{
    reply: string;
    prompt_version: string;
    tool_calls: Array<{ tool: string; arguments: string; result: Record<string, unknown> }>;
  } | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);

  // Playground state
  const [pgApiKey, setPgApiKey] = useState("tm_demo_core_platform_key_2026");
  const [pgModel, setPgModel] = useState("auto");
  const [pgPrompt, setPgPrompt] = useState(
    "My phone is +91-9876543210 and email is test@example.com. Explain Tomato AI routing in 2 sentences."
  );
  const [pgChaos, setPgChaos] = useState("");
  const [pgStream, setPgStream] = useState(false);
  const [pgResponse, setPgResponse] = useState("");
  const [pgLoading, setPgLoading] = useState(false);
  const [providers, setProviders] = useState<string[]>(["groq", "gemini"]);

  const loadAll = useCallback(async () => {
    try {
      const [trRes, tmRes, prRes, evRes, agRes, pvRes] = await Promise.all([
        fetch("/api/admin/traces"),
        fetch("/api/admin/teams"),
        fetch("/api/admin/prompts"),
        fetch("/api/admin/evals"),
        fetch("/api/agent/refund"),
        fetch("/api/eval/providers"),
      ]);

      if (!trRes.ok || !tmRes.ok) {
        setNeedsBootstrap(true);
        return;
      }
      setNeedsBootstrap(false);

      const trData = await trRes.json();
      setMetrics(trData.metrics || {});
      setSpendByTeam(trData.spend_by_team || []);
      setTraces(trData.traces || []);
      setCircuitBreakers(trData.circuit_breakers || {});

      const tmData = await tmRes.json();
      setTeams(tmData.teams || []);

      if (prRes.ok) {
        const prData = await prRes.json();
        setPrompts(prData.prompts || []);
      }
      if (evRes.ok) {
        const evData = await evRes.json();
        setDatasets(evData.datasets || []);
        setEvalRuns(evData.runs || []);
      }
      if (agRes.ok) {
        const agData = await agRes.json();
        setOrders(agData.orders || []);
      }
      if (pvRes.ok) {
        const pvData = await pvRes.json();
        if (Array.isArray(pvData.providers)) setProviders(pvData.providers);
      }
    } catch {
      setNeedsBootstrap(true);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleBootstrap() {
    setStatusMsg("Migrating & seeding database...");
    const res = await fetch("/api/admin/bootstrap", { method: "POST" });
    const data = await res.json();
    if (data.ok) {
      setStatusMsg("Database initialized! Demo API key: tm_demo_core_platform_key_2026");
      setNeedsBootstrap(false);
      await loadAll();
    } else {
      setStatusMsg(`Bootstrap failed: ${data.error}`);
    }
  }

  async function handleCreateTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    const res = await fetch("/api/admin/teams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newTeamName,
        routing_policy: newTeamPolicy,
        rpm_limit: Number(newTeamRpm),
        budget_inr: Number(newTeamBudget),
        blocked_topics: newTeamTopics
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setCreatedKey(data.api_key);
      setNewTeamName("");
      await loadAll();
    } else {
      setStatusMsg(data.error || "Failed to create team");
    }
  }

  async function handleUpdatePolicy(teamId: string, policy: string) {
    await fetch("/api/admin/teams", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: teamId, routing_policy: policy }),
    });
    await loadAll();
  }

  async function handlePromotePrompt(promptId: string, versionId: string) {
    await fetch("/api/admin/prompts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: promptId, version_id: versionId }),
    });
    setStatusMsg("Prompt version promoted! Active immediately with zero redeploy.");
    await loadAll();
  }

  async function handleAddPromptVersion(promptId: string) {
    if (!newTemplate.trim()) return;
    await fetch("/api/admin/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt_id: promptId,
        template: newTemplate,
        system_notes: "Created via Control Plane UI",
      }),
    });
    setNewTemplate("");
    await loadAll();
  }

  async function handleRunEval() {
    const prompt = prompts[0];
    const ds = datasets[0];
    if (!prompt || !ds || prompt.versions.length < 2) {
      setStatusMsg("Need at least 2 prompt versions and 1 dataset to run comparison.");
      return;
    }
    setEvalLoading(true);
    try {
      const res = await fetch("/api/admin/evals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataset_id: ds.id,
          prompt_a_version_id: prompt.versions[prompt.versions.length - 1].id,
          prompt_b_version_id: prompt.versions[0].id,
        }),
      });
      const data = await res.json();
      if (!res.ok) setStatusMsg(data.error || "Eval run failed");
      await loadAll();
    } finally {
      setEvalLoading(false);
    }
  }

  async function handleRunAgent(e: React.FormEvent) {
    e.preventDefault();
    setAgentLoading(true);
    try {
      const res = await fetch("/api/agent/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: agentInput }),
      });
      const data = await res.json();
      if (res.ok) {
        setAgentOutput(data);
        await loadAll();
      } else {
        setStatusMsg(data.error || "Agent error");
      }
    } finally {
      setAgentLoading(false);
    }
  }

  async function handlePlaygroundSend(e: React.FormEvent) {
    e.preventDefault();
    setPgLoading(true);
    setPgResponse("");
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pgApiKey}`,
      };
      if (pgChaos) {
        headers["X-Tomato-Chaos"] = `fail-provider=${pgChaos}`;
      }

      const res = await fetch("/v1/chat/completions", {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: pgModel,
          stream: pgStream,
          messages: [{ role: "user", content: pgPrompt }],
        }),
      });

      if (pgStream && res.ok && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          setPgResponse(text);
        }
      } else {
        const data = await res.json();
        setPgResponse(
          `HTTP ${res.status} | Provider: ${res.headers.get("X-Tomato-Provider") || "-"} | Cache: ${res.headers.get("X-Tomato-Cache") || "-"} | Fallback: ${res.headers.get("X-Tomato-Fallback") || "-"}\n\n${JSON.stringify(data, null, 2)}`
        );
      }
      await loadAll();
    } finally {
      setPgLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 font-bold text-white shadow-lg shadow-rose-600/20">
              T
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                Tomato AI Platform
              </h1>
              <p className="text-xs text-slate-400">
                OpenAI-Compatible LLM Gateway · Control Plane · Observability
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleBootstrap}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Database className="h-3.5 w-3.5 text-emerald-400" />
              Init / Seed DB
            </button>
            <button
              onClick={() => void loadAll()}
              className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {[
            { id: "observability", label: "Observability", icon: Activity },
            { id: "teams", label: "Teams & Policies", icon: Users },
            { id: "prompts", label: "Prompts & Evals", icon: FlaskConical },
            { id: "agent", label: "Refund Agent", icon: Bot },
            { id: "playground", label: "Gateway & Chaos", icon: Play },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as TabId)}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition sm:px-4 ${
                  active
                    ? "border-rose-500 text-rose-400"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6">
        {needsBootstrap && (
          <div className="mb-6 flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
            <span>
              Database tables not initialized yet. Click{" "}
              <strong>Init / Seed DB</strong> to create tables and seed demo
              teams, prompts, eval datasets, and mock orders.
            </span>
            <button
              onClick={handleBootstrap}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              Initialize Now
            </button>
          </div>
        )}

        {statusMsg && (
          <div className="mb-6 flex items-center justify-between rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-200">
            <span>{statusMsg}</span>
            <button
              onClick={() => setStatusMsg(null)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: OBSERVABILITY */}
        {tab === "observability" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
              {[
                { label: "Total Requests", val: metrics.total_requests ?? 0 },
                {
                  label: "p50 Latency",
                  val: `${Math.round(metrics.p50_latency_ms ?? 0)} ms`,
                },
                {
                  label: "p95 Latency",
                  val: `${Math.round(metrics.p95_latency_ms ?? 0)} ms`,
                },
                {
                  label: "Error Rate",
                  val: `${((metrics.error_rate ?? 0) * 100).toFixed(1)}%`,
                },
                {
                  label: "Cache Hit Rate",
                  val: `${((metrics.cache_hit_rate ?? 0) * 100).toFixed(1)}%`,
                },
                {
                  label: "Total Spend",
                  val: `₹${(metrics.total_spend_inr ?? 0).toFixed(4)}`,
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
                >
                  <div className="text-xs text-slate-400">{card.label}</div>
                  <div className="mt-1 text-xl font-semibold text-white">
                    {card.val}
                  </div>
                </div>
              ))}
            </div>

            {/* Circuit Breakers & Spend by Team */}
            <div className="grid gap-6 md:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <ShieldAlert className="h-4 w-4 text-rose-400" />
                  Provider Circuit Breakers
                </h2>
                <div className="space-y-2">
                  {Object.entries(circuitBreakers).map(([name, cb]) => (
                    <div
                      key={name}
                      className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2 text-sm"
                    >
                      <span className="font-mono">{name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          cb.state === "CLOSED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : cb.state === "HALF_OPEN"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {cb.state} ({cb.recentFailures} fails)
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 md:col-span-2">
                <h2 className="mb-3 text-sm font-semibold">Spend by Team</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2">Team</th>
                        <th className="py-2">Policy</th>
                        <th className="py-2">Tokens</th>
                        <th className="py-2">INR Spend / Budget</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {spendByTeam.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2 font-medium text-white">{t.name}</td>
                          <td className="py-2 font-mono text-slate-300">
                            {t.routing_policy}
                          </td>
                          <td className="py-2 text-slate-300">
                            {t.tokens_used.toLocaleString()} /{" "}
                            {t.token_budget.toLocaleString()}
                          </td>
                          <td className="py-2 text-emerald-300">
                            ₹{Number(t.spend_inr).toFixed(4)} / ₹
                            {Number(t.budget_inr).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Traces Table */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-sm font-semibold">
                Recent Async Traces (PII Redacted)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2">Team</th>
                      <th className="py-2">Provider / Model</th>
                      <th className="py-2">Status</th>
                      <th className="py-2">Latency</th>
                      <th className="py-2">Tokens</th>
                      <th className="py-2">Cost (INR)</th>
                      <th className="py-2">Flags</th>
                      <th className="py-2">Redacted Preview</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {traces.map((tr) => (
                      <tr key={tr.id}>
                        <td className="py-2 font-medium text-white">
                          {tr.team_name || "-"}
                        </td>
                        <td className="py-2 font-mono text-slate-300">
                          {tr.selected_provider || "none"} /{" "}
                          {tr.selected_model || tr.requested_model}
                        </td>
                        <td className="py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono ${
                              tr.status_code < 400
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-rose-500/20 text-rose-300"
                            }`}
                          >
                            {tr.status_code}
                          </span>
                        </td>
                        <td className="py-2">{tr.latency_ms} ms</td>
                        <td className="py-2">{tr.total_tokens}</td>
                        <td className="py-2">₹{Number(tr.cost_inr).toFixed(5)}</td>
                        <td className="py-2 space-x-1">
                          {tr.cache_hit && (
                            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-300">
                              CACHE
                            </span>
                          )}
                          {tr.fallback_occurred && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                              FALLBACK
                            </span>
                          )}
                          {tr.pii_redacted_count > 0 && (
                            <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-300">
                              PII:{tr.pii_redacted_count}
                            </span>
                          )}
                        </td>
                        <td className="max-w-xs truncate py-2 text-slate-400">
                          {tr.request_preview || tr.error_message || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: TEAMS & POLICIES */}
        {tab === "teams" && (
          <div className="grid gap-6 md:grid-cols-3">
            <form
              onSubmit={handleCreateTeam}
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <h2 className="text-sm font-semibold">Create Product Team</h2>
              <input
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                placeholder="Team name (e.g., Search Team)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                required
              />
              <select
                value={newTeamPolicy}
                onChange={(e) =>
                  setNewTeamPolicy(
                    e.target.value as "cheapest" | "fastest" | "best_quality"
                  )
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="cheapest">cheapest</option>
                <option value="fastest">fastest</option>
                <option value="best_quality">best_quality</option>
              </select>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400">RPM Limit</label>
                  <input
                    type="number"
                    value={newTeamRpm}
                    onChange={(e) => setNewTeamRpm(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Budget (INR)</label>
                  <input
                    type="number"
                    value={newTeamBudget}
                    onChange={(e) => setNewTeamBudget(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-400">
                  Blocked Topics (comma-separated)
                </label>
                <input
                  value={newTeamTopics}
                  onChange={(e) => setNewTeamTopics(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-rose-600 py-2 text-sm font-medium text-white hover:bg-rose-500"
              >
                Create Team & API Key
              </button>
              {createdKey && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                  <div className="font-semibold">New API Key:</div>
                  <code className="mt-1 block break-all font-mono">
                    {createdKey}
                  </code>
                </div>
              )}
            </form>

            <div className="space-y-3 md:col-span-2">
              {teams.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-white">{t.name}</h3>
                      <p className="text-xs text-slate-400">
                        RPM: {t.rpm_limit} · Budget: ₹{Number(t.spend_inr).toFixed(2)} / ₹
                        {Number(t.budget_inr).toFixed(2)} · Blocked:{" "}
                        {t.blocked_topics?.join(", ") || "none"}
                      </p>
                    </div>
                    <select
                      value={t.routing_policy}
                      onChange={(e) => void handleUpdatePolicy(t.id, e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs"
                    >
                      <option value="cheapest">cheapest</option>
                      <option value="fastest">fastest</option>
                      <option value="best_quality">best_quality</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: PROMPTS & EVALS */}
        {tab === "prompts" && (
          <div className="space-y-6">
            {prompts.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
              >
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <FileCode2 className="h-4 w-4 text-rose-400" />
                      {p.name} <span className="font-mono text-xs text-slate-400">({p.slug})</span>
                    </h2>
                    <p className="text-xs text-slate-400">{p.description}</p>
                  </div>
                  <button
                    onClick={() => void handleRunEval()}
                    disabled={evalLoading}
                    className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {evalLoading ? "Running Eval..." : "Run v1 vs v2 Eval"}
                  </button>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {p.versions.map((v) => {
                    const isActive = p.active_version_id === v.id;
                    return (
                      <div
                        key={v.id}
                        className={`rounded-lg border p-3 ${
                          isActive
                            ? "border-emerald-500/50 bg-emerald-500/5"
                            : "border-slate-800 bg-slate-950/60"
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="font-mono text-xs font-semibold">
                            v{v.version} {isActive && "· ACTIVE"}
                          </span>
                          {!isActive && (
                            <button
                              onClick={() => void handlePromotePrompt(p.id, v.id)}
                              className="rounded bg-emerald-600 px-2 py-0.5 text-xs text-white hover:bg-emerald-500"
                            >
                              Promote
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-300">{v.template}</p>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 flex gap-2">
                  <input
                    value={newTemplate}
                    onChange={(e) => setNewTemplate(e.target.value)}
                    placeholder="Add new prompt version template with {{variables}}..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs"
                  />
                  <button
                    onClick={() => void handleAddPromptVersion(p.id)}
                    className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium hover:bg-slate-700"
                  >
                    Save Version
                  </button>
                </div>
              </div>
            ))}

            {/* Eval Runs */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <h2 className="mb-3 text-sm font-semibold">
                Evaluation Comparison Results (Prompt v1 vs v2 across Models)
              </h2>
              {evalRuns.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No evaluation runs yet. Click &ldquo;Run v1 vs v2 Eval&rdquo; above.
                </p>
              ) : (
                <div className="space-y-4">
                  {evalRuns.map((run) => (
                    <div key={run.id} className="rounded-lg bg-slate-950/70 p-3">
                      <div className="mb-2 text-xs font-medium text-slate-300">
                        Dataset: {run.dataset_name}
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 text-slate-400">
                          <tr>
                            <th className="py-1.5">Version</th>
                            <th className="py-1.5">Provider / Model</th>
                            <th className="py-1.5">Accuracy</th>
                            <th className="py-1.5">Avg Latency</th>
                            <th className="py-1.5">Total Cost (INR)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(run.summary || []).map((row, idx) => (
                            <tr key={idx} className="border-b border-slate-900">
                              <td className="py-1.5 font-mono">v{String(row.version)}</td>
                              <td className="py-1.5 font-mono">
                                {String(row.provider)} / {String(row.model)}
                              </td>
                              <td className="py-1.5 text-emerald-300">
                                {(Number(row.avg_accuracy) * 100).toFixed(0)}%
                              </td>
                              <td className="py-1.5">{String(row.avg_latency_ms)} ms</td>
                              <td className="py-1.5">₹{String(row.total_cost_inr)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: REFUND AGENT */}
        {tab === "agent" && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <h2 className="text-sm font-semibold">
                Tomato Refund-Resolution Agent (Gateway-Only)
              </h2>
              <form onSubmit={handleRunAgent} className="space-y-3">
                <textarea
                  rows={3}
                  value={agentInput}
                  onChange={(e) => setAgentInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={agentLoading}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {agentLoading ? "Agent Running..." : "Run Refund Agent"}
                </button>
              </form>

              {agentOutput && (
                <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs">
                  <div className="text-slate-400">
                    Prompt Version:{" "}
                    <span className="font-mono text-emerald-300">
                      {agentOutput.prompt_version}
                    </span>
                  </div>
                  <div className="text-sm text-white">{agentOutput.reply}</div>
                  {agentOutput.tool_calls?.length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-800 pt-2">
                      <div className="font-semibold text-slate-300">
                        Gateway Tool Calls:
                      </div>
                      {agentOutput.tool_calls.map((tc, idx) => (
                        <div key={idx} className="rounded bg-slate-900 p-2 font-mono">
                          <div className="text-amber-300">
                            {tc.tool}({tc.arguments})
                          </div>
                          <div className="mt-1 text-slate-400">
                            → {JSON.stringify(tc.result)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <h2 className="mb-3 text-sm font-semibold">Mock Orders Database</h2>
              <div className="space-y-2">
                {orders.map((o) => (
                  <div
                    key={o.order_id}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-white">
                        {o.order_id} · ₹{o.amount_inr}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono ${
                          o.status === "refunded"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {o.status}
                      </span>
                    </div>
                    <div className="mt-1 text-slate-300">{o.item_summary}</div>
                    <div className="mt-1 text-slate-400">
                      Issue: {o.issue_reported} ({o.refund_eligible ? "Eligible" : "Not Eligible"})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: PLAYGROUND & CHAOS */}
        {tab === "playground" && (
          <div className="grid gap-6 md:grid-cols-2">
            <form
              onSubmit={handlePlaygroundSend}
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <h2 className="text-sm font-semibold">
                Gateway Playground (POST /v1/chat/completions)
              </h2>
              <div>
                <label className="text-xs text-slate-400">Bearer API Key</label>
                <input
                  value={pgApiKey}
                  onChange={(e) => setPgApiKey(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400">Model</label>
                  <input
                    value={pgModel}
                    onChange={(e) => setPgModel(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">
                    X-Tomato-Chaos (Simulate Failure)
                  </label>
                  <select
                    value={pgChaos}
                    onChange={(e) => setPgChaos(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="">None (Normal Routing)</option>
                    {providers.map((p) => (
                      <option key={p} value={p}>
                        fail-provider={p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <textarea
                rows={4}
                value={pgPrompt}
                onChange={(e) => setPgPrompt(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
              />
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={pgStream}
                  onChange={(e) => setPgStream(e.target.checked)}
                />
                Enable SSE Streaming (`stream: true`)
              </label>
              <button
                type="submit"
                disabled={pgLoading}
                className="w-full rounded-lg bg-rose-600 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {pgLoading ? "Sending..." : "Send Request"}
              </button>
            </form>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <h2 className="mb-3 text-sm font-semibold">Gateway Response</h2>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 font-mono text-xs text-slate-200">
                {pgResponse || "Response will appear here..."}
              </pre>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
