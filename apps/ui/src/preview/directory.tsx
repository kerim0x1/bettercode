import { useMemo } from "react"
import type { UiProvider } from "@/lib/provider-types"
import { showDirectory, useDemo } from "./demo"
import { SampleTabContext } from "./sample-context"
import { sampleTab } from "./sample-panes"
import { withDemoModels } from "./demo-providers"
import Integrations from "./integrations"
import { Skills } from "./skills"
import "./studio.css"
import "./integrations.css"

export default function PreviewDirectory({
  page,
  providers,
  cwd,
}: {
  page: "integrations" | "skills"
  providers: UiProvider[]
  cwd?: string | null
}) {
  const available = useMemo(() => withDemoModels(providers), [providers])
  const id = useDemo((s) => s.id)
  if (page === "skills") return <Skills onClose={() => showDirectory(null)} />
  return (
    <SampleTabContext.Provider value={sampleTab(id).id}>
      <Integrations providers={available} cwd={cwd} inline />
    </SampleTabContext.Provider>
  )
}
