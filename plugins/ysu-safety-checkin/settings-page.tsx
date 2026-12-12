import { useEffect, useState } from "react"
import { Eye, EyeOff, LocateFixed, Trash2 } from "lucide-react"
import { toast } from "sonner"
import type { DerivedComponentProps, SlotComponent } from "@orahako/sdk"
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  SettingsSection,
  Spinner,
  useHaptics,
} from "@orahako/ui-primitives"
import { formatCoordinate, parseCoordinatePair, SafetyCheckinError } from "./client"
import type { SafetyCheckinDictionary } from "./dictionary"
import type { SafetyCheckinStoreInstance, SaveAndVerifyInput } from "./store"
import type { SafetyCheckinCoordinates, SafetyGridItem } from "./types"

export interface SafetyCheckinSettingsPageInject {
  readonly saveAndVerify: (input: SaveAndVerifyInput) => Promise<readonly SafetyGridItem[]>
  readonly locateCurrent: () => Promise<SafetyCheckinCoordinates>
  readonly clearConfig: () => void
  readonly goBack: () => void
}

export type SafetyCheckinSettingsPageProps = DerivedComponentProps<
  Record<string, never>,
  SafetyCheckinDictionary,
  undefined,
  SafetyCheckinStoreInstance,
  SafetyCheckinSettingsPageInject
>

export const SafetyCheckinSettingsPage: SlotComponent<SafetyCheckinSettingsPageProps> = (props) => {
  const { t, useStore, saveAndVerify, locateCurrent, clearConfig, goBack } = props
  const haptics = useHaptics()

  const savedUsername = useStore((s) => s.username)
  const savedPassword = useStore((s) => s.password)
  const savedGridId = useStore((s) => s.gridId)
  const savedLatitude = useStore((s) => s.latitude)
  const savedLongitude = useStore((s) => s.longitude)

  const [username, setUsername] = useState<string>(savedUsername)
  const [password, setPassword] = useState<string>(savedPassword)
  const [gridId, setGridId] = useState<string>(savedGridId)
  const [latitude, setLatitude] = useState<string>(savedLatitude)
  const [longitude, setLongitude] = useState<string>(savedLongitude)
  const [showPassword, setShowPassword] = useState<boolean>(false)
  const [locating, setLocating] = useState<boolean>(false)
  const [saving, setSaving] = useState<boolean>(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [clearDialogOpen, setClearDialogOpen] = useState<boolean>(false)

  useEffect(() => {
    setUsername(savedUsername)
  }, [savedUsername])
  useEffect(() => {
    setPassword(savedPassword)
  }, [savedPassword])
  useEffect(() => {
    setGridId(savedGridId)
  }, [savedGridId])
  useEffect(() => {
    setLatitude(savedLatitude)
  }, [savedLatitude])
  useEffect(() => {
    setLongitude(savedLongitude)
  }, [savedLongitude])

  const hasSavedData = Boolean(savedUsername || savedPassword || savedLatitude || savedLongitude)

  const handleCoordChange = (axis: "lat" | "lon", raw: string): void => {
    const pair = parseCoordinatePair(raw)
    if (pair) {
      setLatitude(pair.latitude)
      setLongitude(pair.longitude)
      setErrorText(null)
      return
    }
    if (axis === "lat") {
      setLatitude(raw)
    } else {
      setLongitude(raw)
    }
    setErrorText(null)
  }

  const handleLocateCurrent = async (): Promise<void> => {
    setLocating(true)
    setErrorText(null)
    try {
      const coords = await locateCurrent()
      setLatitude(coords.latitude)
      setLongitude(coords.longitude)
      void haptics("confirm")
      toast.success(t("checkin.locateSuccess"))
    } catch {
      void haptics("reject")
      toast.error(t("checkin.locateFailed"))
    } finally {
      setLocating(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (!username.trim() || !password) {
      setErrorText(t("checkin.missingCredentials"))
      void haptics("reject")
      return
    }
    const validLat = formatCoordinate(latitude, "lat")
    const validLon = formatCoordinate(longitude, "lon")
    if (!validLat || !validLon) {
      setErrorText(t("checkin.invalidCoords"))
      void haptics("reject")
      return
    }

    setSaving(true)
    setErrorText(null)
    try {
      const grids = await saveAndVerify({
        username: username.trim(),
        password,
        gridId: gridId.trim(),
        latitude: validLat,
        longitude: validLon,
      })
      void haptics("confirm")
      const firstGrid = grids[0]
      toast.success(
        firstGrid
          ? t("checkin.saveSuccessWithGrid", { name: firstGrid.name })
          : t("checkin.saveSuccess")
      )
      goBack()
    } catch (error) {
      void haptics("reject")
      if (error instanceof SafetyCheckinError && error.kind === "auth_failed") {
        setErrorText(t("checkin.authFailed"))
      } else {
        const message = error instanceof Error ? error.message : String(error)
        setErrorText(t("checkin.loadFailed", { message }))
      }
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmClear = (): void => {
    clearConfig()
    setUsername("")
    setPassword("")
    setGridId("")
    setLatitude("")
    setLongitude("")
    setErrorText(null)
    setClearDialogOpen(false)
    void haptics("confirm")
    toast.success(t("checkin.clearedToast"))
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5" data-safety-checkin-settings="">
      <SettingsSection title={t("checkin.accountSection")}>
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="safety-username">{t("checkin.usernameLabel")}</Label>
              <Input
                id="safety-username"
                autoComplete="username"
                value={username}
                disabled={saving}
                onChange={(event) => {
                  setUsername(event.target.value)
                  setErrorText(null)
                }}
                placeholder={t("checkin.usernamePlaceholder")}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="safety-password">{t("checkin.passwordLabel")}</Label>
              <div className="relative">
                <Input
                  id="safety-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  disabled={saving}
                  onChange={(event) => {
                    setPassword(event.target.value)
                    setErrorText(null)
                  }}
                  placeholder={t("checkin.passwordPlaceholder")}
                  className="pr-10"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  tabIndex={-1}
                  aria-label={
                    showPassword ? t("checkin.hidePassword") : t("checkin.showPassword")
                  }
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="safety-grid-id">{t("checkin.gridIdLabel")}</Label>
              <Input
                id="safety-grid-id"
                inputMode="numeric"
                value={gridId}
                disabled={saving}
                onChange={(event) => {
                  setGridId(event.target.value)
                  setErrorText(null)
                }}
                placeholder={t("checkin.gridIdPlaceholder")}
              />
            </div>
          </CardContent>
        </Card>
      </SettingsSection>

      <SettingsSection title={t("checkin.coordsSection")}>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{t("checkin.coordsDesc")}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving || locating}
                onClick={() => void handleLocateCurrent()}
              >
                {locating ? (
                  <>
                    <Spinner className="size-3.5" />
                    {t("checkin.locating")}
                  </>
                ) : (
                  <>
                    <LocateFixed data-icon="inline-start" className="size-3.5" />
                    {t("checkin.locateCurrent")}
                  </>
                )}
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="safety-lat">{t("checkin.latitudeLabel")}</Label>
                <Input
                  id="safety-lat"
                  inputMode="decimal"
                  value={latitude}
                  disabled={saving || locating}
                  onChange={(event) => handleCoordChange("lat", event.target.value)}
                  placeholder={t("checkin.latitudePlaceholder")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="safety-lon">{t("checkin.longitudeLabel")}</Label>
                <Input
                  id="safety-lon"
                  inputMode="decimal"
                  value={longitude}
                  disabled={saving || locating}
                  onChange={(event) => handleCoordChange("lon", event.target.value)}
                  placeholder={t("checkin.longitudePlaceholder")}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </SettingsSection>

      {errorText ? <p className="px-1 text-sm text-destructive">{errorText}</p> : null}

      <div className="flex flex-col gap-2.5">
        <Button
          type="button"
          size="lg"
          className="w-full"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? (
            <>
              <Spinner className="size-4" />
              {t("checkin.saving")}
            </>
          ) : (
            t("checkin.saveAndVerify")
          )}
        </Button>

        {hasSavedData ? (
          <Button
            type="button"
            variant="ghost"
            className="w-full text-muted-foreground hover:text-destructive"
            disabled={saving}
            onClick={() => setClearDialogOpen(true)}
          >
            <Trash2 data-icon="inline-start" className="size-4" />
            {t("checkin.clearConfig")}
          </Button>
        ) : null}
      </div>

      <Dialog open={clearDialogOpen} onOpenChange={setClearDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("checkin.clearDialogTitle")}</DialogTitle>
            <DialogDescription>{t("checkin.clearDialogDesc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("checkin.clearCancel")}
              </Button>
            </DialogClose>
            <Button type="button" variant="destructive" onClick={handleConfirmClear}>
              {t("checkin.clearConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
