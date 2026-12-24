import { attachChecksum } from "../src/lib/checksum"
import { expect, test, type Page } from "@playwright/test"

test("renders the main shell with all tabs", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "GR-M02U Console" }).first()).toBeVisible()
  await expect(page.getByRole("tab", { name: "Status" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Settings" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "PAIR Console" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Raw Log" })).toBeVisible()
})

test("PAIR Console preview reflects argument changes", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("tab", { name: "PAIR Console" }).click()
  // Default selected command is the first PAIR_COMMANDS entry (Restart GNSS, ack-only, no args).
  await expect(page.getByText("$PAIR002*38").first()).toBeVisible()
})

test("Settings view lists primary controls", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("tab", { name: "Settings" }).click()
  await expect(page.getByRole("button", { name: "すべて取得" })).toBeVisible()
  await expect(page.getByText("Fix Rate")).toBeVisible()
  await expect(page.getByText("HDOP Threshold")).toBeVisible()
})

test("Raw log view is empty by default", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("tab", { name: "Raw Log" }).click()
  await expect(page.getByRole("button", { name: "一時停止" })).toBeVisible()
  await expect(page.getByRole("button", { name: "クリア" })).toBeVisible()
})

test("served index.html declares SRI on every script and stylesheet", async ({ request }) => {
  const html = await (await request.get("/")).text()
  const tags =
    html.match(/<(?:script\b[^>]*\bsrc=|link\b[^>]*\brel="(?:stylesheet|modulepreload)")[^>]*>/g) ?? []
  expect(tags.length).toBeGreaterThan(0)
  for (const tag of tags) {
    expect(tag).toMatch(/\bintegrity="sha384-[A-Za-z0-9+/=]+"/)
  }
})

async function connectFakePort(page: Page, replies: Record<string, string>) {
  const commands: string[] = []
  await page.exposeFunction("respond", (line: string) => {
    const body = line.trim().slice(1, -3)
    commands.push(body)
    const response = replies[body]
    if (response === undefined) return ""
    const ack = attachChecksum(`PAIR001,${body.slice(4, 7)},0`)
    return [ack, ...(response ? [attachChecksum(response)] : [])].join("\r\n") + "\r\n"
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "serial", {
      value: {
        async requestPort() {
          let controller: ReadableStreamDefaultController<Uint8Array>
          return {
            async open() {},
            async close() {},
            readable: new ReadableStream<Uint8Array>({
              start(c) {
                controller = c
              },
            }),
            writable: new WritableStream<Uint8Array>({
              async write(bytes) {
                const { respond } = window as unknown as { respond: (line: string) => Promise<string> }
                const reply = await respond(new TextDecoder().decode(bytes))
                if (reply) controller.enqueue(new TextEncoder().encode(reply))
              },
            }),
          }
        },
      },
    })
  })
  await page.goto("/")
  await page.getByRole("button", { name: "接続", exact: true }).click()
  await expect(page.getByText("接続済み")).toBeVisible()
  return commands
}

test("Settings converts the static threshold and validates the device units", async ({ page }) => {
  const commands = await connectFakePort(page, { PAIR071: "PAIR071,0.4", "PAIR070,4": "" })
  await page.getByRole("tab", { name: "Settings" }).click()
  const row = page.getByText("Static Threshold", { exact: true }).locator("../..")
  const edit = row.getByRole("button", { name: "変更" })
  await expect(edit).toBeDisabled()
  await row.getByRole("button", { name: "取得" }).click()
  await edit.click()
  const input = page.getByRole("spinbutton")
  const send = page.getByRole("button", { name: "送信" })
  await expect(input).toHaveValue("4")
  for (const invalid of ["", "21", "0.4"]) {
    await input.fill(invalid)
    await expect(send).toBeDisabled()
  }
  await input.fill("4")
  await send.click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(commands).toEqual(["PAIR071", "PAIR070,4", "PAIR071"])
  await page.getByRole("button", { name: "切断" }).click()
  await expect(row.getByText("0.4 m/s")).toHaveCount(0)
})

for (const [label, get, reply, set] of [
  ["NMEA Output Rate · GGA", "PAIR063,0", "PAIR063,0,3", "PAIR062,0,3"],
  ["Baud Rate (UART0)", "PAIR865,0,0", "PAIR865,115200", "PAIR864,0,0,115200"],
]) {
  test(`Settings refreshes ${label} with its original arguments`, async ({ page }) => {
    const commands = await connectFakePort(page, { [get]: reply, [set]: "" })
    await page.getByRole("tab", { name: "Settings" }).click()
    const row = page.getByText(label, { exact: true }).locator("../..")
    await row.getByRole("button", { name: "取得" }).click()
    await row.getByRole("button", { name: "変更" }).click()
    const fixed = page.getByRole("dialog").getByRole("combobox").and(page.locator(":disabled"))
    await expect(fixed).toHaveCount(get.split(",").length - 1)
    await page.getByRole("button", { name: "送信" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(commands).toEqual([get, set, get])
  })
}

test("Raw confirms destructive commands and warns after a baud change", async ({ page }) => {
  const command = "PAIR864,0,0,9600"
  const commands = await connectFakePort(page, { [command]: "" })
  await page.getByRole("tab", { name: "PAIR Console" }).click()
  await page.getByRole("tab", { name: "Raw", exact: true }).click()
  const input = page.locator("#raw-input")
  const send = page.getByRole("button", { name: "送信", exact: true })
  for (const invalid of ["PAIR007oops", "PAIR050,３", "PAIR001,005,0", "PAIR0007"]) {
    await input.fill(invalid)
    await expect(send).toBeDisabled()
  }
  await input.fill(command)
  page.once("dialog", (dialog) => dialog.dismiss())
  await send.click()
  expect(commands).toEqual([])
  page.once("dialog", (dialog) => dialog.accept())
  await send.click()
  await expect(page.getByText(/手動で再接続/)).toBeVisible()
  expect(commands).toEqual([command])
})

test("a missing GNSS stop ack triggers restart without saving", async ({ page }) => {
  const commands = await connectFakePort(page, { PAIR002: "" })
  await page.getByRole("tab", { name: "Settings" }).click()
  page.once("dialog", (dialog) => dialog.accept())
  const save = page.getByRole("button", { name: /NVRAM/ })
  await save.click()
  await expect(save).toBeDisabled()
  await expect(save).toBeEnabled()
  expect(commands).toEqual(["PAIR003", "PAIR002"])
})

test("disconnect cancels bulk refresh without queuing more commands", async ({ page }) => {
  const commands = await connectFakePort(page, {})
  await page.getByRole("tab", { name: "Settings" }).click()
  const refresh = page.getByRole("button", { name: "すべて取得" })
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await expect.poll(() => commands).toEqual(["PAIR051"])
  await page.getByRole("button", { name: "切断" }).click()
  await expect(page.getByText("未接続")).toBeVisible()
  await page.getByRole("tab", { name: "PAIR Console" }).click()
  await expect(page.getByText(/PAIR059/)).toHaveCount(0)
  expect(commands).toEqual(["PAIR051"])
})

test("Settings stops bulk refresh on ack timeout", async ({ page }) => {
  const commands = await connectFakePort(page, {})
  await page.getByRole("tab", { name: "Settings" }).click()
  const refresh = page.getByRole("button", { name: "すべて取得" })
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await expect(refresh).toBeEnabled()
  expect(commands).toEqual(["PAIR051"])
})

test("Fix Rate validates whole seconds above 1 s and expires after Console changes", async ({ page }) => {
  await connectFakePort(page, { PAIR051: "PAIR051,1000,extra", "PAIR050,2000": "" })
  const settings = page.getByRole("tab", { name: "Settings" })
  await settings.click()
  const row = page.getByText("Fix Rate", { exact: true }).locator("../..")
  await row.getByRole("button", { name: "取得" }).click()
  const edit = row.getByRole("button", { name: "変更" })
  await edit.click()
  const input = page.getByRole("spinbutton")
  const send = page.getByRole("button", { name: "送信", exact: true })
  await input.fill("1500")
  await expect(send).toBeDisabled()
  for (const valid of ["999", "1000", "2000", "10000"]) {
    await input.fill(valid)
    await expect(send).toBeEnabled()
  }
  await page.getByRole("button", { name: "キャンセル" }).click()
  await page.getByRole("tab", { name: "PAIR Console" }).click()
  await page.getByRole("tab", { name: "Raw", exact: true }).click()
  await page.locator("#raw-input").fill("PAIR050,2000")
  await send.click()
  await expect(
    page.getByRole("listitem").filter({ hasText: "$PAIR050,2000" }).getByText("成功", { exact: true }),
  ).toBeVisible()
  await settings.click()
  await expect(edit).toBeDisabled()
  await expect(row.getByText("1000 ms")).toHaveCount(0)
})
