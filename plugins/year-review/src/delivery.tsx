import { useRef, useState, type PointerEvent } from "react"
import { ChevronsRight, MailOpen, PenLine, Send, Sparkle, X } from "lucide-react"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  useHaptics,
} from "@orahako/ui-primitives"
import type { Translate } from "./dictionary"
import { deliveryStyle } from "./delivery-style"

function Courier() {
  return (
    <svg
      className="post-gull"
      aria-hidden="true"
      viewBox="0 0 400 410"
      fill="none"
      stroke="#253c61"
      strokeWidth="5"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path
        fill="#ffa052"
        d="M146 344q-28 0-33 21l15-3 4 12 15-7 15 4 8-26m84-1q28 0 33 21l-15-3-4 12-15-7-15 4-8-26"
      />
      <path
        className="post-scarf"
        fill="#f36a4d"
        d="M257 224q40-48 103-19l-27 13 22 23q-42-19-91 12Z"
      />
      <path fill="#fffdf4" d="M104 278q0-112 96-112t96 112q0 78-96 78t-96-78Z" />
      <path fill="#b6e0e9" stroke="none" d="M118 311q67 47 163 3-17 37-84 37t-79-40" />
      <path stroke="#924829" strokeWidth="19" d="m266 231-135 98" />
      <path fill="#fe8257" d="M102 207q97 42 196 0l-13 39q-87 40-170 0Z" />
      <circle cx="200" cy="252" r="15" fill="#ffd068" />
      <g className="post-head">
        <path
          fill="#fffdf4"
          d="M78 161C78 89 129 55 200 55s122 34 122 106c29 47-25 77-122 77S49 208 78 161Z"
        />
        <path fill="#d3eff3" stroke="none" d="M85 193q113 62 234-5-8 44-119 44-94 0-115-39Z" />
        <g transform="rotate(-8 194 97)">
          <path fill="#3472ad" d="M91 92C20 44 140 13 201 18s143 24 104 74l-27 14Z" />
          <path fill="#68c9e4" stroke="none" d="M83 72Q76 39 175 27q-62 19-76 46Z" />
          <path fill="#233e68" d="M91 85q100-31 214 0v25q-109-25-214 0Z" />
          <path fill="#477eb1" d="M93 107q101-34 210 0c-16 31-59 23-107 18s-84 15-103-18Z" />
          <circle cx="200" cy="78" r="28" fill="#ffb457" />
          <path stroke="#fff8df" strokeWidth="3" d="M188 70h24v16h-24zm0 0 12 10 12-10" />
        </g>
        <g fill="#253c61" stroke="none" className="post-eyes">
          <ellipse cx="137" cy="166" rx="12" ry="17" />
          <ellipse cx="263" cy="166" rx="12" ry="17" />
          <circle fill="white" cx="140" cy="160" r="5" />
          <circle fill="white" cx="266" cy="160" r="5" />
        </g>
        <g stroke="none" fill="#ffb6a3">
          <ellipse cx="111" cy="187" rx="17" ry="8" />
          <ellipse cx="289" cy="187" rx="17" ry="8" />
        </g>
        <path fill="#f67942" d="M178 181q22 54 44 0Z" />
        <path fill="#ffc25e" d="M174 181q26-31 52 0-26 12-52 0Z" />
      </g>
      <g className="post-wing">
        <path
          fill="#e6f6fa"
          d="M121 233q-49-6-88 46c-14 19 4 22 19 16-6 15 0 21 19 13q7 13 33-8t33-40"
        />
      </g>
      <g transform="translate(400 0) scale(-1 1)">
        <g className="post-wing">
          <path
            fill="#e6f6fa"
            d="M121 233q-49-6-88 46c-14 19 4 22 19 16-6 15 0 21 19 13q7 13 33-8t33-40"
          />
        </g>
      </g>
    </svg>
  )
}

function Signature({ label, accept }: { label: string; accept: () => void }) {
  const ink = useRef<SVGPathElement>(null)
  const tip = useRef<SVGCircleElement>(null)
  const stroke = useRef<{ pointer: number; path: string; bounds: DOMRect } | null>(null)

  function draw(event: PointerEvent<HTMLButtonElement>) {
    const line = stroke.current
    if (!line || line.pointer !== event.pointerId) return
    const { left, top, width, height } = line.bounds
    const x = Math.round(((event.clientX - left) * 300) / width)
    const y = Math.round(((event.clientY - top) * 100) / height)
    line.path += `${line.path ? "L" : "M"}${x} ${y}`
    ink.current!.setAttribute("d", line.path)
    tip.current!.setAttribute("cx", String(x))
    tip.current!.setAttribute("cy", String(y))
  }

  function cancel(event: PointerEvent<HTMLButtonElement>) {
    if (stroke.current?.pointer !== event.pointerId) return
    stroke.current = null
    ink.current?.removeAttribute("d")
    tip.current?.removeAttribute("cx")
  }

  return (
    <button
      type="button"
      className="post-sign"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || stroke.current) return
        const target = event.currentTarget
        target.setPointerCapture(event.pointerId)
        stroke.current = {
          pointer: event.pointerId,
          path: "",
          bounds: target.getBoundingClientRect(),
        }
        draw(event)
      }}
      onPointerMove={draw}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onPointerUp={(event) => {
        if (stroke.current?.pointer !== event.pointerId) return
        draw(event)
        stroke.current = null
      }}
      onClick={accept}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 300 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
      >
        <path
          ref={ink}
          fill="none"
          stroke="#1188b8"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle ref={tip} r="5" fill="#ffac4f" stroke="white" strokeWidth="2" />
      </svg>
      <span className="flex items-center justify-center gap-2 font-semibold">
        <PenLine className="size-5" />
        {label}
      </span>
    </button>
  )
}

export function Delivery({ year, t, reveal }: { year: number; t: Translate; reveal: () => void }) {
  const [open, setOpen] = useState(false)
  const [signed, setSigned] = useState(false)
  const haptic = useHaptics()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setSigned(false)
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="group flex min-h-44 flex-col items-center justify-center gap-4 font-semibold text-[#8d381d]"
        >
          <MailOpen
            className="size-14 -rotate-6 motion-safe:transition-transform motion-safe:group-hover:rotate-0 motion-safe:group-active:scale-90"
            strokeWidth={1.3}
          />
          {t("unseal")}
        </button>
      </DialogTrigger>
      <DialogContent
        className="post-delivery"
        showCloseButton={false}
        aria-describedby={undefined}
        data-signed={signed}
      >
        <style>{deliveryStyle}</style>
        <DialogTitle className="sr-only">{t("post", { year })}</DialogTitle>
        <div className="post-sky" aria-hidden="true">
          <div className="post-diamond" />
          <div className="post-diamond" />
          {Array.from({ length: 18 }, (_, i) => (
            <Sparkle
              key={i}
              fill="currentColor"
              strokeWidth={0}
              style={{
                left: `${(i * 37 + 3) % 98}%`,
                top: `${(i * 59 + 11) % 97}%`,
                animationDelay: `${-(i % 7) * 0.29}s`,
              }}
            />
          ))}
        </div>
        <div className="post-stage">
          <Courier />
          <div className="post-mail" aria-hidden="true">
            <span>1</span>
          </div>
          <div className="post-paper">
            <div className="post-mark">
              <Send strokeWidth={1.4} />
            </div>
            <p className="text-center font-serif font-bold tracking-wider">{t("post", { year })}</p>
            <Signature
              label={t("sign")}
              accept={() => {
                if (signed) return
                haptic("confirm")
                if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) reveal()
                else setSigned(true)
              }}
            />
          </div>
        </div>
        {signed && <div className="post-flash" aria-hidden="true" onAnimationEnd={reveal} />}
        <div className="post-actions">
          <DialogClose aria-label={t("cancel")}>
            <X className="size-5" />
          </DialogClose>
          <button type="button" onClick={reveal}>
            {t("skipDelivery")}
            <ChevronsRight className="size-4" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
