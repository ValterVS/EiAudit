# Homologação da navegação externa

Use Linux com Docker local, cgroups v2 delegados com limites efetivos de CPU, memória e processos, sandbox de namespaces e seccomp do Chromium, Node.js 24 LTS, pnpm e OpenSSL. Docker Desktop com WSL2 é uma alternativa a testar pelos mesmos comandos na distribuição Linux. A compatibilidade ainda não foi comprovada.

- `disabled` é o padrão. `off` continua aceito como configuração desativada.
- `controlled` aceita as fixtures conhecidas. O executor padrão verifica limites e sandbox.
- `public` recusa inicialização e a aplicação continua sem admitir solicitações externas.

## Verificações e execução controlada

```sh
pnpm install --frozen-lockfile
pnpm test:egress
docker pull node:24-bookworm-slim
pnpm test:egress:namespace
pnpm executor:build
pnpm test:engine -t 'isolated nonroot Chromium sandbox'
pnpm audit:diagnose-public
```

O teste de namespace usa uma conexão direta para um endereço TEST-NET, em um contêiner sem rota. O teste do executor verifica cgroups reais e sandbox. `audit:diagnose-public` segue com saída 1 ao constatar a ausência de condições de ativação.

Com o PostgreSQL local configurado conforme o README:

```sh
docker compose up -d --wait postgres
pnpm db:migrate
EIAUDIT_AUDIT_MODE=controlled pnpm worker
```

Em outro terminal, rode `EIAUDIT_AUDIT_MODE=controlled pnpm dev`, entre na conta e digite `http://eiaudit-demo.example.org/dinamica` em **Nova auditoria**. O gateway usa uma fixture empacotada e o Chromium navega exclusivamente pelo proxy. O relatório registra a URL inicial e a final, DOM renderizado, Lighthouse, axe-core, SEO, cabeçalhos e capturas. O processamento e a apresentação usam a fila, o banco e os contratos existentes.

Para testar com banco dedicado:

```sh
# Crie uma vez, se ainda não existir.
docker compose exec -T postgres createdb -U eiaudit eiaudit_test
export TEST_DATABASE_URL=postgresql://eiaudit:eiaudit_local_only@127.0.0.1:5432/eiaudit_test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e:controlled --grep 'dynamic'
```

No Cloud sem cgroups delegados, use a imagem fixture-lab e o comando documentado no README, com `EIAUDIT_FIXTURE_LAB=1 pnpm test:e2e:controlled --grep 'dynamic'`. Esse teste confirma JavaScript, recursos entre origens, Lighthouse pelo proxy, persistência, cancelamento e remoção dos contêineres e do volume do socket. A rede continua fechada e a sandbox ativa. O laboratório não valida os limites de cgroups nem autoriza saída externa.

## Política de kernel e bloqueios públicos

Com um namespace dedicado `eiaudit-gateway` já configurado no host de homologação, revise [as regras nftables](../infra/gateway.nft). Defina os resolvedores literais e preencha os conjuntos de redes internas que usam endereçamento público. O comando protege contra aplicação no namespace do host ou do operador.

```sh
sudo sh infra/gateway-namespace.sh --check infra/gateway.nft
sudo sh infra/gateway-namespace.sh --apply infra/gateway.nft
```

As regras devem ser comprovadas por tráfego de teste na topologia definitiva, com IPv4/IPv6 e sem acesso a serviços internos, PostgreSQL ou Docker. Esses comandos não criam o namespace, não configuram as rotas e não atestam o filtro. A rede pública do gateway ainda não foi ligada ao worker.

O transporte nativo recusa HTTPS/CONNECT. Um túnel opaco impediria o gateway de aplicar a política de métodos a cada pedido. A validação TLS via cliente HTTP controlado permanece disponível e testada separadamente. Navegação HTTPS nativa, fiscalização de submissões GET e integração da admissão pública continuam pendentes. Nesta revisão, `EIAUDIT_AUDIT_MODE=public pnpm worker` é um teste de recusa, e ainda não existe comando funcional para auditar um website autorizado.
