import { assetUrl } from "@/lib/asset-url"
import { ChartColumn, FileText, GitBranch, Triangle, Zap } from "lucide-react"

const marks = {
  GitHub: "services/github",
  Linear: "services/linear",
  Stripe: "services/stripe",
  Supabase: "services/supabase",
  Cloudflare: "services/cloudflare",
  Docker: "services/docker",
  Gemini: "providers/gemini",
  Cursor: "providers/cursor",
  Notion: "services/notion",
  Figma: "services/figma",
  Vercel: "services/vercel",
  Claude: "providers/claude",
  OpenAI: "providers/openai",
  X: "providers/x",
}
export function Mark({ name }: { name: string }) {
  const path = Object.hasOwn(marks, name)
    ? marks[name as keyof typeof marks]
    : null
  return (
    <span aria-hidden="true" className="source-mark" data-mark={name}>
      {path ? (
        <img alt="" src={assetUrl("icons/" + path + ".svg")} />
      ) : name === "Slack" ? (
        <svg viewBox="0 0 16 16" fill="currentColor">
          {["#d13457", "#e3a32f", "#279d69", "#9974bd"].map((fill, i) => (
            <g key={fill} transform={"rotate(" + 90 * i + " 8 8)"} fill={fill}>
              <rect x="1" y="5" width="6.4" height="2.55" rx="1.25" />
              <path d="M7.4 4.2H6a1.35 1.35 0 1 1 1.4-1.35Z" />
            </g>
          ))}
        </svg>
      ) : name === "Pulse" ? (
        <Triangle fill="currentColor" />
      ) : name === "Analytics" ? (
        <ChartColumn />
      ) : name === "Git" ? (
        <GitBranch />
      ) : name === "Worker" ? (
        <Zap />
      ) : name === "Report" ? (
        <FileText />
      ) : name === "Google Flights" ? (
        "G"
      ) : name === "Airbnb" ? (
        <svg
          viewBox="0 0 16 16"
          stroke="currentColor"
          strokeWidth="1.25"
          fill="none"
        >
          <path d="M8 11.6C6 9.5 5.3 7 8 7s2 2.5 0 4.6C6.5 13.2 4.4 15.4 2.5 14S1.7 10.1 3.2 7L5.6 2.5C6.7.6 9.3.6 10.4 2.5L12.8 7C14.3 10.1 15.4 12.6 13.5 14S9.5 13.2 8 11.6Z" />
        </svg>
      ) : (
        name[0]
      )}
    </span>
  )
}
export function DotMark({ tone = 0 }: { tone?: number }) {
  return (
    <span className="agent-glyph" data-tone={tone % 5} aria-hidden="true" />
  )
}
