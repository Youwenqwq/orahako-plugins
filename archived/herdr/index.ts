import { Terminal } from "lucide-react"
import { toast } from "sonner"
import {
  createObservableSource,
  definePlugin,
  postLocalNotification,
  validatePluginManifest,
} from "@orahako/sdk"
import { herdrDictionary, type HerdrDictionary } from "./dictionary"
import manifest from "./manifest.json"
import {
  HerdrHeaderActions,
  HerdrPage,
  type HerdrHeaderActionsInject,
  type HerdrPageInject,
  type HerdrPageProps,
} from "./page"
import "./slots"
import { formatPaneTitle } from "./space-layout"
import {
  createHerdrController,
  herdrSettingsStore,
  type HerdrAgentTransitionEvent,
  type HerdrConsoleSnapshot,
  type HerdrController,
  type HerdrSettingsState,
  type HerdrSettingsStoreInstance,
} from "./store"
import type {
  HerdrAgentInfo,
  HerdrAgentStatus,
  HerdrConnectionState,
  HerdrHealthResponse,
  HerdrPaneFilter,
  HerdrPaneInfo,
  HerdrPaneReadResult,
  HerdrReadMode,
  HerdrSessionSnapshot,
  HerdrSplitDirection,
  HerdrTabInfo,
  HerdrWorkspaceInfo,
} from "./types"

export const HERDR_PLUGIN_ID = "youwen.herdr"

export type {
  HerdrAgentInfo,
  HerdrAgentStatus,
  HerdrConnectionState,
  HerdrConsoleSnapshot,
  HerdrController,
  HerdrDictionary,
  HerdrHeaderActionsInject,
  HerdrHealthResponse,
  HerdrPageInject,
  HerdrPageProps,
  HerdrPaneFilter,
  HerdrPaneInfo,
  HerdrPaneReadResult,
  HerdrReadMode,
  HerdrSessionSnapshot,
  HerdrSettingsState,
  HerdrSettingsStoreInstance,
  HerdrSplitDirection,
  HerdrTabInfo,
  HerdrWorkspaceInfo,
}

export const herdrPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "storage"] as const,
  optionalInject: ["native"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, storage, native } = ctx
    i18n.register(herdrDictionary)

    const settingsStore = herdrSettingsStore.create(storage)
    const settingsOpen = createObservableSource(false)

    const openConsole = (): void => {
      router.push({ pluginId: HERDR_PLUGIN_ID, pageId: "index" })
    }

    const handleAgentTransition = (event: HerdrAgentTransitionEvent): void => {
      if (!settingsStore.source.getSnapshot().notifyOnComplete) return
      const isZh = i18n.locale.getSnapshot().startsWith("zh")
      const paneTitle = formatPaneTitle(event.pane)
      const title =
        event.kind === "blocked"
          ? isZh
            ? "Herdr · Agent 等待确认"
            : "Herdr · Agent needs confirmation"
          : isZh
            ? "Herdr · Agent 已完成任务"
            : "Herdr · Agent finished task"
      const body = `${event.workspaceLabel} · ${paneTitle} (${event.pane.pane_id})`
      const viewLabel = isZh ? "查看" : "View"

      const jumpToPane = () => {
        openConsole()
        void controller.selectPane(event.pane.pane_id)
      }

      // 1. In-app Orahako toast notification (always visible inside Orahako)
      if (event.kind === "blocked") {
        toast.warning(title, {
          description: body,
          action: { label: viewLabel, onClick: jumpToPane },
        })
      } else {
        toast.success(title, {
          description: body,
          action: { label: viewLabel, onClick: jumpToPane },
        })
      }

      // 2. Native OS desktop notification via Web Notification API (when granted)
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const desktopNotif = new Notification(title, {
            body,
            tag: `herdr-${event.pane.pane_id}`,
          })
          desktopNotif.onclick = () => {
            window.focus()
            jumpToPane()
            desktopNotif.close()
          }
        } catch {
          // Ignore browser environments that disallow direct Notification construction.
        }
      }

      // 3. Orahako native notification channel fallback when running on a native host
      if (native) {
        void postLocalNotification(native, {
          id: Math.abs(
            Array.from(event.pane.pane_id).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7)
          ),
          channelId: "herdr-agent",
          title,
          body,
        }).catch(() => {})
      }
    }

    const controller = createHerdrController({
      settingsStore,
      onAgentTransition: handleAgentTransition,
    })

    ui.registerPage(
      {
        id: "index",
        route: "herdr",
        title: "Herdr 控制台",
        titleKey: "herdr.title",
        requiresProvider: false,
        fullscreen: true,
        dictionary: herdrDictionary,
        store: settingsStore,
        pullRefresh: { onRefresh: () => controller.refresh(), gesture: false },
        inject: (): HerdrPageInject => ({
          hooks: {
            storeHydrated: settingsStore.hydrated,
            console: controller.state,
            settingsOpen,
          },
          setSettingsOpen: (open: boolean) => settingsOpen.set(open),
          connect: () => controller.connect(),
          disconnect: () => controller.disconnect(),
          selectWorkspace: (workspaceId: string) => controller.selectWorkspace(workspaceId),
          selectTab: (tabId: string) => controller.selectTab(tabId),
          selectPane: (paneId: string) => controller.selectPane(paneId),
          toggleZoom: (paneId?: string | null) => controller.toggleZoom(paneId),
          setSplitRatio: (path, ratio) => controller.setSplitRatio(path, ratio),
          setReadMode: (mode) => controller.setReadMode(mode),
          refreshOutput: (paneId?: string) => controller.refreshOutput(paneId),
          sendInput: (paneId: string, text: string) => controller.sendInput(paneId, text),
          sendKeys: (paneId: string, keys: readonly string[]) => controller.sendKeys(paneId, keys),
          focusPane: (paneId: string) => controller.focusPane(paneId),
          renamePane: (paneId: string, label: string | null) =>
            controller.renamePane(paneId, label),
          splitPane: (targetPaneId: string, direction) =>
            controller.splitPane(targetPaneId, direction),
          closePane: (paneId: string) => controller.closePane(paneId),
          createWorkspace: (label?: string, cwd?: string) =>
            controller.createWorkspace(label, cwd),
          createTab: (workspaceId: string, label?: string) =>
            controller.createTab(workspaceId, label),
          startAgent: (paneId: string, kind: string, name: string) =>
            controller.startAgent(paneId, kind, name),
          testConnection: (bridgeUrl: string) => controller.testConnection(bridgeUrl),
        }),
      },
      HerdrPage
    )

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "herdr-header-actions",
          slot: "shell.header.actions",
          dictionary: herdrDictionary,
          inject: (): HerdrHeaderActionsInject => ({
            hooks: {
              location: router.current,
              console: controller.state,
            },
            pluginId: HERDR_PLUGIN_ID,
            openConsole,
            openSettings: () => settingsOpen.set(true),
          }),
        },
        HerdrHeaderActions
      )
    )

    ui.registerNavigation({
      id: "herdr",
      title: "Herdr Agent",
      titleKey: "herdr.nav",
      page: "index",
      icon: Terminal,
      group: "tools",
      order: 40,
    })

    ctx.effect(() => () => {
      controller.dispose()
      settingsStore.dispose()
    })
  },
})

export default herdrPlugin
