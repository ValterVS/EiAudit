import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { audits, creditMovements, reportDiagnoses, user } from "../../packages/database/schema";
import { controlledFixtures, httpsFinalUrl } from "../../packages/shared/controlled";
import { grantCredits } from "../../packages/database/credits";
import { connectTestDatabase } from "../database";

async function register(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel("Nome", { exact: true }).fill("Equipe de revisão");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill("e2e-report-fixture-only-password");
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("publishes a real technical report, labeled simulated advice and private A4 PDF", async ({ page, browser, baseURL }) => {
  const secure = process.env.EIAUDIT_TEST_HTTPS === "1";
  if (secure) test.setTimeout(210_000);
  const commercial = process.env.EIAUDIT_TEST_COMMERCIAL === "1";
  const owner = `${randomUUID()}@example.test`;
  const other = `${randomUUID()}@example.test`;
  const outsider = await browser.newContext({ baseURL });
  const { db, client } = connectTestDatabase();
  let accountId: string | undefined;
  const folder = process.env.EIAUDIT_SCREENSHOTS_DIR;
  try {
    await register(page, owner);
    if (commercial) {
      const [account] = await db.select({ id: user.id }).from(user).where(eq(user.email, owner));
      accountId = account.id;
      expect(await grantCredits(accountId, 2, randomUUID(), db)).toBe(true);
      await page.getByRole("link", { name: "Conta", exact: true }).click();
      await expect(page.getByText("créditos disponíveis")).toBeVisible();
      await expect(page.getByText("Concessão do operador", { exact: false })).toBeVisible();
      if (folder) {
        await mkdir(folder, { recursive: true });
        await page.screenshot({ path: join(folder, "conta-creditos-desktop.png"), fullPage: true });
      }
      await page.getByRole("link", { name: "Painel", exact: true }).click();
    }
    await page.getByRole("link", { name: "Nova auditoria" }).click();
    await page.getByLabel("URL do site").fill(secure ? controlledFixtures.https_dynamic : controlledFixtures.dynamic);
    if (commercial && folder) await page.screenshot({ path: join(folder, "nova-auditoria.png"), fullPage: true });
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page).toHaveURL(/\/audits\/[\da-f-]+$/);
    const url = page.url();
    const id = new URL(url).pathname.split("/").at(-1)!;
    await expect(page.getByText("Concluída", { exact: true })).toBeVisible({ timeout: secure ? 130_000 : 95_000 });
    const [technical] = await db.select().from(audits).where(eq(audits.id, id));
    expect(technical.result?.execution?.pageSignals?.headings).toContain("Renderização dinâmica confirmada");
    expect(technical.result?.categories.find((item) => item.category === "performance"))
      .toMatchObject({ status: "evaluated", score: { methodology: expect.stringContaining("Lighthouse") } });
    if (secure) {
      expect(technical.finalUrl).toBe(httpsFinalUrl);
      const security = technical.result?.categories.find((item) => item.category === "passive_security");
      expect(security).toMatchObject({ status: "evaluated", metrics: expect.arrayContaining([
        expect.objectContaining({ name: "Certificado TLS upstream da fixture", status: "measured", value: 1 }),
      ]) });
    }
    await expect(page.getByText("Diagnóstico ainda não solicitado.")).toBeVisible();
    const pdf = `/api/audits/${id}/pdf`;
    expect((await outsider.request.get(pdf)).status()).toBe(404);
    const original = await page.request.get(pdf);
    expect(original.status()).toBe(200);

    await page.getByRole("button", { name: "Solicitar análise simulada" }).click();
    await expect(page.getByText(/aguardando processamento|em andamento|recusou a análise/)).toBeVisible();
    await expect(page.getByText("O provedor recusou a análise.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Resumo técnico" })).toBeVisible();
    expect((await page.request.get(pdf)).status()).toBe(200);

    await page.getByRole("button", { name: "Solicitar análise simulada" }).click();
    await expect(page.getByRole("heading", { name: "Plano de ação" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Análise simulada", { exact: true }).first()).toBeVisible();
    const plan = page.locator("#plano-de-acao");
    const detail = plan.getByText("Como implementar e ver evidências").first();
    await detail.click();
    await expect(plan.locator("small").first()).toBeVisible();
    for (const kind of ["desktop", "mobile"]) {
      const image = await page.request.get(`/api/audits/${id}/screenshots/${kind}`);
      expect(image.ok()).toBe(true);
      expect((await image.body()).readUInt32BE(16)).toBe(kind === "desktop" ? 1440 : 390);
    }
    const completed = await page.request.get(pdf);
    expect(completed.status()).toBe(200);
    expect(completed.headers()).toMatchObject({
      "content-type": "application/pdf", "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="eiaudit-${id}.pdf"`,
    });
    const bytes = await completed.body();
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.toString("latin1")).not.toMatch(/\/URI\b|\/OpenAction\b|\/JavaScript\b|\/Launch\b/);
    expect(bytes.length).toBeGreaterThan((await original.body()).length);

    const mobile = await browser.newContext({ ...devices["Pixel 7"], storageState: await page.context().storageState() });
    try {
      const small = await mobile.newPage();
      await small.goto(url);
      await expect(small.getByRole("heading", { name: "Plano de ação" })).toBeVisible();
      expect(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      for (const viewport of [page, small]) {
        await viewport.addScriptTag({ path: "packages/audit-engine/node_modules/axe-core/axe.min.js" });
        const axe = await viewport.evaluate(async () => {
          const engine = Reflect.get(window, "axe");
          const result = await engine.run();
          return result.violations.map((item: { id: string }) => item.id);
        });
        expect(axe).toEqual([]);
      }

      if (folder) {
        await mkdir(folder, { recursive: true });
        await page.screenshot({ path: join(folder, "relatorio-desktop.png"), fullPage: true });
        await small.screenshot({ path: join(folder, "relatorio-mobile.png"), fullPage: true, scale: "css" });
        await plan.screenshot({ path: join(folder, "plano-de-acao.png") });
        await writeFile(join(folder, "exemplo-relatorio.pdf"), bytes);
      }
    } finally {
      await mobile.close();
    }
    await page.reload();
    await expect(page.getByRole("heading", { name: "Plano de ação" })).toBeVisible();
    expect(await db.select().from(reportDiagnoses).where(eq(reportDiagnoses.auditId, id)))
      .toEqual(expect.arrayContaining([expect.objectContaining({ status: "FAILED", error: "REFUSED" }),
        expect.objectContaining({ status: "COMPLETED", mode: "simulated" })]));
    expect(await db.select().from(reportDiagnoses).where(eq(reportDiagnoses.auditId, id))).toHaveLength(2);
    const otherPage = await outsider.newPage();
    await register(otherPage, other);
    await otherPage.goto(url);
    await expect(otherPage.getByRole("heading", { name: "Auditoria indisponível" })).toBeVisible();
    expect((await outsider.request.get(pdf)).status()).toBe(404);
    if (commercial) {
      await page.getByText("Excluir auditoria", { exact: true }).click();
      if (folder) await page.screenshot({ path: join(folder, "exclusao-relatorio.png"), fullPage: true });
      await page.getByRole("button", { name: "Confirmar exclusão" }).click();
      await expect(page).toHaveURL(/\/audits$/);
      expect((await page.request.get(pdf)).status()).toBe(404);
      await page.getByRole("link", { name: "Conta", exact: true }).click();
      await expect(page.getByText("Consumo confirmado", { exact: false })).toBeVisible();
    }
  } finally {
    await outsider.close();
    if (accountId) await db.delete(creditMovements).where(eq(creditMovements.ownerId, accountId));
    await db.delete(user).where(inArray(user.email, [owner, other]));
    await client.end();
  }
});
