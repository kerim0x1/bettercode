import { useEffect, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { copyText } from "@/lib/clipboard"

export function GitCopyButton({
  value,
  label,
  showHash,
}: {
  value: string
  label: string
  showHash?: boolean
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const Icon = copied ? CheckIcon : CopyIcon
  return (
    <Button
      type="button"
      variant="ghost"
      size={showHash ? "xs" : "icon-xs"}
      className="git-copy"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={async () => setCopied(await copyText(value))}
    >
      {showHash && <code>{value.slice(0, 7)}</code>}
      <Icon className="size-3" aria-hidden="true" />
    </Button>
  )
}
