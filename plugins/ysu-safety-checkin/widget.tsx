import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import { cn, handleSpaClick, Skeleton, useIsMobile } from "@orahako/ui-primitives"
import type { SafetyCheckinDictionary } from "./dictionary"
import {
  isConfigComplete,
  type SafetyCheckinSnapshot,
  type SafetyCheckinStoreInstance,
} from "./store"

export const SAFETY_CHECKIN_SUMMARY_WIDGET_ID = "safety-checkin-summary"

export interface SafetyCheckinWidgetInject {
  readonly hooks: {
    readonly storeHydrated: ObservableSource<boolean>
    readonly checkin: ObservableSource<SafetyCheckinSnapshot>
  }
  readonly href: string
  readonly openCheckin: () => void
  readonly openSettings: () => void
}

export type SafetyCheckinWidgetProps = DerivedComponentProps<
  Record<string, never>,
  SafetyCheckinDictionary,
  undefined,
  SafetyCheckinStoreInstance,
  SafetyCheckinWidgetInject
>

export const SafetyCheckinSummaryWidget: SlotComponent<SafetyCheckinWidgetProps> = (props) => {
  const { t, useStore, href, openCheckin, openSettings } = props
  const storeHydrated = props.useStoreHydrated()
  const snapshot = props.useCheckin()
  const compact = useIsMobile()

  const username = useStore((s) => s.username)
  const password = useStore((s) => s.password)
  const gridId = useStore((s) => s.gridId)
  const latitude = useStore((s) => s.latitude)
  const longitude = useStore((s) => s.longitude)

  const configured = isConfigComplete({
    username,
    password,
    gridId,
    latitude,
    longitude,
    cookieJarJson: "",
  })

  const valueClass = compact
    ? "text-[15px] leading-snug font-semibold tabular-nums"
    : "text-lg leading-snug font-semibold tabular-nums"

  const grids = snapshot.grids
  const hasGrids = grids.length > 0
  const allDone = hasGrids && grids.every((g) => g.done)
  const pendingCount = grids.filter((g) => !g.done).length

  let valueNode: React.ReactNode
  if (!storeHydrated || (configured && !hasGrids && snapshot.isLoading)) {
    valueNode = (
      <Skeleton
        className={compact ? "h-5 w-12" : "h-6 w-14"}
        aria-label={t("checkin.widgetLoading")}
      />
    )
  } else if (!configured) {
    valueNode = <span className={cn(valueClass, "text-muted-foreground")}>{t("checkin.widgetSetup")}</span>
  } else if (!hasGrids) {
    valueNode = (
      <span className={cn(valueClass, "text-muted-foreground")}>{t("checkin.widgetUnknown")}</span>
    )
  } else if (allDone) {
    valueNode = <span className={cn(valueClass, "text-primary")}>{t("checkin.widgetDone")}</span>
  } else {
    valueNode = (
      <span className={cn(valueClass, "text-foreground")}>
        {grids.length > 1
          ? t("checkin.widgetPendingCount", { count: String(pendingCount) })
          : t("checkin.widgetPending")}
      </span>
    )
  }

  return (
    <a
      href={href}
      data-overview-safety-checkin-summary={compact ? "compact" : "inline"}
      data-overview-summary-item=""
      onClick={(event) => handleSpaClick(event, configured ? openCheckin : openSettings)}
      className="flex min-w-0 flex-col gap-0.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {valueNode}
      <span data-overview-summary-label="" className="truncate text-xs text-muted-foreground">
        {t("checkin.widgetTitle")}
      </span>
    </a>
  )
}
