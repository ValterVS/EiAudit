import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { audits, user } from "../../packages/database/schema";
import { connectTestDatabase } from "../database";

const password = "e2e-fixture-only-password";

async function checkLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

async function capture(page: Page, info: TestInfo, name: string) {
  const folder = process.env.EIAUDIT_SCREENSHOTS_DIR;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${info.project.name}-${name}.png`), fullPage: true });
}

async function register(page: Page, email: string, name: string) {
  await page.getByLabel("Nome", { exact: true }).fill(name);
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await page.waitForURL("**/dashboard");
}

test("landing, keyboard navigation and disabled audit submission", async ({ page }, info) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== "127.0.0.1") {
      externalRequests.push(request.url());
    }
  });

  const response = await page.goto("/");
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading", { name: "Seu site pode ser melhor." })).toBeVisible();
  await checkLayout(page);
  await capture(page, info, "landing");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Ir para o conteúdo" })).toBeFocused();
  await page.getByRole("link", { name: "O que analisamos" }).click();
  await expect(page).toHaveURL(/#escopo$/);
  await expect(page.getByRole("heading", { name: "Acessibilidade" })).toBeVisible();

  const input = page.getByLabel("URL do site");
  await input.fill("endereço inválido");
  await input.press("Enter");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Informe uma URL completa", { exact: false })).toBeVisible();
  await capture(page, info, "url-invalida");
  await input.fill("https://example.org/");
  await page.getByRole("button", { name: "Analisar site" }).click();
  await expect(page.getByText("O motor de auditoria está temporariamente indisponível.", { exact: false })).toBeVisible();
  await expect(input).toHaveValue("https://example.org/");
  expect(externalRequests).toEqual([]);

  await page.getByRole("link", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await capture(page, info, "login");
  await page.getByRole("link", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/register$/);
  await checkLayout(page);
  await capture(page, info, "cadastro");
});

test("account lifecycle, empty history and isolation of an audit by owner", async ({ page, browser }, info) => {
  const owner = `${randomUUID()}@example.test`;
  const other = `${randomUUID()}@example.test`;
  const { db, client } = connectTestDatabase();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    baseURL: info.project.use.baseURL,
  });

  try {
    for (const route of ["/dashboard", "/audits", "/audits/new", "/audits/" + randomUUID()]) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login$/);
    }
    await page.getByRole("link", { name: "Criar conta" }).click();
    await register(page, owner, "Pessoa responsável");
    await expect(page.getByRole("heading", { name: "Painel" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Nenhuma auditoria ainda" })).toBeVisible();
    await checkLayout(page);
    await capture(page, info, "painel");

    await page.getByRole("link", { name: "Histórico" }).click();
    await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
    await capture(page, info, "historico");
    await page.getByRole("link", { name: "Nova auditoria" }).click();
    await page.getByLabel("URL do site").fill("https://example.org/");
    await page.getByRole("button", { name: "Analisar site" }).click();
    await expect(page.getByText("Nenhuma auditoria foi iniciada.", { exact: false })).toBeVisible();
    await checkLayout(page);
    await capture(page, info, "nova-auditoria");

    const [accountOwner] = await db.select({ id: user.id }).from(user).where(eq(user.email, owner));
    expect(await db.select({ id: audits.id }).from(audits).where(eq(audits.ownerId, accountOwner.id))).toHaveLength(0);
    const [audit] = await db.insert(audits).values({
      ownerId: accountOwner.id,
      requestedUrl: "https://example.org/private-test",
    }).returning({ id: audits.id });
    await page.goto(`/audits/${audit.id}`);
    await expect(page.getByRole("heading", { name: "Detalhes da auditoria" })).toBeVisible();
    await expect(page.getByText("https://example.org/private-test")).toBeVisible();

    const outsider = await context.newPage();
    await outsider.goto("/register");
    await register(outsider, other, "Pessoa visitante");
    await outsider.goto(`/audits/${audit.id}`);
    await expect(outsider.getByRole("heading", { name: "Auditoria indisponível" })).toBeVisible();
    await expect(outsider.getByText("https://example.org/private-test")).toHaveCount(0);
    await outsider.goto("/audits");
    await expect(outsider.getByRole("heading", { name: "Nenhuma auditoria ainda" })).toBeVisible();

    await page.getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel("E-mail").fill(owner);
    await page.getByLabel("Senha", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText("https://example.org/private-test")).toBeVisible();
  } finally {
    await context.close();
    try {
      await db.delete(user).where(inArray(user.email, [owner, other]));
    } finally {
      await client.end();
    }
  }
});
