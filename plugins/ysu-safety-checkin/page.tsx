import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  MapPin,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { toast } from "sonner"
import {
  isRouteActive,
  type DerivedComponentProps,
  type ObservableSource,
  type RouteLocation,
  type SlotComponent,
  type Translator,
} from "@orahako/sdk"
import {
  Badge,
  Button,
  Card,
  CardContent,
  cn,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  GroupedList,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveSelect,
  Separator,
  SettingsSection,
  Skeleton,
  Spinner,
  Switch,
  Textarea,
  useHaptics,
} from "@orahako/ui-primitives"
import type { SafetyCheckinDictionary } from "./dictionary"
import {
  isConfigComplete,
  type SafetyCheckinSnapshot,
  type SafetyCheckinStoreInstance,
  type SubmitFormInput,
} from "./store"
import type { SafetyCheckinFailure, SafetyCheckinSubmitResult, SafetyGridItem } from "./types"

const MAX_PHOTOS = 6

export interface SafetyCheckinPageInject {
  readonly hooks: {
    readonly storeHydrated: ObservableSource<boolean>
    readonly checkin: ObservableSource<SafetyCheckinSnapshot>
  }
  readonly openSettings: () => void
  readonly refresh: () => Promise<void>
  readonly selectGrid: (gridId: number) => void
  readonly submit: (input: SubmitFormInput) => Promise<SafetyCheckinSubmitResult>
  readonly loadPhotoUrl: (photoPath: string) => Promise<string>
}

export type SafetyCheckinPageProps = DerivedComponentProps<
  Record<string, never>,
  SafetyCheckinDictionary,
  undefined,
  SafetyCheckinStoreInstance,
  SafetyCheckinPageInject
>

export interface SafetyCheckinHeaderActionsInject {
  readonly hooks: {
    readonly location: ObservableSource<RouteLocation>
  }
  readonly pluginId: string
  readonly openSettings: () => void
}

type SafetyCheckinHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  SafetyCheckinDictionary,
  undefined,
  undefined,
  SafetyCheckinHeaderActionsInject
>

export const SafetyCheckinHeaderActions: SlotComponent<SafetyCheckinHeaderActionsProps> = (
  props
) => {
  const location = props.useLocation()
  const onIndex =
    isRouteActive(location, "safety-checkin", props.pluginId) &&
    (location.pageId === undefined || location.pageId === "index")
  if (!onIndex) return null

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={() => props.openSettings()}
      aria-label={props.t("checkin.settings")}
    >
      <SlidersHorizontal className="size-4" />
    </Button>
  )
}

function formatFailure(
  failure: SafetyCheckinFailure,
  t: Translator<SafetyCheckinDictionary>
): string {
  if (failure.kind === "auth_failed") {
    return t("checkin.authFailed")
  }
  if (failure.kind === "network") {
    return failure.message ? t("checkin.loadFailed", { message: failure.message }) : t("checkin.networkFailed")
  }
  return t("checkin.loadFailed", { message: failure.message })
}

interface PendingPhoto {
  readonly id: string
  readonly file: File
  readonly previewUrl: string
}

interface UploadedPhotoThumbProps {
  readonly photoPath: string
  readonly loadPhotoUrl: (photoPath: string) => Promise<string>
  readonly onPreview: (url: string) => void
  readonly alt: string
}

function UploadedPhotoThumb({
  photoPath,
  loadPhotoUrl,
  onPreview,
  alt,
}: UploadedPhotoThumbProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState<boolean>(false)

  useEffect(() => {
    let active = true
    setFailed(false)
    loadPhotoUrl(photoPath)
      .then((resolved) => {
        if (!active) return
        if (resolved) setUrl(resolved)
        else setFailed(true)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [photoPath, loadPhotoUrl])

  if (failed) {
    return (
      <div className="flex aspect-square items-center justify-center rounded-xl bg-muted/60 text-muted-foreground">
        <ImageIcon className="size-5 opacity-60" />
      </div>
    )
  }

  if (!url) {
    return <Skeleton className="aspect-square w-full rounded-xl" />
  }

  return (
    <button
      type="button"
      onClick={() => onPreview(url)}
      className="group relative aspect-square overflow-hidden rounded-xl bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img
        src={url}
        alt={alt}
        className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
      />
    </button>
  )
}

export const SafetyCheckinPage: SlotComponent<SafetyCheckinPageProps> = (props) => {
  const { t, useStore, openSettings, refresh, selectGrid, submit, loadPhotoUrl } = props
  const storeHydrated = props.useStoreHydrated()
  const snapshot = props.useCheckin()
  const haptics = useHaptics()

  const username = useStore((s) => s.username)
  const password = useStore((s) => s.password)
  const gridId = useStore((s) => s.gridId)
  const latitude = useStore((s) => s.latitude)
  const longitude = useStore((s) => s.longitude)

  const configured = useMemo(
    () =>
      isConfigComplete({
        username,
        password,
        gridId,
        latitude,
        longitude,
        cookieJarJson: "",
      }),
    [username, password, gridId, latitude, longitude]
  )

  const [pendingPhotos, setPendingPhotos] = useState<PendingPhoto[]>([])
  const [hasIssue, setHasIssue] = useState<boolean>(false)
  const [issueDetail, setIssueDetail] = useState<string>("")
  const [appendOpen, setAppendOpen] = useState<boolean>(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const galleryInputRef = useRef<HTMLInputElement | null>(null)
  const lastToastSeqRef = useRef<number>(0)
  const pendingPhotosRef = useRef<PendingPhoto[]>(pendingPhotos)
  pendingPhotosRef.current = pendingPhotos

  useEffect(() => {
    if (snapshot.refreshError && snapshot.refreshErrorSeq > lastToastSeqRef.current) {
      lastToastSeqRef.current = snapshot.refreshErrorSeq
      toast.error(formatFailure(snapshot.refreshError, t))
    }
  }, [snapshot.refreshError, snapshot.refreshErrorSeq, t])

  useEffect(() => {
    return () => {
      for (const item of pendingPhotosRef.current) {
        URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])

  const activeGrid: SafetyGridItem | null = useMemo(() => {
    if (snapshot.grids.length === 0) return null
    if (snapshot.selectedGridId !== null) {
      const matched = snapshot.grids.find((g) => g.id === snapshot.selectedGridId)
      if (matched) return matched
    }
    return snapshot.grids[0] ?? null
  }, [snapshot.grids, snapshot.selectedGridId])

  const gridSelectItems = useMemo(
    () =>
      snapshot.grids.map((grid) => ({
        value: String(grid.id),
        label: grid.name,
      })),
    [snapshot.grids]
  )

  const clearPendingPhotos = (): void => {
    setPendingPhotos((prev) => {
      for (const item of prev) {
        URL.revokeObjectURL(item.previewUrl)
      }
      return []
    })
  }

  const handleFilesSelected = (fileList: FileList | null): void => {
    if (!fileList || fileList.length === 0) return
    const incoming = Array.from(fileList).filter((file) => file.size > 0)
    if (incoming.length === 0) return

    setPendingPhotos((prev) => {
      const remaining = MAX_PHOTOS - prev.length
      if (remaining <= 0) {
        toast.error(t("checkin.photoTooMany", { max: String(MAX_PHOTOS) }))
        return prev
      }
      const accepted = incoming.slice(0, remaining)
      if (incoming.length > remaining) {
        toast.error(t("checkin.photoTooMany", { max: String(MAX_PHOTOS) }))
      }
      const next = accepted.map((file, idx) => ({
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }))
      return [...prev, ...next]
    })
  }

  const handleRemovePhoto = (id: string): void => {
    setPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === id)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  const handleSubmit = async (): Promise<void> => {
    if (!activeGrid) return
    if (pendingPhotos.length === 0) {
      void haptics("reject")
      toast.error(t("checkin.photoRequired"))
      return
    }
    if (hasIssue && !issueDetail.trim()) {
      void haptics("reject")
      toast.error(t("checkin.issueDetailRequired"))
      return
    }

    try {
      const result = await submit({
        gridId: activeGrid.id,
        hasIssue,
        issueDetail: issueDetail.trim(),
        photos: pendingPhotos.map((p) => p.file),
      })
      void haptics("confirm")
      toast.success(result.msg || t("checkin.submitSuccess"))
      clearPendingPhotos()
      setHasIssue(false)
      setIssueDetail("")
      setAppendOpen(false)
    } catch (error) {
      void haptics("reject")
      const message = error instanceof Error ? error.message : String(error)
      toast.error(t("checkin.submitFailed", { message }))
    }
  }

  if (!storeHydrated) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    )
  }

  if (!configured) {
    return (
      <div className="flex flex-col gap-4">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheck />
            </EmptyMedia>
            <EmptyTitle>{t("checkin.setupTitle")}</EmptyTitle>
            <EmptyDescription>{t("checkin.setupDesc")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={openSettings}>
              {t("checkin.goSettings")}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (snapshot.grids.length === 0 && snapshot.isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    )
  }

  if (!activeGrid) {
    const errorText = snapshot.error ? formatFailure(snapshot.error, t) : t("checkin.emptyGrids")
    return (
      <div className="flex flex-col gap-4">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheck />
            </EmptyMedia>
            <EmptyTitle>{errorText}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void refresh()}
              disabled={snapshot.isLoading}
            >
              {t("checkin.retry")}
            </Button>
            <Button type="button" onClick={openSettings}>
              {t("checkin.goSettings")}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  const updatedAt = snapshot.updatedAt !== null ? new Date(snapshot.updatedAt) : null
  const showForm = !activeGrid.done || appendOpen

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5" data-safety-checkin-page="">
      {/* Hidden native file inputs shared by camera / gallery buttons */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          handleFilesSelected(event.target.files)
          event.target.value = ""
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          handleFilesSelected(event.target.files)
          event.target.value = ""
        }}
      />

      {snapshot.grids.length > 1 ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <ResponsiveSelect
              value={String(activeGrid.id)}
              onValueChange={(val) => {
                const parsed = Number(val)
                if (Number.isFinite(parsed)) {
                  selectGrid(parsed)
                  setAppendOpen(false)
                }
              }}
              items={gridSelectItems}
              title={t("checkin.gridSelectTitle")}
              ariaLabel={t("checkin.gridSelectLabel")}
            />
          </div>
          {updatedAt ? (
            <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
              {t("checkin.updatedAt", {
                time: updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              })}
            </span>
          ) : null}
        </div>
      ) : updatedAt ? (
        <div className="hidden items-center justify-end sm:flex">
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("checkin.updatedAt", {
              time: updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            })}
          </span>
        </div>
      ) : null}

      {/* Today's status summary card */}
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                  activeGrid.done
                    ? "bg-primary/12 text-primary dark:bg-primary/18"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {activeGrid.done ? (
                  <CheckCircle2 className="size-5" />
                ) : (
                  <Clock className="size-5" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-foreground">
                  {activeGrid.name}
                </h2>
                <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                  <MapPin className="size-3 shrink-0" />
                  <span className="truncate">
                    {t("checkin.coordsSummary", { lat: latitude, lon: longitude })}
                  </span>
                </div>
              </div>
            </div>

            <Badge
              variant={activeGrid.done ? "secondary" : "outline"}
              className={cn(
                "shrink-0",
                activeGrid.done &&
                  "border-transparent bg-primary/12 text-primary dark:bg-primary/18"
              )}
            >
              {activeGrid.done ? t("checkin.statusDone") : t("checkin.statusPending")}
            </Badge>
          </div>

          {activeGrid.done ? (
            <>
              <Separator />
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-3">
                {activeGrid.submittedAt ? (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs text-muted-foreground">{t("checkin.submittedAt")}</span>
                    <span className="font-medium text-foreground tabular-nums">
                      {activeGrid.submittedAt}
                    </span>
                  </div>
                ) : null}
                {activeGrid.userName ? (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs text-muted-foreground">{t("checkin.inspector")}</span>
                    <span className="truncate font-medium text-foreground">
                      {activeGrid.userName}
                    </span>
                  </div>
                ) : null}
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground">{t("checkin.safetyStatus")}</span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 font-medium",
                      activeGrid.hasIssue ? "text-destructive" : "text-foreground"
                    )}
                  >
                    {activeGrid.hasIssue ? (
                      <>
                        <AlertTriangle className="size-3.5 shrink-0" />
                        {t("checkin.hasIssueTag")}
                      </>
                    ) : (
                      t("checkin.noIssue")
                    )}
                  </span>
                </div>
              </div>

              {activeGrid.hasIssue && activeGrid.issueDetail ? (
                <p className="rounded-xl bg-muted/50 px-3 py-2 text-sm text-foreground">
                  {activeGrid.issueDetail}
                </p>
              ) : null}

              {activeGrid.photos.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted-foreground">
                    {t("checkin.uploadedPhotos")}
                  </span>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {activeGrid.photos.map((photoPath, idx) => (
                      <UploadedPhotoThumb
                        key={`${photoPath}-${idx}`}
                        photoPath={photoPath}
                        loadPhotoUrl={loadPhotoUrl}
                        onPreview={setPreviewUrl}
                        alt={t("checkin.photoPreviewTitle")}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setAppendOpen((prev) => !prev)}
                >
                  {appendOpen ? (
                    t("checkin.appendCancel")
                  ) : (
                    <>
                      <Plus data-icon="inline-start" className="size-4" />
                      {t("checkin.appendToggle")}
                    </>
                  )}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("checkin.pendingHint")}</p>
          )}
        </CardContent>
      </Card>

      {/* Check-in submission form */}
      {showForm ? (
        <div className="flex flex-col gap-5">
          <SettingsSection title={t("checkin.photosSection")}>
            <Card>
              <CardContent className="flex flex-col gap-3">
                {pendingPhotos.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                    {pendingPhotos.map((photo, index) => (
                      <div
                        key={photo.id}
                        className="relative aspect-square overflow-hidden rounded-xl bg-muted"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewUrl(photo.previewUrl)}
                          className="size-full focus-visible:outline-none"
                        >
                          <img
                            src={photo.previewUrl}
                            alt={t("checkin.photoPreviewTitle")}
                            className="size-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          aria-label={t("checkin.removePhoto", { index: String(index + 1) })}
                          onClick={() => handleRemovePhoto(photo.id)}
                          disabled={snapshot.isSubmitting}
                          className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 disabled:opacity-50"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={snapshot.isSubmitting || pendingPhotos.length >= MAX_PHOTOS}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera data-icon="inline-start" className="size-4" />
                    {t("checkin.takePhoto")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={snapshot.isSubmitting || pendingPhotos.length >= MAX_PHOTOS}
                    onClick={() => galleryInputRef.current?.click()}
                  >
                    <ImageIcon data-icon="inline-start" className="size-4" />
                    {t("checkin.choosePhotos")}
                  </Button>
                </div>

                {pendingPhotos.length > 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t("checkin.photoCount", { count: String(pendingPhotos.length) })}
                  </span>
                ) : null}
              </CardContent>
            </Card>
          </SettingsSection>

          <SettingsSection title={t("checkin.issueSection")}>
            <GroupedList inset="edge">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-medium text-foreground">
                    {t("checkin.hasIssueSwitch")}
                  </span>
                  <span className="text-xs text-muted-foreground">{t("checkin.hasIssueHint")}</span>
                </div>
                <Switch
                  checked={hasIssue}
                  disabled={snapshot.isSubmitting}
                  onCheckedChange={(checked) => {
                    void haptics(checked ? "toggleOn" : "toggleOff")
                    setHasIssue(checked)
                  }}
                />
              </div>
              {hasIssue ? (
                <div className="px-4 py-3">
                  <Textarea
                    value={issueDetail}
                    onChange={(event) => setIssueDetail(event.target.value)}
                    placeholder={t("checkin.issueDetailPlaceholder")}
                    rows={3}
                    disabled={snapshot.isSubmitting}
                  />
                </div>
              ) : null}
            </GroupedList>
          </SettingsSection>

          <Button
            type="button"
            size="lg"
            className="w-full"
            disabled={snapshot.isSubmitting || pendingPhotos.length === 0}
            onClick={() => void handleSubmit()}
          >
            {snapshot.isSubmitting ? (
              <>
                <Spinner className="size-4" />
                {t("checkin.submitting")}
              </>
            ) : activeGrid.done ? (
              t("checkin.submitAppendButton")
            ) : (
              t("checkin.submitButton")
            )}
          </Button>
        </div>
      ) : null}

      {/* Fullscreen/modal photo preview */}
      <ResponsiveModal
        open={previewUrl !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewUrl(null)
        }}
      >
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t("checkin.photoPreviewTitle")}</ResponsiveModalTitle>
          </ResponsiveModalHeader>
          <ResponsiveModalBody>
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={t("checkin.photoPreviewTitle")}
                className="max-h-[70vh] w-full rounded-xl object-contain"
              />
            ) : null}
          </ResponsiveModalBody>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  )
}
