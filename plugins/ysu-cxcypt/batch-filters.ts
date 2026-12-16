import type { Translator } from "@orahako/sdk"
import type { CxcyptBatch } from "./client"
import type { CxcyptDictionary } from "./dictionary"

export const CURRENT_BATCH_VALUE = "__current"

export function getCxcyptBatchFilters(
  batches: readonly CxcyptBatch[],
  batch: string | undefined,
  t: Translator<CxcyptDictionary>
) {
  const chips = [
    { value: CURRENT_BATCH_VALUE, label: batches[0]?.name ?? t("cxcypt.batch") },
    { value: "all", label: t("cxcypt.allBatches") },
    ...batches.slice(1).map((item) => ({ value: item.batchId, label: item.name })),
  ]
  const activeValue = batch ?? CURRENT_BATCH_VALUE
  const activeLabel = chips.find((chip) => chip.value === activeValue)?.label ?? t("cxcypt.batch")
  return { chips, activeValue, activeLabel }
}
