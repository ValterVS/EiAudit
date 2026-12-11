# EiAudit

Fundação de uma plataforma de auditoria de websites em português brasileiro. A aplicação permite validar a URL de uma página pública, criar conta, entrar e consultar um histórico privado. O motor de auditoria permanece desativado nesta versão.

## Desenvolvimento local

Requisitos: Node.js 24 LTS, pnpm 11.25.0 e Docker Compose v2. O PostgreSQL de desenvolvimento escuta somente no loopback.

```sh
pnpm install --frozen-lockfile
cp -n .env.example .env
node -e 'console.log(require("node:crypto").randomBytes(48).toString("base64url"))'
docker compose up -d --wait postgres
```

Preencha `BETTER_AUTH_SECRET` no arquivo `.env` com a saída do gerador. Depois execute:

```sh
pnpm db:migrate
pnpm dev
```

Abra `http://localhost:3000`. Para outro porto, ajuste `BETTER_AUTH_URL` e execute `pnpm dev --port 3001`. Para executar o build de produção localmente, use `pnpm build` e `pnpm start`. O processo independente do worker pode ser iniciado com `pnpm worker`. Ele fica em espera nesta etapa.

| Variável privada | Uso |
| --- | --- |
| `DATABASE_URL` | Conexão PostgreSQL da aplicação, worker e migrações. |
| `BETTER_AUTH_URL` | Origem exata da aplicação. HTTP é aceito no loopback local. Use HTTPS fora dele. |
| `BETTER_AUTH_SECRET` | Segredo de sessão gerado aleatoriamente e mantido fora do Git. |
| `TEST_DATABASE_URL` | Banco dedicado à integração e ao E2E, com nome terminado em `_test`. |

A aplicação não exige variáveis públicas. As credenciais do Compose são exclusivas para desenvolvimento. Se a porta 5432 estiver ocupada, inicie o Compose com `POSTGRES_PORT=5433` e ajuste as URLs do PostgreSQL.

## Verificações

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build

# Crie o banco de testes uma vez no PostgreSQL local.
docker compose exec -T postgres createdb -U eiaudit eiaudit_test
export TEST_DATABASE_URL=postgresql://eiaudit:eiaudit_local_only@127.0.0.1:5432/eiaudit_test
pnpm test:integration
pnpm exec playwright install chromium
pnpm test:e2e
```

O Playwright usa o build local, a porta 3100 e o banco de testes. Para usar Chromium já instalado, defina `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Para guardar capturas, defina `EIAUDIT_SCREENSHOTS_DIR`. A CI executa essas verificações sem deploy.

Examine [o escopo do produto](docs/product.md) e [as decisões de arquitetura e segurança](docs/architecture.md) antes de ampliar a fundação.
