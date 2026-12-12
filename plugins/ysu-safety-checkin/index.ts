import { ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import {
  definePlugin,
  loadNativeCapabilities,
  validatePluginManifest,
  type PluginNativeService,
} from "@orahako/sdk"
import { formatCoordinate } from "./client"
import { safetyCheckinDictionary, type SafetyCheckinDictionary } from "./dictionary"
import manifest from "./manifest.json"
import {
  SafetyCheckinHeaderActions,
  SafetyCheckinPage,
  type SafetyCheckinHeaderActionsInject,
  type SafetyCheckinPageInject,
  type SafetyCheckinPageProps,
} from "./page"
import {
  SafetyCheckinSettingsPage,
  type SafetyCheckinSettingsPageInject,
  type SafetyCheckinSettingsPageProps,
} from "./settings-page"
import "./slots"
import {
  createSafetyCheckinController,
  safetyCheckinStore,
  type SafetyCheckinController,
  type SafetyCheckinSnapshot,
  type SafetyCheckinStoreInstance,
  type SafetyCheckinStoreState,
  type StartupCheckOutcome,
} from "./store"
import {
  SAFETY_CHECKIN_SUMMARY_WIDGET_ID,
  SafetyCheckinSummaryWidget,
  type SafetyCheckinWidgetInject,
  type SafetyCheckinWidgetProps,
} from "./widget"
import type {
  SafetyCheckinCoordinates,
  SafetyCheckinCredentials,
  SafetyCheckinFailure,
  SafetyCheckinSubmitPayload,
  SafetyCheckinSubmitResult,
  SafetyGridItem,
} from "./types"

const NATIVE_GEOLOCATION_CAPABILITY = "native.geolocation@1"
const GEOLOCATION_TIMEOUT_MS = 12_000

interface NativePositionResult {
  readonly coords?: {
    readonly latitude?: number
    readonly longitude?: number
  }
}

async function resolveCurrentCoordinates(
  native?: PluginNativeService
): Promise<SafetyCheckinCoordinates> {
  if (native?.isNative) {
    await loadNativeCapabilities().catch(() => {})
    if (native.capabilities.has(NATIVE_GEOLOCATION_CAPABILITY)) {
      const position = await native.capabilities.invoke<NativePositionResult>(
        NATIVE_GEOLOCATION_CAPABILITY,
        "getCurrentPosition",
        {
          enableHighAccuracy: true,
          timeout: GEOLOCATION_TIMEOUT_MS,
          maximumAge: 0,
        }
      )
      const lat = position?.coords?.latitude
      const lon = position?.coords?.longitude
      if (typeof lat === "number" && typeof lon === "number") {
        const formattedLat = formatCoordinate(String(lat), "lat")
        const formattedLon = formatCoordinate(String(lon), "lon")
        if (formattedLat && formattedLon) {
          return { latitude: formattedLat, longitude: formattedLon }
        }
      }
    }
  }

  if (typeof navigator !== "undefined" && "geolocation" in navigator && navigator.geolocation) {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: GEOLOCATION_TIMEOUT_MS,
        maximumAge: 0,
      })
    })
    const formattedLat = formatCoordinate(String(pos.coords.latitude), "lat")
    const formattedLon = formatCoordinate(String(pos.coords.longitude), "lon")
    if (formattedLat && formattedLon) {
      return { latitude: formattedLat, longitude: formattedLon }
    }
  }

  throw new Error("Geolocation unavailable")
}

export const SAFETY_CHECKIN_PLUGIN_ID = "ysu.safety-checkin"

export type {
  SafetyCheckinController,
  SafetyCheckinCredentials,
  SafetyCheckinDictionary,
  SafetyCheckinFailure,
  SafetyCheckinHeaderActionsInject,
  SafetyCheckinPageInject,
  SafetyCheckinPageProps,
  SafetyCheckinSettingsPageInject,
  SafetyCheckinSettingsPageProps,
  SafetyCheckinSnapshot,
  SafetyCheckinStoreInstance,
  SafetyCheckinStoreState,
  SafetyCheckinSubmitPayload,
  SafetyCheckinSubmitResult,
  SafetyCheckinWidgetInject,
  SafetyCheckinWidgetProps,
  SafetyGridItem,
  StartupCheckOutcome,
}

export const safetyCheckinPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "storage", "http"] as const,
  optionalInject: ["native", "overview"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, storage, http } = ctx
    const native = ctx.native
    const overview = ctx.overview
    i18n.register(safetyCheckinDictionary)

    const openIndex = (): void => {
      router.push({ pluginId: SAFETY_CHECKIN_PLUGIN_ID, pageId: "index" })
    }

    const openSettings = (): void => {
      router.push({ pluginId: SAFETY_CHECKIN_PLUGIN_ID, pageId: "settings" })
    }

    const store = safetyCheckinStore.create(storage)
    const controller = createSafetyCheckinController({
      store,
      http,
      onStartupCheck: (outcome) => {
        if (outcome.kind === "done") return
        if (outcome.kind === "pending") {
          const message = outcome.firstPendingName
            ? i18n.t("checkin.startupPendingGridToast", { name: outcome.firstPendingName })
            : i18n.t("checkin.startupPendingToast")
          toast.warning(message, {
            action: {
              label: i18n.t("checkin.startupActionCheckin"),
              onClick: openIndex,
            },
          })
          return
        }
        toast.warning(i18n.t("checkin.startupUnknownToast"), {
          action: {
            label: i18n.t("checkin.startupActionView"),
            onClick: openIndex,
          },
        })
      },
    })

    ui.registerPage(
      {
        id: "index",
        route: "safety-checkin",
        title: "安全打卡",
        titleKey: "checkin.title",
        requiresProvider: false,
        dictionary: safetyCheckinDictionary,
        store,
        pullRefresh: { onRefresh: () => controller.refresh() },
        inject: (): SafetyCheckinPageInject => ({
          hooks: {
            storeHydrated: store.hydrated,
            checkin: controller.state,
          },
          openSettings,
          refresh: () => controller.refresh(),
          selectGrid: (id) => controller.selectGrid(id),
          submit: (input) => controller.submit(input),
          loadPhotoUrl: (photoPath) => controller.loadPhotoUrl(photoPath),
        }),
      },
      SafetyCheckinPage
    )

    ui.registerPage(
      {
        id: "settings",
        title: "打卡设置",
        titleKey: "checkin.settingsTitle",
        parent: "index",
        requiresProvider: false,
        dictionary: safetyCheckinDictionary,
        store,
        inject: (): SafetyCheckinSettingsPageInject => ({
          saveAndVerify: (input) => controller.saveAndVerify(input),
          locateCurrent: () => resolveCurrentCoordinates(native),
          clearConfig: () => controller.clearConfig(),
          goBack: () => {
            router.back()
          },
        }),
      },
      SafetyCheckinSettingsPage
    )

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "safety-checkin-header-actions",
          slot: "shell.header.actions",
          dictionary: safetyCheckinDictionary,
          inject: (): SafetyCheckinHeaderActionsInject => ({
            hooks: {
              location: router.current,
            },
            pluginId: SAFETY_CHECKIN_PLUGIN_ID,
            openSettings,
          }),
        },
        SafetyCheckinHeaderActions
      )
    )

    ui.registerNavigation({
      id: "safety-checkin",
      title: "安全打卡",
      titleKey: "checkin.nav",
      page: "index",
      icon: ShieldCheck,
      group: "extras",
      order: 45,
    })

    overview?.registerWidget(
      {
        id: SAFETY_CHECKIN_SUMMARY_WIDGET_ID,
        title: "安全打卡",
        titleKey: "checkin.widgetTitle",
        description: "在总览页显示今日网格安全打卡状态。",
        descriptionKey: "checkin.widgetDesc",
        icon: ShieldCheck,
        region: "summary",
        defaultVisible: true,
        order: 40,
        dictionary: safetyCheckinDictionary,
        store,
        inject: (): SafetyCheckinWidgetInject => ({
          hooks: {
            storeHydrated: store.hydrated,
            checkin: controller.state,
          },
          href: router.href({ route: "safety-checkin" }),
          openCheckin: openIndex,
          openSettings,
        }),
      },
      SafetyCheckinSummaryWidget
    )

    overview?.onRefresh?.(() => controller.refresh())

    ctx.effect(() => () => {
      controller.dispose()
      store.dispose()
    })
  },
})

export default safetyCheckinPlugin
