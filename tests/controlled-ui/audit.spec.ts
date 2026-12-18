import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { auditTimeoutSeconds, controlledFixtures, dynamicFinalUrl } from "../../packages/shared/controlled";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { audits, user } from "../../packages/database/schema";
import { connectTestDatabase } from "../database";

const password = "e2e-fixture-only-password";

async function save(page: Page, name: string) {
  const folder = process.env.EIAUDIT_SCREENSHOTS_DIR;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name + ".png"), fullPage: true });
}

async function register(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel("Nome", { exact: true }).fill("Revisão do EiAudit");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("submits a real controlled job and keeps the result and screenshots private", async ({ page, browser }) => {
  const owner = `${randomUUID()}@example.test`;
  const other = `${randomUUID()}@example.test`;
  const baseURL = new URL(await page.context().request.get("/").then((response) => response.url())).origin;
  const outsider = await browser.newContext({ baseURL });
  const { db, client } = connectTestDatabase();
  try {
    await register(page, owner);
    await page.getByRole("link", { name: "Nova auditoria" }).click();
    await page.getByLabel("URL do site").fill("http://127.0.0.1/");
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page.getByText("Informe o endereço de um site público.")).toBeVisible();
    await page.getByLabel("URL do site").fill("https://example.org/");
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page.getByText("Informe uma das URLs de teste autorizadas.")).toBeVisible();

    await page.getByRole("link", { name: "Página com problemas conhecidos" }).click();
    await expect(page.getByLabel("URL do site")).toHaveValue(/eiaudit-demo.*problemas/);
    await save(page, "desktop-nova-auditoria");
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page).toHaveURL(/\/audits\/[\da-f-]+$/);
    await expect(page.getByText(/Na fila|Em andamento/)).toBeVisible();
    await save(page, "desktop-processamento");
    await expect(page.getByRole("heading", { name: "Resumo técnico" })).toBeVisible({ timeout: 95_000 });
    await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Achados prioritários" })).toBeVisible();
    const seo = page.locator("summary").filter({ hasText: "SEO técnico" });
    await seo.click();
    await expect(page.getByRole("heading", { name: "Título ausente" })).toBeVisible();
    await seo.click();
    await expect(page.getByRole("heading", { name: "Capturas da página" })).toBeVisible();
    const reportUrl = page.url();
    const image = page.getByRole("img", { name: "Captura da página auditada em desktop" });
    const imageUrl = (await image.getAttribute("src"))!;
    const response = await page.request.get(imageUrl);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1440);
    const mobileImage = page.getByRole("img", { name: "Captura da página auditada em mobile emulado" });
    await mobileImage.scrollIntoViewIfNeeded();
    await expect.poll(() => mobileImage.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(390);
    await save(page, "desktop-resultado");

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await save(page, "mobile-resultado");
    await page.getByRole("link", { name: "Histórico", exact: true }).click();
    await expect(page.getByRole("link", { name: /eiaudit-demo.*problemas/ })).toBeVisible();
    await save(page, "mobile-historico");

    expect((await outsider.request.get(imageUrl)).status()).toBe(404);
    const otherPage = await outsider.newPage();
    await register(otherPage, other);
    await otherPage.goto(reportUrl);
    await expect(otherPage.getByRole("heading", { name: "Auditoria indisponível" })).toBeVisible();
    expect((await outsider.request.get(imageUrl)).status()).toBe(404);
  } finally {
    await outsider.close();
    await db.delete(user).where(inArray(user.email, [owner, other]));
    await client.end();
  }
});

test("renders a dynamic job through the private gateway and persists Lighthouse and screenshots", async ({ page }) => {
  const email = `${randomUUID()}@example.test`;
  const { db, client } = connectTestDatabase();
  try {
    await register(page, email);
    await page.getByRole("link", { name: "Nova auditoria" }).click();
    await page.getByLabel("URL do site").fill(controlledFixtures.dynamic);
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page).toHaveURL(/\/audits\/[\da-f-]+$/);
    const id = new URL(page.url()).pathname.split("/").at(-1)!;
    await expect(page.getByText("Concluída", { exact: true })).toBeVisible({ timeout: 95_000 });
    const [audit] = await db.select().from(audits).where(eq(audits.id, id));
    expect(audit).toMatchObject({
      fixture: "dynamic", requestedUrl: controlledFixtures.dynamic, finalUrl: dynamicFinalUrl,
    });
    expect(audit.result?.execution?.pageSignals?.headings).toContain("Renderização dinâmica confirmada");
    expect(audit.result?.categories.some((category) =>
      category.category === "performance" && category.status === "evaluated" &&
      category.score?.methodology.includes("Lighthouse") &&
      category.metrics.some((metric) => metric.name === "LCP" && metric.status === "measured"),
    )).toBe(true);
    expect(audit.result?.categories.some((category) =>
      category.category === "accessibility" && category.status === "evaluated" &&
      category.findings.some((finding) => finding.id.includes("button-name")),
    )).toBe(true);
    for (const viewport of ["desktop", "mobile"]) {
      const png = await page.request.get(`/api/audits/${id}/screenshots/${viewport}`);
      expect(png.ok()).toBe(true);
      expect((await png.body()).readUInt32BE(16)).toBe(viewport === "desktop" ? 1440 : 390);
    }
    await save(page, "dynamic-result");
  } finally {
    await db.delete(user).where(eq(user.email, email));
    await client.end();
  }
});

const docker = promisify(execFile);
const dynamicFilter = ["--filter", "label=eiaudit.dynamic=true"];
async function dynamicObjects(job: string) {
  const flags = { timeout: 4000, maxBuffer: 16384 };
  const [containers, volumes] = await Promise.all([
    docker("docker", ["ps", "-a", "--format", "{{.Names}}", ...dynamicFilter], flags),
    docker("docker", ["volume", "ls", "-q", ...dynamicFilter], flags),
  ]);
  const names = containers.stdout.trim().split("\n");
  const mounted = volumes.stdout.trim().split("\n");
  return [names.includes(job), names.includes(`${job}-gateway`), mounted.includes(`${job}-ipc`)];
}

test("cancels during dynamic navigation and removes both containers and the socket volume", async ({ page }) => {
  test.setTimeout((auditTimeoutSeconds + 40) * 1_000);
  let job: string | undefined;
  const email = `${randomUUID()}@example.test`;
  const { db, client } = connectTestDatabase();
  try {
    await register(page, email);
    await page.getByRole("link", { name: "Nova auditoria" }).click();
    await page.getByLabel("URL do site").fill(controlledFixtures.dynamic);
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page).toHaveURL(/\/audits\/[\da-f-]+$/);
    await expect.poll(async () => {
      const flags = { timeout: 4000, maxBuffer: 16384 };
      const { stdout } = await docker("docker", ["ps", "--format", "{{.Names}}", ...dynamicFilter], flags);
      const gateway = stdout.trim().split("\n").find((name) => name.endsWith("-gateway"));
      if (!gateway) return false;
      const logs = await docker("docker", ["logs", gateway], flags).catch(() => undefined);
      if (!logs?.stdout.includes("DYNAMIC_DOCUMENT_SERVED")) return false;
      job = gateway.replace(/-gateway$/, "");
      return true;
    }, { timeout: auditTimeoutSeconds * 1_000, intervals: [350, 500] }).toBe(true);
    const started = job;
    if (!started) throw new Error("Expected an active fixture job");
    await page.getByRole("button", { name: "Cancelar auditoria" }).click();
    await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
    await expect.poll(() => dynamicObjects(started), { timeout: 18_000 }).toEqual([false, false, false]);
  } finally {
    await db.delete(user).where(eq(user.email, email));
    await client.end();
  }
});
