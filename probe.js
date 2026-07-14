// Probe: after a search, find the element that holds the result message.
const { chromium } = require("playwright");

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto("https://www.unionmoto.com.mx/inscripcion");

  const close = page.getByRole("button", { name: "Cerrar" });
  if (await close.isVisible()) await close.click();

  await page.getByPlaceholder("Ej. MCRLLY-1234").fill("MCRLLY-1025");
  await page.getByRole("button", { name: "Buscar folio" }).click();
  await page.waitForTimeout(1500);

  // Identify the next interaction required before extracting every visible field.
  const messages = await page.$$eval("*", (els) =>
    els
      .filter((e) => e.children.length === 0)
      .map((e) => e.textContent.trim())
      .filter((t) => /folio|registro|encontr/i.test(t) && t.length < 120)
  );

  const controls = await page.locator(
    "button, input, select, textarea, [role='button'], [role='radio']"
  ).evaluateAll((elements) =>
    elements.map((element) => ({
      tag: element.tagName.toLowerCase(),
      text: element.textContent.trim(),
      type: element.getAttribute("type"),
      name: element.getAttribute("name"),
      value: element.getAttribute("value"),
      ariaLabel: element.getAttribute("aria-label"),
    }))
  );

  const recordCard = page.locator("button").filter({ hasText: /Piloto|Copiloto/i }).last();
  if (await recordCard.count()) {
    await recordCard.click();
    await page.waitForTimeout(500);
  }

  console.log(JSON.stringify({
    messages: [...new Set(messages)],
    controls,
    detail: await page.locator("body").innerText(),
  }, null, 2));

  await browser.close();
}

main();
