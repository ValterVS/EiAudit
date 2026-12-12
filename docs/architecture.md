# Arquitetura

## Web, fila e persistência

O Next.js autentica por Better Auth e consulta auditorias e capturas pelo proprietário extraído da sessão no servidor. PostgreSQL mantém as sessões, os limites de autenticação, as auditorias e os PNGs privados. O driver e o ORM aplicam as migrações versionadas via `pnpm db:migrate`. Os endpoints de PNG retornam 404 para contas alheias e enviam `Cache-Control: private, no-store`.

No modo controlado, a web valida a URL, resolve localmente seu identificador de fixture e cria a auditoria e o trabalho pg-boss na mesma transação Drizzle. Um bloqueio por usuário serializa o limite de quatro solicitações por hora e o índice parcial garante uma ativa por conta. A chave de idempotência permite responder novamente à mesma solicitação sem criar um segundo trabalho. O payload v1 contém só versão e ID de auditoria.

A fila é criada pelo worker após a verificação do executor. O consumidor processa um trabalho por vez, com prazo de 180 s para a execução e 195 s para o job. Falhas transitórias do executor e interrupções podem gerar uma nova tentativa, limitada a uma, com atraso de 10 s. Gravações exigem o número da tentativa atual. Cancelamento de uma auditoria ativa muda o estado e cancela o job na mesma transação. O worker observa a perda da tentativa e encerra seu executor. Uma reconciliação a cada 30 s resolve auditorias controladas abandonadas há 15 minutos. Ao receber SIGINT/SIGTERM, o worker interrompe a coleta e fecha a fila e o banco.

- `QUEUED` → `RUNNING`, `FAILED` ou `CANCELLED`.
- `RUNNING` → `COMPLETED`, `PARTIAL`, `FAILED` ou `CANCELLED`.
- Estados terminais são estáveis. A transação do resultado persiste o JSON normalizado e as capturas, ou reverte ambos.

## Executor e limites

O worker do host lança o executor Linux em um Docker por trabalho. Somente o worker acessa PostgreSQL e Docker. O executor recebe um identificador de página conhecida e escreve um resultado em stdout. Ele roda como UID 10001, sem capacidades, rede externa, montagens do projeto ou Docker, com filesystem somente leitura e diretório temporário limitado. A rede `none` deixa apenas loopback, onde o executor inicializa sua própria fixture HTTP. Playwright ainda verifica origem, método e caminhos a cada requisição, desabilita service workers e fecha WebSockets. O limite de rede protege também o Chromium usado pelo Lighthouse.

O executor verifica interfaces de rede, ausência das credenciais da aplicação e limites efetivos de 2 CPUs, 1,5 GiB de RAM e 256 processos. Chromium usa namespaces e seccomp-BPF. O perfil versionado parte do perfil [Playwright v1.65.2](https://github.com/microsoft/playwright/blob/v1.65.2/utils/docker/seccomp_profile.json) com `chroot` para a sandbox em user namespace. O contêiner mantém a remoção de capacidades e `no-new-privileges`. O processo recusa iniciar se a sandbox ou os limites não estiverem ativos.

O servidor de teste limita GET/HEAD a 120 requisições e 4 MiB de resposta. Cada captura tem a dimensão da viewport e limite de 384 KiB. O JSON da auditoria tem limite de 128 KiB. Conteúdo HTML fica no executor e não é persistido. O relatório renderiza texto escapado. Estado, tentativas, tempos por fase, requisições, bytes, CPU e pico de memória disponíveis são registrados sem URLs sensíveis ou credenciais.

## Metodologia

`controlled/1` normaliza observações do Lighthouse mobile, DOM e HTTP, axe-core e Playwright. A nota de performance preserva a pontuação do Lighthouse e identifica versão e perfil. LCP, CLS, FCP, TBT, Speed Index e tempo de resposta são métricas de laboratório. INP de campo fica indisponível. Outras categorias usam métricas e evidências sem pontuação. UI/UX e conversão registram sinais limitados e permanecem pendentes. Verificações de TLS e conteúdo misto ficam explicitamente indisponíveis nas páginas HTTP locais.

## Homologação de saída pública

A aquisição pública em preparação usa um gateway HTTP por auditoria, acessível só por um socket Unix com permissões restritas. O executor permanece em `--network=none`. A política aceita GET/HEAD nas portas padrão, resolve A e AAAA por resolvedores explícitos e recusa conjuntos mistos. O gateway conecta ao IP literal e compara endereço e porta do par antes de enviar o handshake TLS ou o pedido HTTP. Em HTTPS a validação de confiança e nome permanece ativa, com Host e SNI do destino original. O resolvedor não participa novamente da conexão.

O cliente segue até cinco redirecionamentos do documento, revalidando cada destino. A coleta candidata trabalha com HTML e recursos estáticos via socket, sem fallback para a rede. Scripts, subframes, WebSockets e redirecionamentos de recursos secundários ficam bloqueados. As consultas auxiliares HEAD para robots.txt e sitemap.xml passam pelo mesmo gateway. Limites por auditoria cobrem 120 pedidos, 6 operações concorrentes, 2 MiB por resposta, 16 MiB acumulados e 8 s por operação dentro de uma sessão de 120 s. A contagem mede cabeçalhos e dados HTTP recebidos, com encerramento em excesso. TLS é encerrado no gateway para aplicar a política HTTP sem túneis CONNECT.

O worker e a fila continuam exclusivos ao laboratório controlado. O modo público recusa iniciar. Ainda faltam o isolamento de saída do próprio gateway por política de kernel independente, a integração do candidato com o executor/worker, a validação de toda a topologia e a adaptação do Lighthouse para a aquisição pública. O diagnóstico do host é uma triagem, sem emissão de autorização de execução. Veja [homologação do gateway](public-egress.md).

Autenticação usa cookies HttpOnly, SameSite e Secure em HTTPS, validação de origem/CSRF e limite de tentativas no PostgreSQL. Em implantação, mantenha a origem atrás de proxy confiável que reescreva X-Forwarded-For e use TLS, privilégio mínimo e logs sem credenciais. A homologação de e-mail, recuperação e demais controles de lançamento segue pendente.

O laboratório separado da suíte permite testar as duas fixtures em hosts sem cgroups delegados. Em vez de atribuir medições do cgroup compartilhado ao trabalho, omite CPU e RAM por auditoria. O resultado carrega identificação de laboratório. O worker normal recusa resultados desse tipo e exige limites verificados antes de consumir a fila.
