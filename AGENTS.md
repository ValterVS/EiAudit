# EiAudit

EiAudit é um SaaS brasileiro de auditoria de páginas públicas. Evidências vêm de ferramentas técnicas. IA interpreta evidências e recomenda ações. Preserve a diferença entre medições, recomendações e dados ausentes.

## Projeto

- Use o checkout existente em cada tarefa. Crie worktree apenas quando solicitado.
- Monorepo pnpm em TypeScript estrito. Next.js em `apps/web`, worker Node separado em `apps/worker`, persistência Drizzle/PostgreSQL em `packages/database`, validação de URLs em `packages/security` e contratos Zod em `packages/shared`.
- Mantenha mudanças pequenas e adequadas à etapa. Use migrações versionadas, tipos nas fronteiras e dependências justificadas. Preserve o lockfile.
- Desenvolva em pt-BR com a identidade clara do EiAudit. Use elementos semânticos, rótulos e foco visíveis. Inspecione estados vazios e erros em desktop e mobile.

## Limites e validação

- Autentique no servidor e consulte auditorias com o ID do proprietário da sessão. Mantenha credenciais fora de arquivos versionados e logs.
- A validação de URL é sintática. Até a implementação e homologação dos controles de rede descritos na arquitetura, mantenha o acesso a destinos fornecidos pelo usuário desativado.
- Preserve a separação futura entre navegador isolado, worker, banco e credenciais. Não invente medições, relatórios ou envios de e-mail.
- Siga os comandos do README. Rode lint, tipos, build e os testes pertinentes. Mudanças em autenticação ou persistência exigem PostgreSQL real. Alterações visuais exigem revisão em navegador.
- Use Conventional Commits em inglês. Preserve alterações existentes e histórico Git. Push, PR, merge, deploy e gastos exigem autorização aplicável. Não realize chamadas pagas ou contrate serviços.
- Leia apenas as referências pertinentes e relate resultados, bloqueios e limitações com concisão.

Detalhes em [README](README.md), [produto](docs/product.md) e [arquitetura](docs/architecture.md).
