import { useMemo } from "react"
import type { UiProvider } from "@/lib/provider-types"
import type { FavoriteEntry } from "./chat-composer-types"
import { providerGroup } from "./model-provider-groups"

function isCli(provider: UiProvider) {
  return providerGroup(provider) === "CLI"
}

// Restrict selectable entries without changing a saved thread or its favorites.
export function useModelMenu({
  providers,
  currentProvider,
  favoriteEntries,
}: {
  providers: UiProvider[]
  currentProvider?: UiProvider
  favoriteEntries?: FavoriteEntry[]
}) {
  return {
    providers: useMemo(() => providers.filter(isCli), [providers]),
    currentProvider:
      currentProvider && isCli(currentProvider) ? currentProvider : undefined,
    favoriteEntries: useMemo(
      () => favoriteEntries?.filter(({ provider }) => isCli(provider)) ?? [],
      [favoriteEntries]
    ),
  }
}
