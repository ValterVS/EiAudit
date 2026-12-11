# Arquitetura

## Processos e dados

Next.js renderiza interfaces e autentica com Better Auth. O servidor obtém a sessão e consulta auditorias por proprietário. A mesma resposta de item indisponível atende IDs inexistentes e auditorias de outras contas. O PostgreSQL mantém sessões, credenciais protegidas pela biblioteca, limites de autenticação e auditorias. Datas usam `timestamptz`. Migrações Drizzle ficam em `packages/database/migrations` e são geradas por `pnpm db:generate`.

O worker Node tem entrada e encerramento por SIGINT/SIGTERM. A integração pg-boss fica reservada para a Etapa 02, assim como os módulos do motor e de IA. O trabalho v1 carrega só versão e ID de auditoria. A futura aplicação deve persistir a solicitação com o proprietário da sessão e garantir entrega idempotente à fila. O worker carrega os dados do trabalho no PostgreSQL e delega a coleta a um executor isolado. O executor devolve evidências ao worker, que grava estado e resultados. Planeje concorrência limitada por capacidade e conta, retries com backoff apenas para falhas transitórias, timeout por fase e limite total. Ao encerrar, pare de aceitar trabalhos e drene ou libere os trabalhos em curso com prazo definido.

## Contratos

`packages/shared` define solicitação, trabalho e resultado v1. Estados previstos:

- `QUEUED` → `RUNNING`, `FAILED` ou `CANCELLED`.
- `RUNNING` → `COMPLETED`, `PARTIAL`, `FAILED` ou `CANCELLED`.
- Estados terminais permanecem estáveis. Retry de transporte acontece dentro da mesma execução lógica e requer idempotência.

Achados objetivos exigem evidência. Recomendações subjetivas têm classificação explícita. Verificações indisponíveis ou não executadas têm motivos e não integram pontuação. Métricas medidas declaram contexto de laboratório ou campo. Pontuações por categoria exigem metodologia versionada e nenhuma pontuação geral foi estabelecida.

## Fronteiras

A validação com WHATWG URL e ipaddr.js limita entrada e URL normalizada a 2.048 caracteres, aceita HTTP(S) na porta padrão de cada esquema e rejeita credenciais, hosts locais e IPs fora das faixas permitidas. É validação sintática. A ação do formulário informa indisponibilidade no servidor e não acessa a URL, resolve DNS ou grava trabalhos.

Antes de ativar o motor na Etapa 02:

- Resolva DNS e valide todos os endereços, a conexão efetiva e os redirecionamentos. Proteja contra DNS rebinding. Bloqueie redes privadas, serviços internos e outros destinos vedados.
- Aplique a política também a todas as requisições secundárias do navegador. Isole processos e rede, restrinja saída e impeça acesso a segredos, PostgreSQL e APIs administrativas. Um contêiner comum sozinho não oferece a separação exigida.
- Use sandbox do Chromium e limites de CPU, RAM, tempo, tráfego e concorrência. Aplique controles de abuso por conta e origem. Nenhum endpoint administrativo de fila deve ficar público.

A autenticação usa cookies HttpOnly, SameSite e Secure em HTTPS, verificação de origem/CSRF da biblioteca e buckets de limite no PostgreSQL. Em implantação, restrinja a origem ao proxy confiável e sobrescreva `X-Forwarded-For` com um IP de cliente verificado. Use TLS, usuário de banco com privilégio mínimo, segredo aleatório e política de logs sem credenciais nem corpos de requisição. A CSP inicial limita enquadramento, URLs base, objetos e destino de formulários. Homologue CSP completa, e-mail, recuperação e política de abuso antes de disponibilizar a aplicação publicamente.
