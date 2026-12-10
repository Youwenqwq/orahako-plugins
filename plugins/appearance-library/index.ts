import { Palette } from "lucide-react"
import { defineDictionary, definePlugin, validatePluginManifest } from "@orahako/sdk"
import manifest from "./manifest.json"
import { AppearanceLibraryPage } from "./page"
import type { LibraryPageInject } from "./page"

export const dictionary = defineDictionary({
  zh: {
    appearanceLibrary: {
      title: "皮肤管理",
      installed: "已下载的外观",
      shells: "外壳",
      themes: "皮肤",
      defaultShell: "默认外壳",
      defaultTheme: "默认样式",
      selected: "已选择",
      disabled: "已停用",
      unavailable: "暂无可在此切换的选项",
      incompatibleShell: "当前外壳不支持皮肤。切换到支持皮肤的外壳后，所选皮肤会自动生效。",
      empty: "还没有下载皮肤或外壳",
      loading: "正在读取已下载的外观",
      loadError: "读取外观失败",
      retry: "重试",
      enable: "启用",
      disable: "停用",
      uninstall: "卸载",
      cancel: "取消",
      uninstallTitle: "卸载外观包？",
      uninstallDescription: "将从本机移除此包及其包含的全部外观选项。",
      actionError: "操作失败，请重试",
    },
  },
  en: {
    appearanceLibrary: {
      title: "Skin manager",
      installed: "Downloaded appearance packages",
      shells: "Shells",
      themes: "Skins",
      defaultShell: "Default shell",
      defaultTheme: "Default style",
      selected: "Selected",
      disabled: "Disabled",
      unavailable: "No options available to switch here",
      incompatibleShell:
        "The current shell does not apply skins. Your selection will take effect when you switch to a shell that supports them.",
      empty: "No downloaded skins or shells",
      loading: "Loading downloaded appearance packages",
      loadError: "Could not load appearance packages",
      retry: "Retry",
      enable: "Enable",
      disable: "Disable",
      uninstall: "Uninstall",
      cancel: "Cancel",
      uninstallTitle: "Uninstall appearance package?",
      uninstallDescription:
        "This removes the package and all its appearance options from this device.",
      actionError: "The action failed. Try again.",
    },
  },
})

export default definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "i18n", "pluginManager", "packageRuntime"] as const,
  apply(ctx) {
    const { ui, i18n, pluginManager, packageRuntime } = ctx
    const {
      preferenceState,
      installing,
      listInstalled,
      uninstall,
      setActiveShell,
      setActiveTheme,
    } = packageRuntime
    if (
      !preferenceState ||
      !installing ||
      !listInstalled ||
      !uninstall ||
      !setActiveShell ||
      !setActiveTheme
    ) {
      throw new Error("Appearance library requires the full Orahako package runtime")
    }

    i18n.register(dictionary)
    ui.registerPage(
      {
        id: "index",
        parent: "me",
        title: "皮肤管理",
        titleKey: "appearanceLibrary.title",
        requiresProvider: false,
        dictionary,
        inject: (): LibraryPageInject => ({
          hooks: {
            ui: ui.state,
            preferences: preferenceState,
            plugins: pluginManager.state,
            installing,
          },
          listInstalled: listInstalled.bind(packageRuntime),
          uninstall: uninstall.bind(packageRuntime),
          enable: (id) => pluginManager.enable(id),
          disable: (id) => pluginManager.disable(id),
          isDisabled: (id) => pluginManager.isUserDisabled(id),
          getDefaultShell: () => packageRuntime.defaultShell?.(),
          selectShell: (id) => {
            const theme = preferenceState.getSnapshot().activeTheme
            setActiveShell.call(packageRuntime, id)
            // Shell plugins may apply their own preset when first selected.
            if (preferenceState.getSnapshot().activeTheme !== theme) {
              setActiveTheme.call(packageRuntime, theme)
            }
          },
          selectTheme: setActiveTheme.bind(packageRuntime),
        }),
      },
      AppearanceLibraryPage
    )
    ui.registerNavigation({
      id: "appearance-library",
      page: "index",
      title: "皮肤管理",
      titleKey: "appearanceLibrary.title",
      icon: Palette,
      group: "extras",
      order: -10,
    })
  },
})
