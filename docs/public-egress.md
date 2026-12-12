# Homologação da navegação externa

## Host e modos

Use Linux com Docker local, cgroups v2 delegados com limites efetivos de CPU, memória e processos, e suporte à sandbox de namespaces e seccomp do Chromium. Instale Node.js 24 LTS, pnpm conforme o projeto e OpenSSL para o teste TLS. No Windows, Docker Desktop com WSL2 é uma possibilidade que exige as mesmas verificações dentro da distribuição Linux. Essa configuração ainda não foi testada.

- `disabled` é o padrão. O worker não inicia auditorias. Configurações anteriores com `off` continuam desativadas.
- `controlled` mantém as fixtures existentes e exige a verificação do executor padrão. O laboratório de testes continua separado.
- `public` recusa inicialização. A variável só seleciona o caminho de verificação.

## Comandos

```sh
pnpm install --frozen-lockfile
pnpm test:egress
docker pull node:24-bookworm-slim
pnpm test:egress:namespace
pnpm executor:build
pnpm audit:diagnose-public
```

`test:egress` executa política com DNS e conexões simulados, integração real por socket Unix, TCP loopback e TLS com certificado local. `test:egress:namespace` comprova que o contêiner de teste com rede `none` só tem loopback e que uma conexão direta para um endereço TEST-NET não tem rota. A verificação não inclui a rede do gateway futuro.

O diagnóstico tem código de saída 1 nesta revisão. `dockerControllers: true` confirma apenas o anúncio dos controladores e dispara a sondagem real do executor. Para verificar limites reais e sandbox num host compatível, execute `pnpm test:engine -t 'isolated nonroot Chromium sandbox'`. Para iniciar as fixtures, aplique as migrações conforme o README e execute `EIAUDIT_AUDIT_MODE=controlled pnpm worker`.

```sh
# Teste de recusa na revisão atual
EIAUDIT_AUDIT_MODE=public pnpm worker
```

## Pré-condições pendentes

1. Provisionar um namespace dedicado para o gateway com filtragem de saída no kernel. Permitir DNS apenas para resolvedores definidos e TCP 80/443 apenas para destinos públicos. A filtragem deve negar redes locais, reservadas, metadados, rotas internas que usam IPs públicos, o plano de controle e quaisquer interfaces ou rotas comuns ao PostgreSQL. Validar IPv4 e IPv6 e a ausência de NAT, rotas ou proxies que mudem esse limite.
2. Montar somente o diretório privado do socket no executor sem rede, em modo de leitura, e testar que nenhum destino interno, credencial, Docker socket ou PostgreSQL está acessível pelas duas fronteiras. Garantir Gateway sem listener TCP, sem credenciais da aplicação e com limites próprios.
3. Integrar o candidato ao executor e ao worker mantendo a recusa quando a topologia e os limites reais não forem comprovados. Validar navegador e clientes no host definitivo, incluindo sub-recursos, políticas de origem e redirecionamentos. O candidato atual cobre HTML estático, não executa scripts e bloqueia redirecionamentos de recursos secundários. A execução pública de Lighthouse continua pendente.
4. Somente depois dessas condições e da autorização do alvo, validar uma URL servida por infraestrutura própria. Esta revisão ainda não disponibiliza um comando funcional para auditoria pública.

O Codex Cloud observado anuncia cgroups v2, mas o daemon não aplica os três limites exigidos. A recusa do worker é esperada ali.

[O modelo nftables](../infra/gateway.nft) delimita a política adicional do kernel. Um administrador deve preencher as redes internas com endereçamento público, revisar as rotas e alinhar os resolvedores antes de usar o modelo. Valide a sintaxe com `sudo ip netns exec eiaudit-gateway nft --check -f infra/gateway.nft` em um namespace de homologação já provisionado. A existência ou a sintaxe de uma tabela não comprova que os pacotes atravessam as regras corretas. O modelo ainda não foi aplicado nem testado neste Cloud.
