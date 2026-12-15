import { useState } from "react"
import { ImportIcon, MonitorIcon } from "lucide-react"
import { SettingsRow } from "@/components/settings/atoms"
import { BrandMarks } from "@/components/settings/brand-mark"
import { Button } from "@/components/ui/button"
import { IMPORT_SOURCES } from "@/lib/conversation-import"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { hasElectronApi } from "@/services/ipc-facade"
import { ConversationImportDialog } from "./conversation-import-dialog"

/**
 * Settings → General → Chats & History: opens the conversation import
 * picker. The sessions live on the desktop's own disk, so a paired browser
 * only says where this is done.
 */
export function ConversationImportSettingsRow() {
  const [open, setOpen] = useState(false)
  const desktop = hasElectronApi() && !isRemoteRuntime()

  if (!desktop) {
    return (
      <SettingsRow
        icon={<MonitorIcon />}
        label="Import chats from T3 Code, Codex and Claude Code"
        description="Managed in the BetterC0de desktop app."
      >
        {null}
      </SettingsRow>
    )
  }

  return (
    <SettingsRow
      icon={<ImportIcon />}
      label="Import chats"
      description={
        <>
          Choose local chats from T3 Code, Codex and Claude Code, or
          automatically import new ones.
          <BrandMarks ids={IMPORT_SOURCES} className="mt-1.5 flex gap-2" />
        </>
      }
    >
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Import chats…
      </Button>
      <ConversationImportDialog open={open} onOpenChange={setOpen} />
    </SettingsRow>
  )
}
