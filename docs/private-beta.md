# Preparação para beta privado

O beta aguarda homologação. O modo de auditoria externa segue bloqueado e o transporte de e-mail real ainda precisa ser integrado. Os procedimentos abaixo cobrem instalação e revisão isoladas.

## Instalação e operação

Use Linux com Node.js 24, pnpm, Docker local, cgroups v2 delegados, Chromium com sandbox, nftables, PostgreSQL e proxy HTTPS. Separe a aplicação web, o worker técnico, o worker de diagnóstico e o gateway. Apenas os serviços que persistem dados recebem `DATABASE_URL`. A API web escuta em loopback. O gateway externo precisará de interface roteada e namespace dedicado. O executor usa somente a ponte Unix do gateway, sem rede direta e sem Docker socket.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres
pnpm db:migrate
pnpm build
pnpm audit:diagnose-public
```

Após a instalação, inicie `pnpm start`, `pnpm worker` e, para demonstração, `pnpm worker:reports` em processos supervisionados. Mantenha `EIAUDIT_AUDIT_MODE=disabled` e `EIAUDIT_AI_MODE=disabled` em qualquer instalação sem homologação. Para revisar fixtures, utilize o perfil controlado do [procedimento do motor](public-egress.md).

## Acesso, segredos e saúde

- Configure `BETTER_AUTH_URL` com a origem HTTPS e `BETTER_AUTH_SECRET` por instalação. Mantenha segredos em arquivos ou no gerenciador do operador e aplique permissões de leitura por serviço.
- O proxy substitui `X-Real-IP` pela conexão que recebeu e `X-EiAudit-Ingress` por um segredo aleatório de pelo menos 32 caracteres, que a aplicação compara a `EIAUDIT_INGRESS_SECRET`. Substitua também os cabeçalhos de host e protocolo encaminhados pelos valores da publicação. Mantenha a porta da web privada e não ecoe esse cabeçalho em logs ou respostas. Um cliente direto sem credencial de ingress recebe 403 nas rotas de autenticação quando o segredo está configurado.
- Para lançamento restrito, configure `EIAUDIT_PRIVATE_BETA=1` e `EIAUDIT_BETA_EMAILS` com a lista de convidados. O modo exige e-mail verificado. O cadastro recusa novos usuários sem transporte configurado. A integração possui um transporte capturado pelo teste. O produto ainda precisa de um remetente e fluxo de entrega homologados.
- Valide a origem HTTPS do aplicativo, o estado dos processos e `pg_isready`. Verifique a idade das filas e rode `pnpm audit:diagnose-public` na implantação. A página inicial confirma disponibilidade da web. As filas e o PostgreSQL exigem verificação independente.

## Créditos, retenção e recuperação

Configure `EIAUDIT_CREDIT_COST` entre 1 e 100 para exigir crédito por auditoria nas fixtures. O beta exige custo positivo. O laboratório padrão custa zero e limita uma atividade concorrente e quatro pedidos por hora, inclusive após exclusão. Resultado completo ou parcial consome a reserva. Falha, cancelamento ou expiração devolve a reserva. Retentativas mantêm a reserva original.

O operador com acesso dedicado ao ambiente registra uma concessão pelo ID da conta e por uma chave UUID estável:

```sh
pnpm ops grant ID_DA_CONTA QUANTIDADE UUID_DA_CONCESSAO
```

A exclusão remove o relatório, capturas e diagnósticos. Os ledgers conservam identificadores técnicos, datas e movimentações. Configure `EIAUDIT_RETENTION_DAYS` após aprovação da política e agende `pnpm ops purge` no host. A proposta é de 90 dias. A exclusão em backups segue o ciclo de rotação do operador.

Use `pg_dump -Fc` com as credenciais de backup e teste `pg_restore` em banco separado. Proteja as cópias com acesso restrito e criptografia. Antes das migrações, registre a versão e valide um backup restaurável. Em uma regressão, desative a entrada de trabalhos, pare os workers, confirme a drenagem e restaure a última versão compatível. Se o schema precisar ser revertido, restaure primeiro em banco separado e reconcilie reservas e auditorias pendentes antes de substituir o banco ativo.

Em emergência, desative admissão e análise na web e pare os workers. Corte a saída apenas no namespace dedicado, sem aplicar regras no firewall global. Preserve os ledgers e verifique o encerramento dos contêineres de auditoria.

Consulte [homologação do motor](public-egress.md), [controle de IA](intelligent-reports.md) e [minutas legais](legal-drafts.md).
