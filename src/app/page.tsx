"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  Menu,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  X,
  Zap,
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
  keys?: Array<{
    id: string;
    key_prefix: string;
    label: string;
    is_active: boolean;
  }>;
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

const NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  desc: string;
  icon: typeof Activity;
}> = [
  {
    id: "observability",
    label: "Overview & Traces",
    desc: "Latency, spend & logs",
    icon: Activity,
  },
  {
    id: "teams",
    label: "Teams & Budgets",
    desc: "Keys, RPM & policies",
    icon: Users,
  },
  {
    id: "prompts",
    label: "Prompts & Evals",
    desc: "Versioning & benchmarks",
    icon: FlaskConical,
  },
  {
    id: "agent",
    label: "Refund Agent",
    desc: "Live tool-calling demo",
    icon: Bot,
  },
  {
    id: "playground",
    label: "API Playground",
    desc: "Test gateway & chaos",
    icon: Play,
  },
];

export default function TomatoConsole() {
  const [tab, setTab] = useState<TabId>("observability");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Observability state
  const [metrics, setMetrics] = useState<TraceMetrics>({});
  const [spendByTeam, setSpendByTeam] = useState<TeamRow[]>([]);
  const [traces, setTraces] = useState<TraceRow[]>([]);
  const [selectedTrace, setSelectedTrace] = useState<TraceRow | null>(null);
  const [circuitBreakers, setCircuitBreakers] = useState<
    Record<string, { state: string; recentFailures: number }>
  >({});

  // Teams state
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamPolicy, setNewTeamPolicy] = useState<
    "cheapest" | "fastest" | "best_quality"
  >("cheapest");
  const [newTeamRpm, setNewTeamRpm] = useState(60);
  const [newTeamBudget, setNewTeamBudget] = useState(500);
  const [newTeamTopics, setNewTeamTopics] = useState("competitor_pricing");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  // Prompts & Evals state
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [datasets, setDatasets] = useState<
    Array<{ id: string; name: string; description: string }>
  >([]);
  const [evalRuns, setEvalRuns] = useState<
    Array<{
      id: string;
      dataset_name: string;
      summary: Array<Record<string, unknown>>;
      created_at: string;
    }>
  >([]);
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
    tool_calls: Array<{
      tool: string;
      arguments: string;
      result: Record<string, unknown>;
    }>;
  } | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);

  // Playground state
  const [pgApiKey, setPgApiKey] = useState("tm_demo_core_platform_key_2026");
  const [pgModel, setPgModel] = useState("auto");
  const [pgPrompt, setPgPrompt] = useState(
    "My phone is +91-9876543210 and email is test@example.com. Explain Tomato AI routing in 2 short sentences."
  );
  const [pgChaos, setPgChaos] = useState("");
  const [pgStream, setPgStream] = useState(false);
  const [pgMeta, setPgMeta] = useState<{
    status?: number;
    provider?: string | null;
    cache?: string | null;
    fallback?: string | null;
  } | null>(null);
  const [pgResponse, setPgResponse] = useState("");
  const [pgLoading, setPgLoading] = useState(false);
  const [providers, setProviders] = useState<string[]>([
    "groq",
    "groq-fast",
    "gemini",
  ]);

  function showToast(text: string, tone: "ok" | "err" = "ok") {
    setToast({ text, tone });
    setTimeout(() => setToast(null), 4500);
  }

  function copyText(id: string, value: string) {
    void navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const loadAll = useCallback(async () => {
    setRefreshing(true);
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
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleBootstrap() {
    showToast("Migrating & seeding database...", "ok");
    const res = await fetch("/api/admin/bootstrap", { method: "POST" });
    const data = await res.json();
    if (data.ok) {
      showToast("Database initialized & demo data seeded!");
      setNeedsBootstrap(false);
      await loadAll();
    } else {
      showToast(`Bootstrap failed: ${data.error}`, "err");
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
      showToast("Team & API key created!");
      await loadAll();
    } else {
      showToast(data.error || "Failed to create team", "err");
    }
  }

  async function handleUpdatePolicy(teamId: string, policy: string) {
    await fetch("/api/admin/teams", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: teamId, routing_policy: policy }),
    });
    showToast(`Routing policy updated to '${policy}'`);
    await loadAll();
  }

  async function handlePromotePrompt(promptId: string, versionId: string) {
    await fetch("/api/admin/prompts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: promptId, version_id: versionId }),
    });
    showToast("Prompt promoted! Active immediately with zero redeploy.");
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
    showToast("New prompt version saved!");
    await loadAll();
  }

  async function handleRunEval() {
    const prompt = prompts[0];
    const ds = datasets[0];
    if (!prompt || !ds || prompt.versions.length < 2) {
      showToast("Need at least 2 prompt versions and 1 dataset.", "err");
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
      if (!res.ok) showToast(data.error || "Eval run failed", "err");
      else showToast("Evaluation comparison completed!");
      await loadAll();
    } finally {
      setEvalLoading(false);
    }
  }

  async function handleRunAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!agentInput.trim()) return;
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
        showToast(data.error || "Agent error", "err");
      }
    } finally {
      setAgentLoading(false);
    }
  }

  async function handlePlaygroundSend(e: React.FormEvent) {
    e.preventDefault();
    setPgLoading(true);
    setPgResponse("");
    setPgMeta(null);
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

      setPgMeta({
        status: res.status,
        provider: res.headers.get("X-Tomato-Provider"),
        cache: res.headers.get("X-Tomato-Cache"),
        fallback: res.headers.get("X-Tomato-Fallback"),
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
        setPgResponse(JSON.stringify(data, null, 2));
      }
      await loadAll();
    } finally {
      setPgLoading(false);
    }
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === tab)!;

  const SidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        {/* Brand */}
        <div className="flex items-center gap-3 px-2 pt-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 text-sm font-bold text-white shadow-lg shadow-rose-600/30">
            T
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">
              Tomato AI
            </div>
            <div className="truncate text-[11px] text-slate-400">
              LLM Gateway Console
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                  active
                    ? "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? "text-rose-400" : ""}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium">
                    {item.label}
                  </div>
                  <div className="truncate text-[10px] text-slate-500">
                    {item.desc}
                  </div>
                </div>
                {active && (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Quick Demo Key Card */}
      <div className="space-y-3 border-t border-slate-800/80 pt-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Demo Gateway Key</span>
            <button
              onClick={() =>
                copyText("demo-key", "tm_demo_core_platform_key_2026")
              }
              className="flex items-center gap-1 text-rose-400 hover:text-rose-300"
            >
              {copiedId === "demo-key" ? (
                <>
                  <Check className="h-3 w-3" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy
                </>
              )}
            </button>
          </div>
          <code className="mt-1.5 block truncate rounded bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-300">
            tm_demo_core_platform_key_2026
          </code>
        </div>
        <div className="flex items-center gap-2 px-2 text-[11px] text-slate-400">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span>{providers.length} Providers Active</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-800/80 bg-slate-900/40 md:block">
        <div className="sticky top-0 h-screen">
          <SidebarContent />
        </div>
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-slate-800 bg-slate-950">
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-md">
          <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-300 hover:bg-slate-800 md:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold text-white sm:text-lg">
                  {activeNav.label}
                </h1>
                <p className="hidden truncate text-xs text-slate-400 sm:block">
                  {activeNav.desc} · OpenAI-compatible endpoint:{" "}
                  <code className="font-mono text-slate-300">
                    POST /v1/chat/completions
                  </code>
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={handleBootstrap}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <Database className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Init / Seed DB</span>
                <span className="sm:hidden">Seed</span>
              </button>
              <button
                onClick={() => void loadAll()}
                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm shadow-rose-600/30 transition hover:bg-rose-500"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>
        </header>

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs font-medium text-white shadow-2xl">
            {toast.tone === "ok" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-400" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 sm:p-6">
          {needsBootstrap && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
              <span>
                Database tables are not initialized yet. Click{" "}
                <strong>Initialize Now</strong> to create tables and seed demo
                data.
              </span>
              <button
                onClick={handleBootstrap}
                className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Initialize Now
              </button>
            </div>
          )}

          {/* ================= TAB 1: OBSERVABILITY ================= */}
          {tab === "observability" && (
            <div className="space-y-6">
              {/* KPI Grid */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Total Requests</span>
                    <Activity className="h-4 w-4 text-rose-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-white">
                    {metrics.total_requests ?? 0}
                  </div>
                  <div className="mt-1 text-xs text-sky-400">
                    {((metrics.cache_hit_rate ?? 0) * 100).toFixed(1)}% semantic
                    cache hit rate
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Latency (p50 / p95)</span>
                    <Zap className="h-4 w-4 text-amber-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-white">
                    {Math.round(metrics.p50_latency_ms ?? 0)} ms
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    p95: {Math.round(metrics.p95_latency_ms ?? 0)} ms · overhead:{" "}
                    {Math.round(metrics.avg_overhead_ms ?? 0)} ms
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Total Spend (INR)</span>
                    <Wallet className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-emerald-300">
                    ₹{(metrics.total_spend_inr ?? 0).toFixed(4)}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    Provider-reported token accounting
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Guardrails & Errors</span>
                    <ShieldCheck className="h-4 w-4 text-purple-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold text-white">
                    {metrics.total_pii_redacted ?? 0}{" "}
                    <span className="text-sm font-normal text-slate-400">
                      PII redacted
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    Error / block rate:{" "}
                    {((metrics.error_rate ?? 0) * 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Circuit Breakers + Team Spend Bars */}
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white">
                      Provider Circuit Breakers
                    </h2>
                    <Cpu className="h-4 w-4 text-slate-400" />
                  </div>
                  <div className="space-y-2.5">
                    {Object.entries(circuitBreakers).map(([name, cb]) => (
                      <div
                        key={name}
                        className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              cb.state === "CLOSED"
                                ? "bg-emerald-400"
                                : cb.state === "HALF_OPEN"
                                  ? "bg-amber-400"
                                  : "bg-rose-400"
                            }`}
                          />
                          <span className="font-mono font-medium text-slate-200">
                            {name}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            cb.state === "CLOSED"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : cb.state === "HALF_OPEN"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {cb.state} · {cb.recentFailures} fails
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 lg:col-span-2">
                  <h2 className="mb-4 text-sm font-semibold text-white">
                    Spend & Budget Utilization by Team
                  </h2>
                  <div className="space-y-3.5">
                    {spendByTeam.map((t) => {
                      const pct = Math.min(
                        100,
                        (Number(t.spend_inr) / Math.max(1, Number(t.budget_inr))) *
                          100
                      );
                      return (
                        <div
                          key={t.id}
                          className="rounded-xl border border-slate-800/70 bg-slate-950/60 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-white">
                                {t.name}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                {t.routing_policy}
                              </span>
                            </div>
                            <span className="font-mono text-emerald-300">
                              ₹{Number(t.spend_inr).toFixed(4)} / ₹
                              {Number(t.budget_inr).toFixed(0)}
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                              style={{ width: `${Math.max(pct, 1)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Async Traces Table + Clickable Detail */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Async Request Traces
                    </h2>
                    <p className="text-xs text-slate-400">
                      Click any row to inspect full redacted payload & routing
                      details
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="pb-2.5 font-medium">Team</th>
                        <th className="pb-2.5 font-medium">Provider / Model</th>
                        <th className="pb-2.5 font-medium">Status</th>
                        <th className="pb-2.5 font-medium">Latency</th>
                        <th className="pb-2.5 font-medium">Cost</th>
                        <th className="pb-2.5 font-medium">Signals</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {traces.map((tr) => (
                        <tr
                          key={tr.id}
                          onClick={() => setSelectedTrace(tr)}
                          className="cursor-pointer transition hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 font-medium text-white">
                            {tr.team_name || "-"}
                          </td>
                          <td className="py-2.5 font-mono text-slate-300">
                            {tr.selected_provider || "none"}{" "}
                            <span className="text-slate-500">
                              / {tr.selected_model || tr.requested_model}
                            </span>
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                                tr.status_code < 400
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-rose-500/15 text-rose-300"
                              }`}
                            >
                              {tr.status_code}
                            </span>
                          </td>
                          <td className="py-2.5 text-slate-300">
                            {tr.latency_ms} ms
                          </td>
                          <td className="py-2.5 font-mono text-slate-300">
                            ₹{Number(tr.cost_inr).toFixed(5)}
                          </td>
                          <td className="py-2.5 space-x-1">
                            {tr.cache_hit && (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                                CACHE HIT
                              </span>
                            )}
                            {tr.fallback_occurred && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                                FALLBACK
                              </span>
                            )}
                            {tr.pii_redacted_count > 0 && (
                              <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-medium text-purple-300">
                                PII:{tr.pii_redacted_count}
                              </span>
                            )}
                            {!tr.cache_hit &&
                              !tr.fallback_occurred &&
                              tr.pii_redacted_count === 0 && (
                                <span className="text-slate-500">—</span>
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedTrace && (
                  <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950 p-4 text-xs">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono font-semibold text-white">
                        Trace {selectedTrace.request_id}
                      </span>
                      <button
                        onClick={() => setSelectedTrace(null)}
                        className="text-slate-400 hover:text-white"
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 text-slate-400">
                          Redacted Request Preview
                        </div>
                        <div className="rounded-lg bg-slate-900 p-2.5 text-slate-200">
                          {selectedTrace.request_preview || "(empty)"}
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 text-slate-400">
                          Response / Error Preview
                        </div>
                        <div className="rounded-lg bg-slate-900 p-2.5 text-slate-200">
                          {selectedTrace.response_preview ||
                            selectedTrace.error_message ||
                            "(empty)"}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= TAB 2: TEAMS & BUDGETS ================= */}
          {tab === "teams" && (
            <div className="grid gap-6 lg:grid-cols-3">
              <form
                onSubmit={handleCreateTeam}
                className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5"
              >
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Create Product Team
                  </h2>
                  <p className="text-xs text-slate-400">
                    Generates an isolated API key with RPM, INR budget & topic
                    guardrails.
                  </p>
                </div>

                <div>
                  <label className="text-xs text-slate-400">Team Name</label>
                  <input
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="e.g. Search & Discovery"
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-400">
                    Routing Policy
                  </label>
                  <select
                    value={newTeamPolicy}
                    onChange={(e) =>
                      setNewTeamPolicy(
                        e.target.value as "cheapest" | "fastest" | "best_quality"
                      )
                    }
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                  >
                    <option value="cheapest">Cheapest (Lowest INR/token)</option>
                    <option value="fastest">Fastest (Lowest latency)</option>
                    <option value="best_quality">
                      Best Quality (Top accuracy)
                    </option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-400">RPM Limit</label>
                    <input
                      type="number"
                      value={newTeamRpm}
                      onChange={(e) => setNewTeamRpm(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">
                      Budget (INR)
                    </label>
                    <input
                      type="number"
                      value={newTeamBudget}
                      onChange={(e) => setNewTeamBudget(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm"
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
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-medium text-white transition hover:bg-rose-500"
                >
                  Create Team & Generate Key
                </button>

                {createdKey && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                    <div className="flex items-center justify-between font-semibold">
                      <span>API Key Ready</span>
                      <button
                        type="button"
                        onClick={() => copyText("new-key", createdKey)}
                        className="flex items-center gap-1 text-emerald-300 hover:underline"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedId === "new-key" ? "Copied!" : "Copy"}
                      </button>
                    </div>
                    <code className="mt-1 block break-all font-mono text-[11px]">
                      {createdKey}
                    </code>
                  </div>
                )}
              </form>

              <div className="space-y-3 lg:col-span-2">
                {teams.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-white">
                          {t.name}
                        </h3>
                        <div className="flex flex-wrap gap-2 text-xs text-slate-400">
                          <span>RPM: {t.rpm_limit}/min</span>
                          <span>·</span>
                          <span>
                            Spend: ₹{Number(t.spend_inr).toFixed(3)} / ₹
                            {Number(t.budget_inr).toFixed(0)}
                          </span>
                          <span>·</span>
                          <span>
                            Tokens: {t.tokens_used.toLocaleString()} /{" "}
                            {t.token_budget.toLocaleString()}
                          </span>
                        </div>
                        {t.blocked_topics?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {t.blocked_topics.map((topic) => (
                              <span
                                key={topic}
                                className="rounded-md bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 ring-1 ring-rose-500/20"
                              >
                                Blocked: {topic}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <select
                        value={t.routing_policy}
                        onChange={(e) =>
                          void handleUpdatePolicy(t.id, e.target.value)
                        }
                        className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200"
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

          {/* ================= TAB 3: PROMPTS & EVALS ================= */}
          {tab === "prompts" && (
            <div className="space-y-6">
              {prompts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                        <FileCode2 className="h-4 w-4 text-rose-400" />
                        {p.name}
                        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-300">
                          {p.slug}
                        </span>
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {p.description}
                      </p>
                    </div>
                    <button
                      onClick={() => void handleRunEval()}
                      disabled={evalLoading}
                      className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm shadow-indigo-600/30 transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {evalLoading
                        ? "Running Benchmark..."
                        : "Run v1 vs v2 Eval"}
                    </button>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    {p.versions.map((v) => {
                      const isActive = p.active_version_id === v.id;
                      return (
                        <div
                          key={v.id}
                          className={`rounded-xl border p-4 ${
                            isActive
                              ? "border-emerald-500/50 bg-emerald-500/5"
                              : "border-slate-800 bg-slate-950/60"
                          }`}
                        >
                          <div className="mb-2 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-white">
                                v{v.version}
                              </span>
                              {isActive && (
                                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  ACTIVE IN PROD
                                </span>
                              )}
                            </div>
                            {!isActive && (
                              <button
                                onClick={() =>
                                  void handlePromotePrompt(p.id, v.id)
                                }
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                              >
                                Promote
                              </button>
                            )}
                          </div>
                          <p className="text-xs leading-relaxed text-slate-300">
                            {v.template}
                          </p>
                          {v.variables?.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {v.variables.map((vr) => (
                                <span
                                  key={vr}
                                  className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                                >
                                  {`{{${vr}}}`}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={newTemplate}
                      onChange={(e) => setNewTemplate(e.target.value)}
                      placeholder="Write a new prompt template (supports {{variables}})..."
                      className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
                    />
                    <button
                      onClick={() => void handleAddPromptVersion(p.id)}
                      className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700"
                    >
                      Save New Version
                    </button>
                  </div>
                </div>
              ))}

              {/* Eval Results */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5">
                <h2 className="mb-3 text-sm font-semibold text-white">
                  Evaluation Benchmarks (Prompt Versions × Models)
                </h2>
                {evalRuns.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No evaluation runs yet. Click{" "}
                    <strong>Run v1 vs v2 Eval</strong> above to benchmark across
                    your configured models.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {evalRuns.map((run) => (
                      <div
                        key={run.id}
                        className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/70 p-4"
                      >
                        <div className="mb-2 text-xs font-medium text-slate-300">
                          Dataset: {run.dataset_name}
                        </div>
                        <table className="w-full min-w-[520px] text-left text-xs">
                          <thead className="border-b border-slate-800 text-slate-400">
                            <tr>
                              <th className="py-2">Version</th>
                              <th className="py-2">Provider / Model</th>
                              <th className="py-2">Accuracy</th>
                              <th className="py-2">Avg Latency</th>
                              <th className="py-2">Total Cost</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-900">
                            {(run.summary || []).map((row, idx) => (
                              <tr key={idx}>
                                <td className="py-2 font-mono font-semibold text-white">
                                  v{String(row.version)}
                                </td>
                                <td className="py-2 font-mono text-slate-300">
                                  {String(row.provider)} / {String(row.model)}
                                </td>
                                <td className="py-2 font-semibold text-emerald-300">
                                  {(Number(row.avg_accuracy) * 100).toFixed(0)}%
                                </td>
                                <td className="py-2 text-slate-300">
                                  {String(row.avg_latency_ms)} ms
                                </td>
                                <td className="py-2 font-mono text-slate-300">
                                  ₹{String(row.total_cost_inr)}
                                </td>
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

          {/* ================= TAB 4: REFUND AGENT ================= */}
          {tab === "agent" && (
            <div className="grid gap-6 lg:grid-cols-5">
              <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 lg:col-span-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Tomato Refund-Resolution Agent
                  </h2>
                  <p className="text-xs text-slate-400">
                    Routes every LLM + tool-call turn exclusively through{" "}
                    <code className="font-mono text-slate-300">
                      POST /v1/chat/completions
                    </code>
                    .
                  </p>
                </div>

                {/* One-click scenario chips */}
                <div className="flex flex-wrap gap-2">
                  {[
                    {
                      label: "ORD-1001 (Late & Cold · Eligible)",
                      text: "Hi, my order ORD-1001 arrived 90 minutes late and was cold. Can I get a refund?",
                    },
                    {
                      label: "ORD-1002 (Changed Mind · Ineligible)",
                      text: "I ordered ORD-1002 and it arrived fine, but I changed my mind. Refund please.",
                    },
                    {
                      label: "ORD-1003 (Missing Item · Eligible)",
                      text: "Missing item in order ORD-1003 — I only got 1 masala dosa instead of 2.",
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAgentInput(preset.text)}
                      className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] text-slate-300 transition hover:border-rose-500/50 hover:text-white"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleRunAgent} className="space-y-3">
                  <textarea
                    rows={3}
                    value={agentInput}
                    onChange={(e) => setAgentInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 p-3 text-sm focus:border-rose-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={agentLoading}
                    className="flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {agentLoading ? "Resolving..." : "Ask Refund Agent"}
                  </button>
                </form>

                {agentOutput && (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-400">
                        Agent Resolution
                      </span>
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                        Prompt {agentOutput.prompt_version}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-white">
                      {agentOutput.reply}
                    </p>
                    {agentOutput.tool_calls?.length > 0 && (
                      <div className="space-y-2 border-t border-slate-800 pt-3">
                        <div className="text-xs font-semibold text-slate-300">
                          Executed Tools ({agentOutput.tool_calls.length})
                        </div>
                        {agentOutput.tool_calls.map((tc, idx) => (
                          <div
                            key={idx}
                            className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 font-mono text-[11px]"
                          >
                            <div className="text-amber-300">
                              {idx + 1}. {tc.tool}({tc.arguments})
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

              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 lg:col-span-2">
                <h2 className="mb-3 text-sm font-semibold text-white">
                  Mock Orders Database
                </h2>
                <div className="space-y-2.5">
                  {orders.map((o) => (
                    <div
                      key={o.order_id}
                      className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-white">
                          {o.order_id} · ₹{o.amount_inr}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            o.status === "refunded"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          {o.status}
                        </span>
                      </div>
                      <div className="mt-1 text-slate-300">
                        {o.item_summary}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {o.issue_reported} ·{" "}
                        <span
                          className={
                            o.refund_eligible
                              ? "text-emerald-400"
                              : "text-rose-400"
                          }
                        >
                          {o.refund_eligible ? "Eligible" : "Not Eligible"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 5: PLAYGROUND & CHAOS ================= */}
          {tab === "playground" && (
            <div className="grid gap-6 lg:grid-cols-2">
              <form
                onSubmit={handlePlaygroundSend}
                className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5"
              >
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Gateway Playground
                  </h2>
                  <p className="text-xs text-slate-400">
                    Test routing, PII redaction, streaming, and chaos fallback
                    live.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPgChaos("");
                      setPgPrompt(
                        "My phone is +91-9876543210 and PAN is ABCDE1234F. Say hello!"
                      );
                    }}
                    className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] text-slate-300 hover:text-white"
                  >
                    PII Redaction Preset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPgChaos(providers[0] || "groq");
                      setPgPrompt("Confirm automatic fallback worked.");
                    }}
                    className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] text-amber-300 hover:text-amber-200"
                  >
                    Chaos Fallback Preset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPgChaos("");
                      setPgPrompt("Tell me about competitor_pricing");
                    }}
                    className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] text-rose-300 hover:text-rose-200"
                  >
                    Blocked Topic (403)
                  </button>
                </div>

                <div>
                  <label className="text-xs text-slate-400">
                    Bearer API Key
                  </label>
                  <input
                    value={pgApiKey}
                    onChange={(e) => setPgApiKey(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="text-xs text-slate-400">Model</label>
                    <input
                      value={pgModel}
                      onChange={(e) => setPgModel(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">
                      X-Tomato-Chaos Header
                    </label>
                    <select
                      value={pgChaos}
                      onChange={(e) => setPgChaos(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs"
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
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950 p-3 text-sm"
                />

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={pgStream}
                    onChange={(e) => setPgStream(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950"
                  />
                  Enable SSE Streaming (<code>stream: true</code>)
                </label>

                <button
                  type="submit"
                  disabled={pgLoading}
                  className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {pgLoading ? "Sending Request..." : "Send to Gateway"}
                </button>
              </form>

              <div className="flex flex-col rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    Gateway Response
                  </h2>
                  {pgMeta && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono ${
                          (pgMeta.status ?? 500) < 400
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        HTTP {pgMeta.status}
                      </span>
                      {pgMeta.provider && (
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-slate-200">
                          Provider: {pgMeta.provider}
                        </span>
                      )}
                      {pgMeta.cache && (
                        <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-sky-300">
                          Cache: {pgMeta.cache}
                        </span>
                      )}
                      {pgMeta.fallback === "true" && (
                        <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-amber-300">
                          FALLBACK
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <pre className="min-h-[280px] flex-1 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-200">
                  {pgResponse || "Send a request to inspect the gateway output..."}
                </pre>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
