# EiAudit

Fundação de uma plataforma de auditoria de websites em português brasileiro. A aplicação permite validar a URL de uma página pública, criar conta, entrar e consultar um histórico privado. O motor pode executar páginas de teste em modo controlado.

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

## Auditorias controladas

O motor fica desligado por padrão. Para executar as páginas de teste integradas, use Docker com cgroups v2 e suporte à sandbox de namespaces do Chromium. Após instalar dependências, subir o PostgreSQL e aplicar as migrações:

1. Execute `pnpm executor:build`.
2. Defina `EIAUDIT_AUDIT_MODE=controlled` no `.env`.
3. Execute `pnpm worker` e aguarde a confirmação da sandbox.
4. Em outro terminal, execute `pnpm dev`. Cadastre-se, entre e abra **Nova auditoria**. As páginas de referência e de problemas conhecidos aparecem como opções.

Os endereços de demonstração identificam páginas empacotadas no executor. A execução ocorre sem acesso à internet. Caso o worker informe `SANDBOX_UNAVAILABLE` ou `POLICY_BLOCKED`, verifique o suporte do host. A opção `controlled` aceita exclusivamente as fixtures empacotadas. Para testar a navegação dinâmica e o proxy HTTP nativo, digite `http://eiaudit-demo.example.org/dinamica` em **Nova auditoria**. Esse endereço identifica uma página do laboratório e não é resolvido na internet.

Com o executor construído, use `pnpm test:engine` para medir as fixtures de referência e de problemas conhecidos e `pnpm test:e2e:controlled` para verificar o fluxo autenticado com worker e banco de testes. O segundo comando usa o build web, `TEST_DATABASE_URL` e o Chromium do Playwright, com servidor web de teste na porta 3110. A suíte padrão valida a configuração desativada.

No Codex Cloud, quando o build via Docker precisar do proxy do ambiente, mantenha a validação TLS e passe o bundle de CAs como secret de build:

```sh
proxy_ip=$(getent ahostsv4 proxy | awk 'NR == 1 {print $1}')
docker build --add-host "proxy:$proxy_ip" \
  --build-arg HTTPS_PROXY --build-arg HTTP_PROXY --build-arg NO_PROXY \
  --secret id=proxy_ca,src=/etc/ssl/certs/ca-certificates.crt \
  -f packages/audit-engine/Dockerfile -t eiaudit-executor:local .
```

### Laboratório em host sem cgroups delegados

Quando o daemon reportar `CgroupDriver=none`, o worker padrão recusa iniciar. Para validar **apenas** as páginas empacotadas e o banco dedicado de testes, crie a imagem separada `docker build --target fixture-lab -f packages/audit-engine/Dockerfile -t eiaudit-fixture-lab:local .`. No Cloud, aplique os mesmos argumentos de proxy e CA do comando acima.

```sh
EIAUDIT_FIXTURE_LAB=1 pnpm test:engine
EIAUDIT_FIXTURE_LAB=1 pnpm test:e2e:controlled
```

O laboratório mantém a sandbox Chromium e a rede sem saída. O relatório identifica a indisponibilidade da homologação de CPU e RAM por contêiner. Esse modo é selecionado pelos testes e não pelo servidor da aplicação.

Veja o [procedimento de homologação](docs/public-egress.md) para rodar o fluxo dinâmico e verificar a recusa do modo público.

## Relatório e PDF

As auditorias com resultado incluem exportação privada em PDF. Para experimentar o diagnóstico offline, defina `EIAUDIT_AI_MODE=simulated` e `EIAUDIT_AI_SIMULATION=1` para a web e o worker independente. Execute `pnpm worker:reports` e solicite a análise em um relatório de fixture. A web funciona com o diagnóstico desativado por padrão.

Veja os [comandos de teste, controle financeiro e requisitos de piloto](docs/intelligent-reports.md).

A fixture dinâmica HTTPS está em `https://eiaudit-demo.example.org/dinamica-segura`. Consulte o [ensaio HTTPS](docs/public-egress.md) para reproduzir e a [preparação do beta privado](docs/private-beta.md) para créditos, retenção e operação.
