import { useEffect, useState } from "react"
import type { Translator } from "@orahako/sdk"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveSelect,
} from "@orahako/ui-primitives"
import type { HerdrDictionary } from "./dictionary"

type HerdrT = Translator<HerdrDictionary>

export interface ConnectionModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly t: HerdrT
  readonly savedBridgeUrl: string
  readonly savedToken: string
  readonly savedReadLines: number
  readonly savedFontFamily: string
  readonly testing: boolean
  readonly onTest: (bridgeUrl: string) => Promise<void>
  readonly onSave: (next: {
    readonly bridgeUrl: string
    readonly token: string
    readonly readLines: number
    readonly fontFamily: string
  }) => Promise<void>
  readonly onDisconnect: () => void
}

export function ConnectionModal({
  open,
  onOpenChange,
  t,
  savedBridgeUrl,
  savedToken,
  savedReadLines,
  savedFontFamily,
  testing,
  onTest,
  onSave,
  onDisconnect,
}: ConnectionModalProps) {
  const [draftUrl, setDraftUrl] = useState(savedBridgeUrl)
  const [draftToken, setDraftToken] = useState(savedToken)
  const [draftLines, setDraftLines] = useState(String(savedReadLines))
  const [draftFontFamily, setDraftFontFamily] = useState(savedFontFamily)

  useEffect(() => {
    if (open) {
      setDraftUrl(savedBridgeUrl)
      setDraftToken(savedToken)
      setDraftLines(String(savedReadLines))
      setDraftFontFamily(savedFontFamily)
    }
  }, [open, savedBridgeUrl, savedToken, savedReadLines, savedFontFamily])

  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t("herdr.modal.title")}</ResponsiveModalTitle>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-bridge-url">{t("herdr.modal.bridgeUrl")}</Label>
            <Input
              id="herdr-bridge-url"
              value={draftUrl}
              onChange={(event) => setDraftUrl(event.target.value)}
              placeholder={t("herdr.modal.bridgeUrlPlaceholder")}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-bridge-token">{t("herdr.modal.token")}</Label>
            <Input
              id="herdr-bridge-token"
              type="password"
              value={draftToken}
              onChange={(event) => setDraftToken(event.target.value)}
              placeholder={t("herdr.modal.tokenPlaceholder")}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-read-lines">{t("herdr.modal.readLines")}</Label>
            <Input
              id="herdr-read-lines"
              type="number"
              min={40}
              max={1000}
              value={draftLines}
              onChange={(event) => setDraftLines(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-font-family">{t("herdr.modal.fontFamily")}</Label>
            <Input
              id="herdr-font-family"
              value={draftFontFamily}
              onChange={(event) => setDraftFontFamily(event.target.value)}
              placeholder={t("herdr.modal.fontFamilyPlaceholder")}
              autoComplete="off"
            />
          </div>
        </ResponsiveModalBody>
        <ResponsiveModalFooter className="flex flex-wrap gap-2">
          {savedToken ? (
            <Button
              variant="outline"
              onClick={() => {
                onDisconnect()
                onOpenChange(false)
              }}
            >
              {t("herdr.modal.disconnect")}
            </Button>
          ) : null}
          <Button variant="outline" disabled={testing} onClick={() => void onTest(draftUrl)}>
            {t("herdr.modal.testConnection")}
          </Button>
          <Button
            onClick={() => {
              const parsed = Number.parseInt(draftLines, 10)
              void onSave({
                bridgeUrl: draftUrl,
                token: draftToken,
                readLines: Number.isFinite(parsed) ? parsed : 200,
                fontFamily: draftFontFamily,
              })
            }}
          >
            {t("herdr.modal.saveAndConnect")}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}

export interface RenamePaneModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly t: HerdrT
  readonly initialLabel: string
  readonly onConfirm: (label: string) => Promise<void>
}

export function RenamePaneModal({
  open,
  onOpenChange,
  t,
  initialLabel,
  onConfirm,
}: RenamePaneModalProps) {
  const [label, setLabel] = useState(initialLabel)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) setLabel(initialLabel)
  }, [open, initialLabel])

  const submit = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    try {
      await onConfirm(label)
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t("herdr.modal.renameTitle")}</ResponsiveModalTitle>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-rename-pane">{t("herdr.modal.renameLabel")}</Label>
            <Input
              id="herdr-rename-pane"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void submit()
                }
              }}
              placeholder={t("herdr.modal.renamePlaceholder")}
              autoFocus
            />
          </div>
        </ResponsiveModalBody>
        <ResponsiveModalFooter className="flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("herdr.modal.cancel")}
          </Button>
          <Button disabled={submitting} onClick={() => void submit()}>
            {t("herdr.modal.confirm")}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}

export interface NewWorkspaceModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly t: HerdrT
  readonly onConfirm: (label: string, cwd: string) => Promise<void>
}

export function NewWorkspaceModal({
  open,
  onOpenChange,
  t,
  onConfirm,
}: NewWorkspaceModalProps) {
  const [label, setLabel] = useState("")
  const [cwd, setCwd] = useState("")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setLabel("")
      setCwd("")
    }
  }, [open])

  const submit = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    try {
      await onConfirm(label, cwd)
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t("herdr.modal.workspaceTitle")}</ResponsiveModalTitle>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-ws-label">{t("herdr.modal.workspaceLabel")}</Label>
            <Input
              id="herdr-ws-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t("herdr.modal.workspaceLabelPlaceholder")}
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-ws-cwd">{t("herdr.modal.workspaceCwd")}</Label>
            <Input
              id="herdr-ws-cwd"
              value={cwd}
              onChange={(event) => setCwd(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void submit()
                }
              }}
              placeholder={t("herdr.modal.workspaceCwdPlaceholder")}
            />
          </div>
        </ResponsiveModalBody>
        <ResponsiveModalFooter className="flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("herdr.modal.cancel")}
          </Button>
          <Button disabled={submitting} onClick={() => void submit()}>
            {t("herdr.modal.confirm")}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}

export interface ClosePaneDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly t: HerdrT
  readonly paneLabel: string
  readonly onConfirm: () => Promise<void>
}

export function ClosePaneDialog({
  open,
  onOpenChange,
  t,
  paneLabel,
  onConfirm,
}: ClosePaneDialogProps) {
  const [submitting, setSubmitting] = useState(false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("herdr.modal.closeTitle")}</DialogTitle>
          <DialogDescription>
            {t("herdr.modal.closeDesc", { pane: paneLabel })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("herdr.modal.closeCancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={submitting}
            onClick={async () => {
              if (submitting) return
              setSubmitting(true)
              try {
                await onConfirm()
                onOpenChange(false)
              } finally {
                setSubmitting(false)
              }
            }}
          >
            {t("herdr.modal.closeConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface StartAgentModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly t: HerdrT
  readonly availableAgents: readonly string[]
  readonly onConfirm: (kind: string, name: string) => Promise<void>
}

export function StartAgentModal({
  open,
  onOpenChange,
  t,
  availableAgents,
  onConfirm,
}: StartAgentModalProps) {
  const options =
    availableAgents.length > 0 ? availableAgents : ["claude", "codex", "agy", "opencode", "pi"]
  const [kind, setKind] = useState(options[0] ?? "claude")
  const [name, setName] = useState("")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setKind((prev) => (options.includes(prev) ? prev : (options[0] ?? "claude")))
      setName("")
    }
  }, [open, availableAgents.join(",")])

  const submit = async (): Promise<void> => {
    if (submitting || !kind.trim()) return
    setSubmitting(true)
    try {
      await onConfirm(kind.trim(), name.trim() || kind.trim())
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t("herdr.detail.startAgentTitle")}</ResponsiveModalTitle>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label>{t("herdr.detail.startAgentKind")}</Label>
            <ResponsiveSelect
              value={kind}
              onValueChange={setKind}
              items={options.map((agent) => ({ value: agent, label: agent }))}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="herdr-agent-name">{t("herdr.detail.startAgentName")}</Label>
            <Input
              id="herdr-agent-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void submit()
                }
              }}
              placeholder={kind}
            />
          </div>
        </ResponsiveModalBody>
        <ResponsiveModalFooter className="flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("herdr.modal.cancel")}
          </Button>
          <Button disabled={submitting} onClick={() => void submit()}>
            {t("herdr.detail.startAgent")}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
