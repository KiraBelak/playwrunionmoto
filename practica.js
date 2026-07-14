// Export every visible value and asset reference available for found folios.
const { chromium } = require("playwright");
const fs = require("fs");

const URL = "https://www.unionmoto.com.mx/inscripcion";
const START_FOLIO = 7257;
const END_FOLIO = 9999;
const FOUND_CSV_PATH = "final.csv";
const DETAILS_CSV_PATH = "detalles.csv";
const ERRORS_CSV_PATH = "errores.csv";
const MAX_ATTEMPTS = 3;
const RESULT_TIMEOUT_MS = 30_000;
const remainingFolios = Array.from(
  { length: END_FOLIO - START_FOLIO + 1 },
  (_, index) => `MCRLLY-${(START_FOLIO + index).toString().padStart(4, "0")}`
);

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function readFolios(path) {
  if (!fs.existsSync(path)) return new Set();

  return new Set(
    fs
      .readFileSync(path, "utf8")
      .match(/MCRLLY-\d{4}/g) || []
  );
}

function ensureCsv(path, header) {
  if (!fs.existsSync(path)) fs.writeFileSync(path, `${header}\n`, "utf8");
}

async function closeModal(page) {
  const close = page.getByRole("button", { name: "Cerrar" }).first();

  // The promo popup is rendered shortly after the initial page load.
  await page.waitForTimeout(250);

  if (await close.isVisible()) {
    try {
      await close.click({ force: true, timeout: 5_000 });
    } catch {
      // Do not prevent the lookup from continuing when the popup disappears.
    }
  }
}

async function searchFolio(page, folio) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await page.goto(URL, { waitUntil: "domcontentloaded" });
      await closeModal(page);

      await page.getByPlaceholder("Ej. MCRLLY-1234").fill(folio);
      await page.getByRole("button", { name: "Buscar folio" }).click({
        force: true,
        timeout: 10_000,
      });

      await page.waitForFunction(
        () => {
          const text = document.body.innerText;
          return /folio encontrado/i.test(text) || /no se encontró ningún registro/i.test(text);
        },
        undefined,
        { timeout: RESULT_TIMEOUT_MS }
      );

      const text = await page.locator("body").innerText();
      return /folio encontrado/i.test(text)
        ? "FOLIO ENCONTRADO"
        : "No se encontró ningún registro con ese folio.";
    } catch (error) {
      console.warn(`${folio}: intento ${attempt}/${MAX_ATTEMPTS} falló: ${error.message}`);
      if (attempt === MAX_ATTEMPTS) return { error: error.message };
    }
  }
}

function appendError(folio, error) {
  fs.appendFileSync(
    ERRORS_CSV_PATH,
    [folio, new Date().toISOString(), error].map(csvCell).join(",") + "\n",
    "utf8"
  );
}

async function collectDetails(page, folio) {
  const cards = page.locator("button").filter({ hasText: /Piloto|Copiloto/i });
  const cardCount = await cards.count();
  const rows = [];

  for (let index = 0; index < cardCount; index += 1) {
    // Opening a participant card replaces the chooser screen. Reload the
    // folio before opening the next participant in a group.
    if (index > 0) {
      const result = await searchFolio(page, folio);
      if (result?.error) throw new Error(result.error);
    }

    const card = page.locator("button").filter({ hasText: /Piloto|Copiloto/i }).nth(index);
    const cardText = (await card.innerText()).trim();
    const roleMatch = cardText.match(/Piloto|Copiloto/i);
    const role = roleMatch?.[0] || "";
    const roleIndex = roleMatch?.index ?? cardText.length;
    const name = cardText.slice(0, roleIndex).trim();
    const status = role ? cardText.slice(roleIndex + role.length).trim() : "";

    await card.click({ force: true, timeout: 10_000 });
    await page.waitForTimeout(500);

    const detailText = (await page.locator("body").innerText()).trim();
    const progress = detailText.match(/\d+\/\d+\s+oblig\.[^\n]*/i)?.[0] || "";
    const imageUrls = await page.locator("img").evaluateAll((images) =>
      [...new Set(images.map((image) => image.currentSrc || image.src).filter(Boolean))]
    );
    const links = await page.locator("a").evaluateAll((anchors) =>
      [...new Set(anchors.map((anchor) => anchor.href).filter(Boolean))]
    );

    rows.push({
      folio,
      nombre: name,
      rol: role,
      estado: status,
      progreso: progress,
      tarjeta: cardText,
      detalle: detailText,
      imagenes: JSON.stringify(imageUrls),
      enlaces: JSON.stringify(links),
    });
  }

  return rows;
}

function appendDetails(rows) {
  for (const row of rows) {
    fs.appendFileSync(
      DETAILS_CSV_PATH,
      [
        row.folio,
        row.nombre,
        row.rol,
        row.estado,
        row.progreso,
        row.tarjeta,
        row.detalle,
        row.imagenes,
        row.enlaces,
      ].map(csvCell).join(",") + "\n",
      "utf8"
    );
  }
}

async function exportFolio(page, folio, processedFolios) {
  if (processedFolios.has(folio)) return;

  const rows = await collectDetails(page, folio);
  if (rows.length === 0) throw new Error("No se encontró ninguna tarjeta de participante.");
  appendDetails(rows);
  processedFolios.add(folio);
  console.log(`${folio}: ${rows.length} registro(s) detallado(s)`);
}

async function main() {
  ensureCsv(FOUND_CSV_PATH, "folio,resultado");
  ensureCsv(
    DETAILS_CSV_PATH,
    "folio,nombre,rol,estado,progreso,tarjeta,detalle,imagenes,enlaces"
  );
  ensureCsv(ERRORS_CSV_PATH, "folio,fecha,error");

  const foundFolios = readFolios(FOUND_CSV_PATH);
  const processedFolios = readFolios(DETAILS_CSV_PATH);
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  // First export full details for the folios already found in final.csv.
  for (const folio of foundFolios) {
    const result = await searchFolio(page, folio);
    if (result?.error) {
      appendError(folio, result.error);
      continue;
    }
    try {
      await exportFolio(page, folio, processedFolios);
    } catch (error) {
      appendError(folio, error.message);
      console.warn(`${folio} -> error al extraer detalle; se continúa con el siguiente folio.`);
    }
  }

  // Then resume the pending range and export details as soon as a folio is found.
  for (const folio of remainingFolios) {
    const result = await searchFolio(page, folio);
    if (result?.error) {
      appendError(folio, result.error);
      console.warn(`${folio} -> error registrado; se continúa con el siguiente folio.`);
      continue;
    }

    console.log(`${folio} -> ${result}`);

    if (!/folio encontrado|folio válido|bienvenid/i.test(result)) continue;

    if (!foundFolios.has(folio)) {
      fs.appendFileSync(FOUND_CSV_PATH, `${csvCell(folio)},${csvCell(result)}\n`, "utf8");
      foundFolios.add(folio);
    }

    try {
      await exportFolio(page, folio, processedFolios);
    } catch (error) {
      appendError(folio, error.message);
      console.warn(`${folio} -> error al extraer detalle; se continúa con el siguiente folio.`);
    }
  }

  await browser.close();
  console.log(`\nFinished. Details saved to ${DETAILS_CSV_PATH}`);
}

main();
