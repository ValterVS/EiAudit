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

A regra de loopback permite somente o parser TLS local no namespace dedicado. Não compartilhe esse namespace com serviços administrativos. A leitura da tabela pelo diagnóstico indica apenas que ela está declarada. As regras devem ser comprovadas por tráfego de teste na topologia definitiva, com IPv4/IPv6 e sem acesso a serviços internos, PostgreSQL ou Docker. Esses comandos não criam o namespace, não configuram as rotas e não atestam o filtro. A rede pública do gateway ainda não foi ligada ao worker.

## HTTPS em laboratório

A fixture `https://eiaudit-demo.example.org/dinamica-segura` usa um gateway HTTPS com terminação TLS. Cada CONNECT corresponde a um host da fixture e termina em um servidor TLS dedicado no loopback do gateway. O gateway valida a autoridade HTTP e o SNI, analisa as requisições decifradas e abre uma segunda conexão com certificado upstream validado e endereço fixado. Chromium usa a autoridade local apenas na base NSS temporária do seu contêiner. Nenhuma chave da autoridade chega ao executor. O upstream do laboratório usa outra autoridade. O volume compartilhado é somente leitura para o executor.

Somente URLs exatas da fixture podem ser solicitadas. São bloqueados outros destinos, subframes, upgrades, métodos com corpo, queries de formulários GET e redirecionamentos fora do escopo. O gateway acrescenta uma política CSP que impede submissões sem substituir a política do documento. Mesmo GET em rotas permitidas pode causar efeitos em um servidor real. O ensaio não autoriza tráfego a terceiros. O transporte de inspeção usa HTTP/1.1 e não permite CONNECT genérico.

```sh
pnpm test:egress
pnpm build
EIAUDIT_TEST_HTTPS=1 pnpm test:e2e:reports
```

Em Cloud sem cgroups efetivos, prepare a imagem `fixture-lab` conforme o [README](../README.md) e execute `EIAUDIT_FIXTURE_LAB=1 EIAUDIT_TEST_HTTPS=1 pnpm test:e2e:reports`. Use o banco de testes e o Chromium do Playwright conforme as instruções acima.

### Pendências para destinos reais

O worker continua recusando `public`. A fila, os contratos persistidos e a admissão aceitam apenas fixtures. Ainda faltam autorização persistida por alvo e propósito, contratos para resultados externos, conexão do gateway HTTPS com o namespace de saída filtrado e verificação operacional de que o navegador não alcança serviços do host. Depois da integração, valide filtração efetiva IPv4 e IPv6 e os limites de cgroups em Linux compatível. O comando `EIAUDIT_AUDIT_MODE=public pnpm worker` valida a recusa. O procedimento de piloto externo depende dessas entregas e da autorização explícita do alvo.
