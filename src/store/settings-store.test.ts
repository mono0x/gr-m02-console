import { afterEach, describe, expect, it } from "vitest"
import { useSettingsStore } from "./settings-store"

afterEach(() => useSettingsStore.getState().reset())

describe("settings invalidation after Console commands", () => {
  it("clears only the affected NMEA rates until all types are reset", () => {
    const { setValue, invalidate } = useSettingsStore.getState()
    setValue("063:0", "062", ["0", "1"], { type: "0", rate: 1 })
    setValue("063:1", "062", ["1", "2"], { type: "1", rate: 2 })
    setValue("051", "050", ["1000"], { rateMs: 1000 })
    invalidate("062", ["0", "3"])
    expect(Object.keys(useSettingsStore.getState().values).sort()).toEqual(["051", "063:1"])
    invalidate("062", ["-1", "0"])
    expect(Object.keys(useSettingsStore.getState().values)).toEqual(["051"])
    invalidate("007", [])
    expect(useSettingsStore.getState().values).toEqual({})
  })

  it("retains the UART0 rate when another port changes", () => {
    const { setValue, invalidate } = useSettingsStore.getState()
    setValue("865:0,0", "864", ["115200"], { baudRate: 115200 })
    invalidate("864", ["0", "1", "9600"])
    expect(useSettingsStore.getState().values["865:0,0"].fields).toEqual(["115200"])
    invalidate("864", ["0", "0", "9600"])
    expect(useSettingsStore.getState().values).toEqual({})
  })
})
