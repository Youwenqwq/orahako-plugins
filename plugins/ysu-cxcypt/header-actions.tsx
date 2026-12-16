import { hasSlice, type ProviderRuntimeSnapshot } from "@orahako/academic-sdk"
import {
  isRouteActive,
  type DerivedComponentProps,
  type ObservableSource,
  type RouteLocation,
  type SlotComponent,
} from "@orahako/sdk"
import { FilterTrigger } from "@orahako/ui-primitives"
import { getCxcyptBatchFilters } from "./batch-filters"
import type { CxcyptUiStoreInstance } from "./controller"
import type { CxcyptDictionary } from "./dictionary"
import type { CxcyptPageInject } from "./page"

export interface CxcyptHeaderActionsInject {
  readonly hooks: Pick<CxcyptPageInject["hooks"], "batches"> & {
    readonly location: ObservableSource<RouteLocation>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
  }
  readonly pluginId: string
}

type CxcyptHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  CxcyptDictionary,
  undefined,
  CxcyptUiStoreInstance,
  CxcyptHeaderActionsInject
>

export const CxcyptHeaderActions: SlotComponent<CxcyptHeaderActionsProps> = (props) => {
  const location = props.useLocation()
  const provider = props.useProvider((state) => state.provider)
  const tab = props.useStore((state) => state.tab)
  const onCxcyptPage = isRouteActive(location, "cxcypt", props.pluginId)

  if (!onCxcyptPage || tab !== "records" || !hasSlice(provider, "cas")) return null
  return <CxcyptFilterTrigger {...props} />
}

function CxcyptFilterTrigger({ useBatches, useStore, actions, t }: CxcyptHeaderActionsProps) {
  const { data: batches } = useBatches()
  const batch = useStore((state) => state.batch)
  if (!batches?.length) return null

  const { activeLabel } = getCxcyptBatchFilters(batches, batch, t)
  return (
    <FilterTrigger
      className="md:hidden"
      label={activeLabel}
      onClick={() => actions.setFilterDrawerOpen(true)}
    />
  )
}
