import type { Grade } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import manifest from "../manifest.json"
import { dictionary } from "./dictionary"
import { navigation, page, services } from "./meta"
import { ReviewPage, type ReviewInject } from "./page"
import { loadReport, schoolDate, termsForYear } from "./report"
import { resolvePeriod, type Additions } from "./story"

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    gradeVisibility: {
      visibleGrades(grades: readonly Grade[]): readonly Grade[] | null
    }
  }
}

export const YEAR_REVIEW_PLUGIN_ID = manifest.id
export const yearReviewPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: services,
  optionalInject: ["gradeVisibility", "laborYearReview", "innovationYearReview"],
  apply(ctx) {
    const { ui, provider, session, router, query, gradeVisibility } = ctx
    ctx.i18n.register(dictionary)
    const contributions = { labor: ctx.laborYearReview, innovation: ctx.innovationYearReview }
    const available = (["labor", "innovation"] as const).filter((key) => contributions[key])
    let active: AbortController | undefined
    const cancel = () => {
      active?.abort()
      active = undefined
    }
    let user = session.getSnapshot().username
    const unsubscribe = session.subscribe(() => {
      const next = session.getSnapshot()
      if (!next.isAuthenticated || next.sessionExpired || user !== next.username) cancel()
      user = next.username
    })
    ctx.on("provider/changed", cancel)
    ctx.effect(() => () => {
      unsubscribe()
      cancel()
    })
    ui.registerPage(
      {
        ...page,
        dictionary,
        inject: (): ReviewInject => ({
          hooks: { session: session.state, provider: provider.state, location: router.current },
          available,
          cancel,
          close: () => router.back(),
          openGrades: gradeVisibility ? () => router.push({ route: "grades" }) : undefined,
          selectYear: (year) => router.replace({ route: page.route, params: { year } }),
          period: (year, zone) => resolvePeriod(year, schoolDate(new Date(), zone)),
          async generate({ year, through }, extras) {
            const school = provider.getActive()
            const identity = session.getSnapshot()
            if (
              identity.activeSchoolId !== school.id ||
              !identity.isAuthenticated ||
              identity.sessionExpired
            )
              throw new Error("Inactive session")
            cancel()
            const request = new AbortController()
            active = request
            const { signal } = request
            try {
              const report = await loadReport({
                year,
                through,
                timeZone: school.timeZone,
                terms: termsForYear(year, school),
                query,
                signal,
                visibleGrades: gradeVisibility?.visibleGrades,
              })
              const additions: Additions = {}
              let partial = report.partial
              for (const key of extras) {
                signal.throwIfAborted()
                const source = contributions[key]
                if (!source) continue
                try {
                  additions[key] = await source.summarize(year, through)
                } catch {
                  partial = true
                }
              }
              signal.throwIfAborted()
              return { ...report, ...additions, partial }
            } finally {
              if (active === request) active = undefined
            }
          },
        }),
      },
      ReviewPage
    )
    ui.registerNavigation(navigation)
  },
})
export default yearReviewPlugin
