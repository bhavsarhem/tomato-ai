import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tomato AI Platform — Internal LLM Gateway & Control Plane",
  description:
    "OpenAI-compatible LLM Gateway, Resilience, Guardrails, Semantic Cache, Observability, Prompt Evals & Refund Agent.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
