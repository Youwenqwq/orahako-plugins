import { describe, expect, it } from "vitest"
import { createTranslator } from "@orahako/sdk"
import { dictionary } from "../src/dictionary"
import { chapters, postcard, resolvePeriod, type Story } from "../src/story"

const t = createTranslator(dictionary, () => "zh")
const empty: Story = { partial: false, hiddenGrades: false }

describe("year review postcards", () => {
  it("keeps December mail reachable in January and bounds the dates", () => {
    expect(resolvePeriod(undefined, "2027-01-15")).toMatchObject({
      year: 2026,
      through: "2026-12-31",
    })
    expect(resolvePeriod("2027", "2027-01-15").through).toBe("2027-01-15")
    expect(resolvePeriod("2026", "2028-09-02").through).toBe("2026-12-31")
    for (const bad of ["1998", "2030", "2027.3", "xxx"])
      expect(resolvePeriod(bad, "2027-02-01").through).toBe("2027-02-01")
  })
  it("skips missing chapters and empty community results", () => {
    expect(chapters({ ...empty, hiddenGrades: true, innovation: { count: 0 } })).toEqual([])
    expect(chapters({ ...empty, labor: { count: 1 } })).toEqual(["labor", "postcard", "letter"])
  })
  it("does not expose grade-derived awards, class names or community results on public cards", () => {
    const personal: Story = {
      ...empty,
      grades: {
        top: { name: "Algorithms", score: 99 },
        excellent: 1,
        courses: 2,
        credits: 5,
        average: 92.625,
      },
      labor: { hours: 20, count: 2 },
    }
    expect(chapters(personal)).not.toContain("star")
    expect(chapters(personal, true)).toContain("star")
    expect(postcard(personal, t, false)).toEqual(postcard(empty, t, false))
    const print = postcard(personal, t, true)
    expect(print.stats).toEqual([
      ["通过学分", 5],
      ["加权均分", 92.63],
    ])
    expect(print.badges).toEqual(["高分集邮家"])
    expect(JSON.stringify(print)).not.toContain("Algorithms")
  })
})
