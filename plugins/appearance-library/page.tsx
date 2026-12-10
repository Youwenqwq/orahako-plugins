import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type {
  DerivedComponentProps,
  InstalledPluginSummary,
  ObservableSource,
  PluginHostPreferenceSnapshot,
  PluginManagerState,
  PluginUIServiceSnapshot,
} from "@orahako/sdk"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GroupedList,
} from "@orahako/ui-primitives"
import type { dictionary } from "./index"
import { listAppearancePackages } from "./appearance-packages"

export interface LibraryPageInject {
  readonly hooks: {
    readonly ui: ObservableSource<PluginUIServiceSnapshot>
    readonly preferences: ObservableSource<PluginHostPreferenceSnapshot>
    readonly plugins: ObservableSource<readonly PluginManagerState[]>
    readonly installing: ObservableSource<readonly string[]>
  }
  listInstalled(): Promise<readonly InstalledPluginSummary[]>
  uninstall(id: string): Promise<void>
  enable(id: string): Promise<void>
  disable(id: string): void
  isDisabled(id: string): boolean
  getDefaultShell(): string | undefined
  selectShell(id?: string): void
  selectTheme(id?: string): void
}

type PageProps = DerivedComponentProps<
  Record<string, never>,
  typeof dictionary,
  undefined,
  undefined,
  LibraryPageInject
>

interface AppearanceOption {
  readonly id: string
  readonly pluginId: string
  readonly name: string
}

function optionKey(option: AppearanceOption): string {
  return `${option.pluginId}:${option.id}`
}

function selectedOption<T extends AppearanceOption>(
  options: readonly T[],
  preference: string | undefined
): T | undefined {
  return options.find((option) => optionKey(option) === preference || option.id === preference)
}

type PackagesResult =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; packages: readonly InstalledPluginSummary[] }

export function AppearanceLibraryPage(props: PageProps) {
  const { t, listInstalled } = props
  const ui = props.useUi()
  const preferences = props.usePreferences()
  const plugins = props.usePlugins()
  const installing = props.useInstalling()
  const [result, setResult] = useState<PackagesResult>({ status: "loading" })
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const actionInFlight = useRef(false)
  const [uninstallTarget, setUninstallTarget] = useState<InstalledPluginSummary>()

  useEffect(() => {
    let current = true
    void listInstalled().then(
      (packages) => {
        if (current) setResult({ status: "ready", packages })
      },
      () => {
        if (current) setResult({ status: "error" })
      }
    )
    return () => {
      current = false
    }
  }, [listInstalled, plugins, installing, revision])

  const locked = busy || installing.length > 0
  const run = async (action: () => void | Promise<void>): Promise<void> => {
    if (actionInFlight.current || locked) return
    actionInFlight.current = true
    setBusy(true)
    try {
      await action()
    } catch {
      toast.error(t("appearanceLibrary.actionError"))
    } finally {
      setRevision((value) => value + 1)
      setBusy(false)
      actionInFlight.current = false
    }
  }

  if (result.status === "loading") {
    return <p role="status">{t("appearanceLibrary.loading")}</p>
  }
  if (result.status === "error") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert">{t("appearanceLibrary.loadError")}</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setResult({ status: "loading" })
            setRevision((value) => value + 1)
          }}
        >
          {t("appearanceLibrary.retry")}
        </Button>
      </div>
    )
  }

  const defaultShellId = props.getDefaultShell()
  const defaultShell = ui.shells.find((shell) => optionKey(shell) === defaultShellId)
  const selectedShell = selectedOption(ui.shells, preferences.activeShell)
  const currentShell = selectedShell ?? defaultShell ?? ui.shells[0]
  const themes = ui.themes.filter((theme) => theme.css.trim().length > 0)
  const currentTheme = selectedOption(ui.themes, preferences.activeTheme)
  const currentThemeKey = currentTheme?.css.trim() ? optionKey(currentTheme) : undefined
  const groups = [
    {
      kind: "theme",
      title: t("appearanceLibrary.themes"),
      defaultLabel: t("appearanceLibrary.defaultTheme"),
      defaultSelected: !preferences.activeTheme,
      options: themes,
      selected: currentThemeKey,
      select: props.selectTheme,
    },
    {
      kind: "shell",
      title: t("appearanceLibrary.shells"),
      defaultLabel: t("appearanceLibrary.defaultShell"),
      defaultSelected: !preferences.activeShell,
      options: ui.shells,
      selected: selectedShell && optionKey(selectedShell),
      select: props.selectShell,
    },
  ] as const
  const appearanceIds = new Set(
    groups.flatMap((group) =>
      listAppearancePackages(result.packages, group.kind, group.options).map(
        ({ manifest }) => manifest.id
      )
    )
  )
  const packages = result.packages.filter(({ manifest }) => appearanceIds.has(manifest.id))

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{t("appearanceLibrary.installed")}</h2>
          <div className="flex flex-wrap gap-2">
            {groups.map((group) => (
              <Button
                key={group.kind}
                type="button"
                size="sm"
                variant={group.defaultSelected ? "default" : "outline"}
                aria-pressed={group.defaultSelected}
                disabled={locked}
                onClick={() => void run(() => group.select())}
              >
                {group.defaultLabel}
              </Button>
            ))}
          </div>
        </div>
        {currentShell && currentShell.supportsThemes !== true && (
          <p className="text-sm text-muted-foreground">
            {t("appearanceLibrary.incompatibleShell")}
          </p>
        )}
        <GroupedList>
          {packages.length === 0 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {t("appearanceLibrary.empty")}
            </p>
          )}
          {packages.map((item) => {
            const { id, name, version } = item.manifest
            const choices = groups
              .map((group) => ({
                ...group,
                options: group.options.filter((option) => option.pluginId === id),
              }))
              .filter((group) => group.options.length > 0)
            const active = plugins.some(
              (plugin) => plugin.manifest.id === id && plugin.status === "active"
            )
            const disabled = props.isDisabled(id)
            return (
              <article key={id} className="flex flex-col gap-3 px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h3 className="min-w-0 text-sm font-medium break-words">{name}</h3>
                  <span className="text-xs text-muted-foreground">v{version}</span>
                </div>
                {choices.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t(disabled ? "appearanceLibrary.disabled" : "appearanceLibrary.unavailable")}
                  </p>
                )}
                {choices.map(({ kind, title, options, selected, select }) => (
                  <div key={kind} className="flex flex-col gap-1.5">
                    <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
                    <div role="group" aria-label={title} className="flex flex-wrap gap-2">
                      {options.map((option) => {
                        const key = optionKey(option)
                        const isSelected = selected === key
                        return (
                          <Button
                            key={key}
                            type="button"
                            size="sm"
                            variant={isSelected ? "default" : "outline"}
                            className="h-auto min-h-8 max-w-full py-1 whitespace-normal"
                            aria-pressed={isSelected}
                            disabled={locked}
                            onClick={() => void run(() => select(key))}
                          >
                            {option.name}
                            {isSelected && <span>· {t("appearanceLibrary.selected")}</span>}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={locked}
                    onClick={() => void run(() => (active ? props.disable(id) : props.enable(id)))}
                  >
                    {t(active ? "appearanceLibrary.disable" : "appearanceLibrary.enable")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={locked}
                    onClick={() => setUninstallTarget(item)}
                  >
                    {t("appearanceLibrary.uninstall")}
                  </Button>
                </div>
              </article>
            )
          })}
        </GroupedList>
      </section>

      <Dialog
        open={uninstallTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setUninstallTarget(undefined)
        }}
      >
        {uninstallTarget && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("appearanceLibrary.uninstallTitle")}</DialogTitle>
              <DialogDescription>
                {uninstallTarget.manifest.name} · {t("appearanceLibrary.uninstallDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUninstallTarget(undefined)}>
                {t("appearanceLibrary.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={locked}
                onClick={() => {
                  setUninstallTarget(undefined)
                  void run(() => props.uninstall(uninstallTarget.manifest.id))
                }}
              >
                {t("appearanceLibrary.uninstall")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
