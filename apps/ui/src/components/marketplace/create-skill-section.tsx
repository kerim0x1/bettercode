/**
 * Create skill: name it, describe it, let the agent draft the SKILL.md or
 * write it by hand, then save. Generation is one call to the backend's
 * text pipeline (`generateSkillContent`), which picks the model itself.
 */

import { useState } from "react"
import { toast } from "sonner"
import { CheckIcon, Loader2Icon, WandSparklesIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { generateSkillContent } from "@/services/backend/chatApi"
import { getElectronApi } from "@/services/ipc-facade"

const PLACEHOLDER =
  "---\nname: my-skill\ndescription: When the agent should use this skill\n---\n\n# My skill\n\n## Rules\n1. …\n\n## Examples\n…"

function skillId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor: string
  children: string
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 block text-[11px] font-medium text-muted-foreground"
    >
      {children}
    </label>
  )
}

export function CreateSkillSection({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState("")
  const [prompt, setPrompt] = useState("")
  const [content, setContent] = useState("")
  const [version, setVersion] = useState("1.0")
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = skillId(name)

  const generate = async () => {
    if (!name.trim() || !prompt.trim()) return
    setGenerating(true)
    setError(null)
    try {
      const result = await generateSkillContent({
        name: name.trim(),
        requirements: prompt.trim(),
      })
      setContent(result.content)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  const save = async () => {
    if (!id || !content.trim()) return
    setSaving(true)
    try {
      const res = await getElectronApi()?.skillSave?.({
        id,
        name: name.trim(),
        version: version.trim() || "1.0",
        isPublic: false,
        content,
      })
      if (res && !res.ok) throw new Error(res.error || "Save failed")
      toast.success(`${name.trim()} saved`, {
        description: "Claude Code and Codex pick it up in their next session.",
      })
      onSaved()
    } catch (err) {
      toast.error("Couldn't save the skill", {
        description: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
        <div>
          <FieldLabel htmlFor="create-skill-name">Name</FieldLabel>
          <Input
            id="create-skill-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Release notes writer"
            className="h-8 rounded-lg text-xs"
          />
          <p className="mt-1 h-4 text-[10.5px] text-muted-foreground">
            {id ? (
              <>
                Saved as <span className="font-mono">{id}</span>
              </>
            ) : null}
          </p>
        </div>
        <div>
          <FieldLabel htmlFor="create-skill-version">Version</FieldLabel>
          <Input
            id="create-skill-version"
            value={version}
            onChange={(event) => setVersion(event.target.value)}
            className="h-8 rounded-lg font-mono text-xs"
          />
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="create-skill-prompt">
          What should it do?
        </FieldLabel>
        <Textarea
          id="create-skill-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="When I ask for release notes, read the merged pull requests since the last tag and write grouped, user-facing notes…"
          rows={3}
          className="rounded-lg text-xs"
        />
        <div className="mt-2 flex items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            className="h-8 rounded-lg"
            onClick={() => void generate()}
            disabled={generating || !name.trim() || !prompt.trim()}
          >
            {generating ? (
              <Loader2Icon className="animate-spin" />
            ) : (
              <WandSparklesIcon />
            )}
            {generating
              ? "Writing…"
              : content
                ? "Write again"
                : "Write it for me"}
          </Button>
          <span className="text-[11px] text-muted-foreground">
            {error
              ? `Couldn't write it: ${error}`
              : "Or write the skill yourself below."}
          </span>
        </div>
      </div>

      <div className="flex min-h-[260px] flex-1 flex-col">
        <FieldLabel htmlFor="create-skill-content">SKILL.md</FieldLabel>
        <Textarea
          id="create-skill-content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder={PLACEHOLDER}
          disabled={generating}
          className="min-h-0 flex-1 resize-none rounded-lg font-mono text-xs leading-relaxed"
        />
      </div>

      <div className="flex items-center justify-end gap-3">
        <span className="text-[11px] text-muted-foreground">
          Saved to BetterC0de and copied into the CLIs' skill folders.
        </span>
        <Button
          size="sm"
          className="h-8 rounded-lg"
          onClick={() => void save()}
          disabled={saving || !id || !content.trim()}
        >
          {saving ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
          Save skill
        </Button>
      </div>
    </div>
  )
}
