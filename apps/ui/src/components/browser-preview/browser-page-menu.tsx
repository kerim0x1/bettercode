import { AppWindowIcon, CheckIcon, ChevronDownIcon } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { displayAddress, pageLabel } from "@/lib/browser-address"
import { recentPages, useBrowserStore } from "@/lib/browser-store"
import { BrowserPageIcon } from "./browser-page-icon"

/** Reuse an open guest when possible. Only a recent page opens a new URL
 * in the current tab, through the same navigation path as the address bar. */
export function BrowserPageMenu({
  onNavigate,
}: {
  onNavigate: (url: string) => void
}) {
  const tabs = useBrowserStore((state) => state.tabs)
  const activeTab = useBrowserStore((state) => state.activeTabId)
  const history = useBrowserStore((state) => state.history)
  const recent = recentPages(history)
    .filter((page) => !tabs.some((tab) => tab.url === page.url))
    .slice(0, 4)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Choose browser page"
          title="Open tabs and recent pages"
        >
          <ChevronDownIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={7}
        className="preview-menu w-[min(17rem,calc(100vw-1rem))]"
      >
        <DropdownMenuLabel>Open tabs</DropdownMenuLabel>
        {tabs.map((tab) => (
          <DropdownMenuItem
            key={tab.id}
            aria-current={tab.id === activeTab ? "page" : undefined}
            title={tab.url ?? pageLabel(tab)}
            onSelect={() => useBrowserStore.getState().activateTab(tab.id)}
          >
            <BrowserPageIcon src={tab.favicon} />
            <span className="min-w-0 flex-1 truncate">
              {pageLabel(tab)}
              {tab.url && tab.title && (
                <small className="preview-menu-hint truncate">
                  {displayAddress(tab.url)}
                </small>
              )}
            </span>
            {tab.id === activeTab && <CheckIcon />}
          </DropdownMenuItem>
        ))}
        {recent.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Recent pages</DropdownMenuLabel>
            {recent.map((page) => (
              <DropdownMenuItem
                key={page.url}
                title={page.url}
                onSelect={() => onNavigate(page.url)}
              >
                <BrowserPageIcon src={page.favicon} />
                <span className="min-w-0 truncate">
                  {pageLabel(page)}
                  {page.title && (
                    <small className="preview-menu-hint truncate">
                      {displayAddress(page.url)}
                    </small>
                  )}
                </span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useBrowserStore.getState().openTab()}>
          <AppWindowIcon /> Open browser start page
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
