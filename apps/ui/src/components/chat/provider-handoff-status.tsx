import { useState } from "react"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  ClipboardListIcon,
  FileTextIcon,
  HistoryIcon,
  ListCollapseIcon,
  TerminalIcon,
} from "lucide-react"
import { AgentActivityOrb } from "@/components/ai-elements/agent-activity"
import { MessageResponse } from "@/components/ai-elements/message"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import type { ProviderHandoffEntry } from "@/lib/provider-handoff"
import { readRecordedHandoff } from "@/lib/recorded-handoff"
import { cn } from "@/lib/utils"
import { getModelInfo } from "@/lib/get-model-info"
import { builtinProviders } from "@/lib/builtin-providers"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { formatTime } from "@/lib/format"
import { ToolCopyButton } from "@/preview/affect/tool-call-card"
import { RecordedHandoffView } from "./recorded-handoff"
import "./provider-handoff.css"

type HandoffProps = {
  entry: ProviderHandoffEntry
  workspaceRoot?: string | null
}

function providerName(providerKind: string): string {
  return formatProviderActivityLabel({ providerKind }).replace(/ CLI$/, "")
}

function providerLogo(kind?: string): string {
  const key = kind?.toLowerCase().replace(/[-_]/g, "")
  return (
    builtinProviders.find(
      (provider) =>
        (provider.providerKind ?? provider.id)
          .toLowerCase()
          .replace(/[-_]/g, "") === key
    )?.logo ?? ""
  )
}

function HandoffLogo({ logo }: { logo: string }) {
  return (
    <span className="handoff-logo" aria-hidden="true">
      {logo ? (
        <img
          src={logo}
          alt=""
          className={cn(
            "object-contain",
            logoNeedsDarkInvert(logo) && "dark:invert"
          )}
        />
      ) : (
        <TerminalIcon />
      )}
    </span>
  )
}

function TransferRoute({ entry }: { entry: ProviderHandoffEntry }) {
  if (!entry.sourceProvider || !entry.targetProvider) return null
  const model = getModelInfo(entry.sourceModel)
  const from = model?.name ?? providerName(entry.sourceProvider)
  const to = providerName(entry.targetProvider)
  return (
    <div className="handoff-route">
      <dl>
        <dt>Previous model</dt>
        <dd title={from}>
          <HandoffLogo
            logo={model?.logo || providerLogo(entry.sourceProvider)}
          />
          <span>{from}</span>
        </dd>
      </dl>
      <div aria-hidden="true" className="handoff-link">
        <ArrowRightIcon />
      </div>
      <dl>
        <dt>Next provider</dt>
        <dd title={to}>
          <HandoffLogo logo={providerLogo(entry.targetProvider)} />
          <span>{to}</span>
        </dd>
      </dl>
    </div>
  )
}

function Summary({
  text,
  workspaceRoot,
}: {
  text: string
  workspaceRoot?: string | null
}) {
  const [whole, setWhole] = useState(false)
  const excerpt = text.split("\n", 11).slice(0, 10).join("\n").slice(0, 720)
  // Prefer ending at a paragraph boundary. If the first paragraph is
  // longer than the preview, don't parse a fragment of a link as Markdown.
  const boundary = excerpt.lastIndexOf("\n\n")
  const sample =
    excerpt === text || boundary < 1 ? excerpt : excerpt.slice(0, boundary)
  const collapsed = !whole && sample !== text
  return (
    <>
      {collapsed && boundary < 1 ? (
        <p className="handoff-entry-text">{sample.trimEnd()}…</p>
      ) : (
        <MessageResponse workspaceRoot={workspaceRoot}>
          {collapsed ? sample : text}
        </MessageResponse>
      )}
      {sample !== text && (
        <Button
          variant="link"
          size="sm"
          className="handoff-more"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
        >
          {whole ? "Show less" : "Read full summary"}
        </Button>
      )}
    </>
  )
}

export function ProviderHandoffOverview({
  entry,
  workspaceRoot,
}: HandoffProps) {
  const [original, setOriginal] = useState(false)
  const text = entry.summary ?? ""
  const record = readRecordedHandoff(text)
  const count = record?.messages.length ?? 0
  return (
    <section
      aria-label="Previous context overview"
      className="handoff-overview"
    >
      <TransferRoute entry={entry} />
      <div className="handoff-body">
        <div className="handoff-toolbar">
          <div>
            {original ? (
              <FileTextIcon />
            ) : record ? (
              <HistoryIcon />
            ) : (
              <ClipboardListIcon />
            )}
            {original
              ? "Original context"
              : record
                ? "Conversation"
                : "Summary"}
            {record && !original && count > 0 && (
              <span className="handoff-count">
                {record.total && record.total > count
                  ? count + " of " + record.total
                  : count}{" "}
                {count === 1 && (!record.total || record.total === 1)
                  ? "message"
                  : "messages"}
              </span>
            )}
          </div>
          <ToolCopyButton label="context" text={text} />
        </div>
        {original ? (
          <pre className="handoff-original" tabIndex={0}>
            {text}
          </pre>
        ) : record ? (
          <RecordedHandoffView
            record={record}
            source={providerName(entry.sourceProvider ?? record.provider)}
          />
        ) : (
          <Summary text={text} workspaceRoot={workspaceRoot} />
        )}
      </div>
      <footer>
        <Button
          type="button"
          className="handoff-toggle"
          size="sm"
          variant="ghost"
          aria-pressed={original}
          onClick={() => setOriginal(!original)}
        >
          {original ? <ListCollapseIcon /> : <FileTextIcon />}
          {original ? "Show overview" : "View original"}
        </Button>
        {Number.isFinite(Date.parse(entry.createdAt)) && (
          <time
            dateTime={entry.createdAt}
            title={new Date(entry.createdAt).toLocaleString()}
          >
            Saved at {formatTime(entry.createdAt)}
          </time>
        )}
      </footer>
    </section>
  )
}

export function ProviderHandoffStatus(props: HandoffProps) {
  const { entry } = props
  const { sourceProvider: source, targetProvider: target, status } = entry
  const transition =
    source && target
      ? providerName(source) + " → " + providerName(target)
      : null
  if (status !== "completed") {
    const busy = status === "compacting"
    return (
      <span
        role="status"
        data-context-state={status}
        className="handoff-status"
      >
        {busy ? (
          <AgentActivityOrb state="solving" />
        ) : (
          <AlertCircleIcon aria-hidden="true" />
        )}
        <span className={busy ? "agent-activity-text" : undefined}>
          {(transition ? transition + " · " : "") +
            (busy
              ? "Compacting previous context…"
              : "Context handoff " + status)}
        </span>
      </span>
    )
  }
  const available = !!entry.summary?.trim()
  return (
    <Collapsible
      defaultOpen={false}
      className="handoff"
      data-context-state={status}
    >
      <CollapsibleTrigger className="handoff-trigger" disabled={!available}>
        <CircleCheckIcon aria-hidden="true" className="handoff-check" />
        <span>Context Compacted</span>
        {source && target && (
          <span className="handoff-transfer" title={transition ?? undefined}>
            <HandoffLogo logo={providerLogo(source)} />
            <span>{providerName(source)}</span>
            <ArrowRightIcon aria-hidden="true" />
            <HandoffLogo logo={providerLogo(target)} />
            <span>{providerName(target)}</span>
          </span>
        )}
        {available && (
          <ChevronDownIcon aria-hidden="true" className="handoff-chevron" />
        )}
      </CollapsibleTrigger>
      {available && (
        <CollapsibleContent className="betterc0de-collapsible-content">
          <ProviderHandoffOverview {...props} />
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}
