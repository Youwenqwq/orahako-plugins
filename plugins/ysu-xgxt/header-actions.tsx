import { hasSlice, supportsPlugin, type ProviderRuntimeSnapshot } from "@orahako/academic-sdk"
import {
  isRouteActive,
  type DerivedComponentProps,
  type ObservableSource,
  type RouteLocation,
  type SlotComponent,
} from "@orahako/sdk"
import { FilterTrigger } from "@orahako/ui-primitives"
import type { XgxtDictionary } from "./dictionary"
import type { XgxtPageInject } from "./page"
import { formatTermLabel } from "./sources"
import type { XgxtViewStoreInstance } from "./view-store"

export interface XgxtHeaderActionsInject {
  readonly hooks: Pick<XgxtPageInject["hooks"], "terms" | "selectedTerm"> & {
    readonly location: ObservableSource<RouteLocation>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
  }
  readonly pluginId: string
}

export type XgxtHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  XgxtDictionary,
  undefined,
  XgxtViewStoreInstance,
  XgxtHeaderActionsInject
>

export const XgxtHeaderActions: SlotComponent<XgxtHeaderActionsProps> = (props) => {
  const location = props.useLocation()
  const provider = props.useProvider((state) => state.provider)
  const tab = props.useStore((state) => state.tab)
  const onXgxtPage = isRouteActive(location, "comprehensive", props.pluginId)

  if (
    !onXgxtPage ||
    (tab !== "result" && tab !== "radar") ||
    !hasSlice(provider, "cas") ||
    !supportsPlugin(provider?.supportedPlugins, props.pluginId)
  ) {
    return null
  }

  return <XgxtFilterTrigger {...props} />
}

function XgxtFilterTrigger({ useTerms, useSelectedTerm, t, actions }: XgxtHeaderActionsProps) {
  const { data: terms } = useTerms()
  const selected = useSelectedTerm()
  const selectedItem = terms?.find(
    (item) => selected !== null && item.year === selected.year && item.term === selected.term
  )

  return (
    <FilterTrigger
      className="md:hidden"
      label={selectedItem ? formatTermLabel(selectedItem) : t("comprehensive.title")}
      onClick={() => actions.setFilterDrawerOpen(true)}
    />
  )
}
