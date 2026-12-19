import { useState } from "react"
import { Stamp, Download, LoaderCircle } from "lucide-react"
import { Delivery } from "./delivery"
import { Button, Checkbox, useSaveImage } from "@orahako/ui-primitives"
import { printCard } from "./illustration"
import { postcard, type Story, type Chapter } from "./story"
import type { Translate } from "./dictionary"

interface Props {
  story: Story
  year: number
  t: Translate
}

const accent = "font-serif text-4xl font-bold tracking-tight text-[#aa4227] sm:text-5xl"
function Figures({ items }: { items: [string, number][] }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-3">
      {items.map(([label, value], index) => (
        <div
          key={label}
          data-review-figure=""
          style={{ animationDelay: `${60 + index * 85}ms` }}
          className="flex flex-col-reverse gap-1"
        >
          <dt className="text-xs font-medium">{label}</dt>
          <dd className={accent}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Keepsake({ story, year, t }: Props) {
  const [personal, setPersonal] = useState(false)
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle")
  const saveImage = useSaveImage()
  const card = postcard(story, t, personal)
  async function save() {
    setStatus("saving")
    try {
      const image = await printCard(card, t("post", { year }), t("brand"))
      const result = await saveImage(image, `orahako-${year}.png`)
      setStatus(
        result.status === "unsupported"
          ? "failed"
          : result.status === "cancelled"
            ? "idle"
            : "saved"
      )
    } catch {
      setStatus("failed")
    }
  }
  return (
    <>
      <h3 className="font-serif text-3xl font-bold text-[#aa4227] sm:text-4xl">{card.badges[0]}</h3>
      {card.badges.length > 1 && <p className="text-sm">{card.badges.slice(1).join("  /  ")}</p>}
      <Figures items={card.stats} />
      {story.grades && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            className="border-[#965438]"
            checked={personal}
            disabled={status === "saving"}
            onCheckedChange={(on) => {
              setPersonal(on === true)
              setStatus("idle")
            }}
          />
          {t("include")}
        </label>
      )}
      <p className="text-xs">{t("safe")}</p>
      <Button className="self-start rounded-full" onClick={save} disabled={status === "saving"}>
        {status === "saving" ? <LoaderCircle className="motion-safe:animate-spin" /> : <Download />}
        {t("save")}
      </Button>
      {(status === "saved" || status === "failed") && (
        <p role="status" className="text-sm">
          {t(status)}
        </p>
      )}
    </>
  )
}

export function ChapterBody({
  chapter,
  story,
  year,
  t,
  revealed,
  reveal,
}: Props & { chapter: Chapter; revealed: boolean; reveal: () => void }) {
  const [guess, setGuess] = useState<number>()
  const [reply, setReply] = useState<"yesReply" | "noReply">()
  const { schedule: s, grades: g, exams, labor, innovation } = story
  switch (chapter) {
    case "schedule": {
      if (!s) return null
      const max = Math.max(...s.months)
      return (
        <>
          <Figures items={[[t("sections"), s.sections]]} />
          <p>{t("courseLine", { courses: s.courses, days: s.days })}</p>
          <div className="flex h-24 items-end gap-1 max-[360px]:h-16">
            {s.months.map((count, i) => (
              <div
                key={i}
                className="flex h-full flex-1 flex-col justify-end gap-1 text-center text-xs"
                title={t("month", { month: i + 1, count })}
                aria-label={t("month", { month: i + 1, count })}
              >
                <div
                  className={`min-h-0.5 rounded-t-sm ${count === max ? "bg-[#af452d]" : "bg-[#e99b6e]"}`}
                  data-review-bar=""
                  style={{ height: `${(count / max) * 75}%`, animationDelay: `${90 + i * 35}ms` }}
                />
                {i + 1}
              </div>
            ))}
          </div>
          <p className="text-sm font-semibold">
            {t("month", { month: s.months.indexOf(max) + 1, count: max })}
          </p>
          <p>{t("scheduleLine")}</p>
        </>
      )
    }
    case "morning": {
      if (!s) return null
      const answer = s.mornings < 20 ? 0 : s.mornings < 50 ? 1 : 2
      return guess === undefined ? (
        <>
          <p className="font-serif text-2xl font-semibold">{t("ask")}</p>
          {(["a", "b", "c"] as const).map((key, i) => (
            <button
              type="button"
              className="min-h-11 border-b border-dashed border-[#b86542]/50 py-2 text-left font-medium transition-colors hover:text-[#aa4227]"
              onClick={() => setGuess(i)}
              key={key}
            >
              {t(key)}
            </button>
          ))}
        </>
      ) : (
        <>
          <Figures items={[[t("mornings"), s.mornings]]} />
          <p className="font-semibold">{t(guess === answer ? "correct" : "wrong")}</p>
          <p>{t(s.mornings ? "early" : "zero")}</p>
          {s.evenings > 0 && <p>{t("night", { count: s.evenings })}</p>}
        </>
      )
    }
    case "day":
      return (
        s && (
          <>
            <h3 className={accent}>{s.busiest.date.slice(5).replace("-", " / ")}</h3>
            <ol className="divide-y divide-dashed divide-[#ab6c44]/40 text-sm">
              {s.busiest.lessons.map(({ name, start, end }, i) => (
                <li className="flex gap-4 py-2" key={i}>
                  <span className="min-w-20 shrink-0 font-semibold text-[#944228]">
                    {t("lesson", { start, end })}
                  </span>
                  {name}
                </li>
              ))}
            </ol>
            <p>{t("busy", { count: s.busiest.sections })}</p>
          </>
        )
      )
    case "room":
      return (
        s?.room && (
          <>
            <h3 className={accent}>{s.room.name}</h3>
            <p>{t("roomLine", { count: s.room.sections })}</p>
            <p>{t("roomJoke")}</p>
          </>
        )
      )
    case "exams":
      return (
        exams && (
          <>
            <Figures items={[[t("examCount"), exams.count]]} />
            <p>{t("examLine", { date: exams.peak.start, count: exams.peak.count })}</p>
            <p>{t(exams.peak.count >= 3 ? "examJoke" : "single")}</p>
          </>
        )
      )
    case "grades": {
      if (!g) return null
      if (!revealed) return <Delivery year={year} t={t} reveal={reveal} />
      const items: [string, number][] = [[t("credits"), g.credits]]
      if (g.average !== undefined) items.push([t("weighted"), Number(g.average.toFixed(2))])
      return (
        <>
          <Figures items={items} />
          <p>
            {t("gradeLine", { count: g.courses })}{" "}
            {g.excellent > 0 && t("great", { count: g.excellent })}
          </p>
          {g.average !== undefined && <p className="text-xs">{t("gradeNote")}</p>}
        </>
      )
    }
    case "star":
      return (
        g?.top && (
          <>
            <div className="flex items-center gap-3">
              <Stamp data-review-stamp="score" className="size-10 rotate-12 text-[#ab4229]" />
              <span className={accent}>{g.top.score}</span>
            </div>
            <h3 className="text-2xl font-semibold">{g.top.name}</h3>
            <p>
              {t("starLine")}{" "}
              {g.top.aboveMean !== undefined &&
                g.top.aboveMean >= 0.05 &&
                t("gap", { diff: g.top.aboveMean.toFixed(1) })}
            </p>
            <p>{t("starNote")}</p>
          </>
        )
      )
    case "labor":
      return (
        labor && (
          <>
            <Figures items={[[t("laborCount"), labor.count]]} />
            {labor.hours !== undefined && <p>{t("hours", { hours: labor.hours })}</p>}
            <p>{t("laborLine")}</p>
          </>
        )
      )
    case "innovation":
      return (
        innovation && (
          <>
            <Figures items={[[t("innovationCount"), innovation.count]]} />
            <p>{t("innovationLine")}</p>
          </>
        )
      )
    case "postcard":
      return <Keepsake story={story} year={year} t={t} />
    case "letter":
      return (
        <>
          <p className="font-serif text-[15px] leading-relaxed whitespace-pre-line max-[360px]:text-sm">
            {t("letter")}
          </p>
          <p className="text-right text-sm font-semibold">— {t("signed")}</p>
          <div className="border-t border-dashed border-[#ac6c49]/50 pt-3 text-sm">
            {reply ? (
              <p role="status" className="flex items-center gap-3">
                {reply === "yesReply" && (
                  <Stamp
                    data-review-stamp=""
                    className="size-8 shrink-0 -rotate-12 text-[#ab4229]"
                  />
                )}
                {t(reply)}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2 max-[360px]:text-xs">
                <span className="mr-auto">{t("end", { year })}</span>
                <button type="button" className="min-h-9 px-2" onClick={() => setReply("noReply")}>
                  {t("no")}
                </button>
                <button
                  type="button"
                  className="min-h-9 rounded-full border border-[#ab4229] px-4 text-[#ab4229]"
                  onClick={() => setReply("yesReply")}
                >
                  {t("yes")}
                </button>
              </div>
            )}
          </div>
        </>
      )
  }
}
