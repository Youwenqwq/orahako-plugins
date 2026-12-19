import { useEffect, useState } from "react"
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  RotateCcw,
  Send,
  X,
} from "lucide-react"
import type { ProviderRuntimeSnapshot, SessionSnapshot } from "@orahako/academic-sdk"
import type { DerivedComponentProps, ObservableSource, RouteLocation } from "@orahako/sdk"
import { Button, Checkbox } from "@orahako/ui-primitives"
import { art, plane, planePosition, sunlight, trail } from "./illustration"
import { ChapterBody } from "./chapters"
import type { dictionary } from "./dictionary"
import { chapters, type Extra, type Period, type Story } from "./story"

const readerMotion = `
@keyframes review-glide {
  0% { transform: translate(-168px,36px) rotate(9deg); opacity: 0 }
  18% { opacity: 1 }
  55% { transform: translate(-35px,9px) rotate(-5deg) }
  78% { transform: translate(-8px,-5px) rotate(3deg) }
  100% { transform: none }
}
@keyframes review-trail {
  from { stroke-dashoffset: 80; opacity: 0 }
  to { stroke-dashoffset: 0; opacity: 1 }
}
@keyframes review-glint { 50% { opacity: .4 } }
@keyframes review-rise {
  from { opacity: 0; transform: translateY(14px) }
}
@keyframes review-bars {
  from { transform: scaleY(0) }
}
@keyframes review-stamp {
  0% { opacity: 0; transform: rotate(-12deg) scale(1.7) }
  55% { opacity: 1; transform: rotate(3deg) scale(.9) }
  78% { transform: rotate(-2deg) scale(1.05) }
  100% { transform: none }
}
@media (prefers-reduced-motion: no-preference) {
  [data-review-plane] { animation: review-glide 2.6s cubic-bezier(.22,.75,.28,1) backwards }
  [data-review-trail] { animation: review-trail 2.6s ease-out backwards }
  [data-review-glint] { animation: review-glint 2s ease-in-out 2 }
  [data-review-cover] > * {
    animation: review-rise 520ms cubic-bezier(.2,.75,.25,1) backwards;
  }
  [data-review-cover] > h1 { animation-delay: 70ms }
  [data-review-cover] > p { animation-delay: 135ms }
  [data-review-cover] > fieldset, [data-review-cover] > div:last-of-type { animation-delay: 200ms }
  [data-review-figure] { animation: review-rise 440ms ease-out backwards }
  [data-review-bar] { transform-origin: bottom; animation: review-bars 480ms cubic-bezier(.2,.8,.3,1) backwards }
  [data-review-stamp] { animation: review-stamp 450ms ease-out backwards }
  [data-review-stamp="score"] { animation-delay: 160ms }
}
`

export interface ReviewInject {
  hooks: {
    session: ObservableSource<SessionSnapshot>
    provider: ObservableSource<ProviderRuntimeSnapshot>
    location: ObservableSource<RouteLocation>
  }
  period(year: string | undefined, zone: string): Period
  available: readonly Extra[]
  generate(period: Period, extras: readonly Extra[]): Promise<Story>
  cancel(): void
  close(): void
  openGrades?(): void
  selectYear(year: number): void
}

type Props = DerivedComponentProps<
  Record<string, never>,
  typeof dictionary,
  undefined,
  undefined,
  ReviewInject
>
export function ReviewPage(props: Props) {
  const provider = props.useProvider()
  const raw = props.useLocation((location) => location.params.year)
  const user = props.useSession((session) =>
    session.isAuthenticated &&
    !session.sessionExpired &&
    session.activeSchoolId === provider.schoolId
      ? session.username
      : null
  )
  if (!user || !provider.provider)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <p>{props.t("login")}</p>
        <Button onClick={props.close}>{props.t("close")}</Button>
      </div>
    )
  const period = props.period(raw, provider.provider.timeZone)
  return (
    <Reader
      key={JSON.stringify([provider.generation, user, period.year])}
      {...props}
      school={provider.provider.name}
      edition={period}
    />
  )
}

function Reader({
  edition,
  school,
  t,
  generate,
  available,
  cancel,
  close,
  selectYear,
  openGrades,
}: Props & { school: string; edition: Period }) {
  const { year, through, current } = edition
  const [extras, setExtras] = useState<Extra[]>([])
  const [story, setStory] = useState<Story>()
  const [index, setIndex] = useState(0)
  const [backward, setBackward] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [status, setStatus] = useState<"idle" | "loading" | "empty" | "error">("idle")
  const pages = story ? chapters(story, revealed) : []
  const chapter = pages[index]
  const last = index === pages.length - 1
  const loading = status === "loading"
  useEffect(() => cancel, [cancel])
  function restart() {
    cancel()
    setStory(undefined)
    setRevealed(false)
    setStatus("idle")
    setIndex(0)
    setBackward(false)
  }
  function turn(step: -1 | 1) {
    const next = index + step
    if (next < 0 || next >= pages.length) return restart()
    setBackward(step < 0)
    setIndex(next)
  }
  async function start() {
    setStory(undefined)
    setStatus("loading")
    try {
      const result = await generate(edition, extras)
      setStory(result)
      setStatus(chapters(result).length ? "idle" : "empty")
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setStatus("error")
    }
  }
  const cover = !chapter
  return (
    <article
      className="flex min-h-0 flex-1 flex-col bg-[#fff6e5] text-[#293554] [--primary-foreground:#fff6e5] [--primary:#a03e26] landscape:flex-row"
      aria-label={t("post", { year })}
    >
      <style>{readerMotion}</style>
      <header
        className={`relative isolate flex flex-col justify-between text-[#fff6e5] ${cover ? "min-h-[24dvh] flex-1" : "h-[clamp(7rem,calc(100dvh-34rem),min(30dvh,24rem))] shrink-0"} landscape:h-auto landscape:min-h-0 landscape:w-[48%] landscape:flex-none lg:landscape:w-[54%]`}
      >
        <div
          aria-hidden="true"
          className="[container-type:size] absolute inset-0 -z-20 overflow-hidden"
        >
          <svg
            viewBox="0 0 800 600"
            className={`absolute top-1/2 aspect-4/3 w-[max(100cqw,133.333cqh)] max-w-none -translate-y-1/2 motion-safe:transition-[left,translate,filter] motion-safe:duration-700 ${chapter === "room" ? "left-0" : chapter === "letter" ? "left-full -translate-x-full hue-rotate-[-32deg]" : "left-[55%] -translate-x-[55%]"} ${chapter === "morning" ? "brightness-110 saturate-125" : ""}`}
          >
            <image href={art} width="800" height="600" />
            <path data-review-glint="" fill="#ffe499" d={sunlight} />
            <path
              data-review-trail=""
              fill="none"
              stroke="#fff3ce"
              strokeWidth="2"
              strokeDasharray="8 8"
              d={trail}
            />
            <g transform={planePosition}>
              <g data-review-plane="">
                {plane.map(([fill, d]) => (
                  <path key={fill} fill={fill} d={d} />
                ))}
              </g>
            </g>
          </svg>
        </div>
        <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,#19244099,transparent_34%,transparent_70%,#19244099)]" />
        <div className="flex items-center gap-2 p-3 sm:p-5">
          <button
            type="button"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-[#1c2749]/45 backdrop-blur-sm transition-colors hover:bg-[#1c2749]/75"
            aria-label={t("close")}
            onClick={close}
          >
            <X className="size-5" />
          </button>
          <span className="font-mono text-xs font-semibold tracking-wider drop-shadow-sm sm:text-sm">
            {t("brand")}
          </span>
        </div>
        <p className="self-end px-6 pb-4 font-mono text-xs font-semibold tracking-widest drop-shadow-md sm:px-9 sm:pb-7 sm:text-sm">
          {school} · {year}
        </p>
        {chapter && (
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-[#fff6e5]/35">
            <div
              className="h-full origin-left bg-[#ffb065] motion-safe:transition-transform motion-safe:duration-300"
              style={{ transform: `scaleX(${(index + 1) / pages.length})` }}
            />
          </div>
        )}
      </header>
      <div
        className={`min-h-0 min-w-0 overflow-y-auto overscroll-contain ${cover ? "shrink" : "flex-1"} landscape:flex-1`}
        key={chapter ?? "cover"}
      >
        <section
          data-review-cover={cover ? "" : undefined}
          className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-5 px-7 py-7 max-[360px]:gap-3 max-[360px]:px-5 max-[360px]:py-4 sm:gap-6 sm:px-12 sm:py-10 landscape:max-lg:gap-3 landscape:max-lg:px-5 landscape:max-lg:py-3"
        >
          <div className="flex items-center gap-3 font-mono text-sm font-semibold tracking-wide text-[#9d402c]">
            <span className="h-1.5 w-14 bg-[repeating-linear-gradient(120deg,#bd5039_0_10px,transparent_10px_16px,#36466c_16px_26px,transparent_26px_32px)]" />
            {cover ? (
              <div className="flex items-center gap-1">
                {year > 2026 && (
                  <button
                    type="button"
                    className="p-2"
                    onClick={() => selectYear(year - 1)}
                    aria-label={`${t("year")} ${year - 1}`}
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                )}
                {t("post", { year })}
                {year < current && (
                  <button
                    type="button"
                    className="p-2"
                    onClick={() => selectYear(year + 1)}
                    aria-label={`${t("year")} ${year + 1}`}
                  >
                    <ChevronRight className="size-4" />
                  </button>
                )}
              </div>
            ) : (
              <span className="tabular-nums">
                {year} &nbsp; / &nbsp; {index + 1} — {pages.length}
              </span>
            )}
          </div>
          {chapter && story ? (
            <>
              <div
                className={`flex flex-1 flex-col justify-center gap-4 leading-relaxed text-pretty wrap-anywhere motion-safe:animate-in motion-safe:duration-300 motion-safe:ease-out motion-safe:fade-in ${backward ? "motion-safe:slide-in-from-left-6" : "motion-safe:slide-in-from-right-6"} max-[360px]:gap-2 max-[360px]:text-sm sm:gap-5 landscape:max-lg:gap-3`}
                aria-live="polite"
              >
                <h1 className="font-serif text-2xl font-bold sm:text-3xl">
                  {t(`heading.${chapter}`)}
                </h1>
                <ChapterBody
                  story={story}
                  t={t}
                  chapter={chapter}
                  year={year}
                  revealed={revealed}
                  reveal={() => setRevealed(true)}
                />
              </div>
              <footer className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-dashed border-[#aa7954]/50 bg-[#fff6e5] py-2 sm:py-3 landscape:max-lg:py-1">
                <button
                  type="button"
                  className="flex min-h-10 items-center gap-2 text-sm font-medium"
                  onClick={() => turn(-1)}
                >
                  <ArrowLeft className="size-4" />
                  {t("previous")}
                </button>
                <Button className="rounded-full px-5" onClick={() => turn(1)}>
                  {t(last ? "replay" : "next")}
                  {last ? <RotateCcw /> : <ArrowRight />}
                </Button>
              </footer>
            </>
          ) : (
            <>
              <h1 className="font-serif text-[clamp(2.25rem,10vw,3.75rem)] leading-[1.15] font-black tracking-tight whitespace-pre-line landscape:text-[clamp(2rem,5vw,4.5rem)]">
                {t("cover")}
              </h1>
              <p className="text-[15px] leading-relaxed text-pretty">{t("intro")}</p>
              {available.length > 0 && (
                <fieldset disabled={loading} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                  <legend className="mb-2 font-semibold">{t("extras")}</legend>
                  {available.map((key) => (
                    <label className="flex items-center gap-2" key={key}>
                      <Checkbox
                        className="border-[#965438]"
                        checked={extras.includes(key)}
                        onCheckedChange={(on) =>
                          setExtras(on ? [...extras, key] : extras.filter((x) => x !== key))
                        }
                      />
                      {t(key)}
                    </label>
                  ))}
                  <p className="w-full text-xs">{t("extraNote")}</p>
                </fieldset>
              )}
              <div className="flex flex-col gap-4">
                <p className="text-xs leading-relaxed text-[#59617a]">
                  {t("scope", { date: through })}
                </p>
                {status === "empty" && !story?.partial && !story?.hiddenGrades && (
                  <p role="status">{t("empty")}</p>
                )}
                {status === "error" && <p role="alert">{t("loadFailed")}</p>}
                <Button
                  size="lg"
                  className="w-full rounded-full"
                  disabled={loading}
                  onClick={start}
                >
                  {loading ? <LoaderCircle className="motion-safe:animate-spin" /> : <Send />}
                  {t(loading ? "loading" : status === "idle" ? "start" : "retry")}
                </Button>
                {loading && (
                  <button type="button" className="text-sm" onClick={restart}>
                    {t("cancel")}
                  </button>
                )}
              </div>
            </>
          )}
          {story && !loading && (story.partial || story.hiddenGrades) && (
            <div className="text-xs leading-relaxed text-[#795237]" role="status">
              {story.partial && <p>{t("partial")}</p>}
              {story.hiddenGrades && (
                <p>
                  {t("pending")}{" "}
                  {openGrades && (
                    <button type="button" className="underline" onClick={openGrades}>
                      {t("seeGrades")}
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </article>
  )
}
