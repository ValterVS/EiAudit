# Relatórios inteligentes

O relatório técnico e a exportação A4 ficam disponíveis ao proprietário assim que a coleta tem resultado, inclusive quando a análise inteligente falha. PDFKit gera páginas numeradas com texto selecionável e PNGs privados. A geração usa apenas o resultado armazenado e fontes locais. Cada instância web limita a geração a dois PDFs simultâneos e responde com cache privado.

## Execução local

Prepare PostgreSQL, migrações, web e worker técnico conforme o [README](../README.md). Use apenas as fixtures. O navegador e o gateway mantêm a sandbox e não recebem credenciais do provedor.

- `disabled` é o padrão. Exibe o relatório técnico e o PDF.
- `simulated` é um modo local explícito. Defina `EIAUDIT_AI_MODE=simulated` e `EIAUDIT_AI_SIMULATION=1` no ambiente do servidor web e do worker de relatórios. Abra uma coleta concluída ou parcial e escolha **Solicitar análise simulada**. A interface e o PDF identificam a simulação.
- `live` fica condicionado à autorização explícita do operador, configuração do modelo e tarifas e orçamento disponível. O proprietário também precisa solicitar cada diagnóstico pela interface. O único processo que usa `OPENAI_API_KEY` é o worker de relatórios.

Depois de migrar o banco, inicie o worker de relatórios com `pnpm worker:reports`. A fila `report-diagnosis-v1` persiste o trabalho na transação da solicitação, separado da fila técnica. Há um diagnóstico ativo por auditoria e um processamento por worker. As versões e tentativas ficam registradas. Trabalhos interrompidos são encerrados pelo worker e podem ser solicitados novamente. Atualizar a página não inicia trabalho.

## Provedor e evidências

O adaptador usa o SDK oficial da OpenAI, Responses API e Structured Outputs. Modelo e contrato são independentes do coletor. O contexto inclui até 22 kB de texto e duas imagens JPEG de até 768 px no maior lado e 150 KiB por imagem. Resultados, capturas e rótulos são lidos pelo proprietário da coleta. Identificadores das medições e achados são estáveis. Só contagens de contatos e formulários são incluídas. A preparação filtra URLs, e-mails, telefones e marcadores comuns de segredos em trechos textuais.

As instruções confiáveis ficam separadas dos trechos e imagens do site. O provedor recebe zero ferramentas. O servidor valida schema, tamanho, origem e categoria das referências, regras de suficiência e formatos inesperados. O relatório renderiza texto escapado. Medições, notas e severidades vêm diretamente da coleta. Recomendações de UI/UX e de conversão aparecem como interpretativas. Nenhuma análise de websites arbitrários é admitida. A extensão a capturas de terceiros exigirá revisão de minimização e autorização de dados visuais.

Os endpoints oficiais de modelos e preços estiveram inacessíveis no ambiente de desenvolvimento. Nenhum modelo ou preço foi adotado. Para um piloto futuro, confira suporte a imagens e ao schema da Responses API, janelas, limites operacionais, custos de entrada e saída, contabilização de tokens de raciocínio e mecanismo de aproximação da qualidade com fixtures em português. Compare uma opção econômica com uma opção de maior capacidade usando o mesmo conjunto e orçamento. [Modelos OpenAI](https://platform.openai.com/docs/models) · [Preços oficiais](https://openai.com/api/pricing/)

## Orçamento e piloto futuro

Somente após autorização, configure ambos os processos com as opções abaixo. A chave deve ser injetada **somente no worker de relatórios**, por seu ambiente privado, fora do `.env` compartilhado.

| Configuração | Uso |
| --- | --- |
| `EIAUDIT_AI_MODE=live`, `EIAUDIT_AI_LIVE_AUTHORIZED=1` | Seleção e autorização do piloto |
| `EIAUDIT_AI_MODEL`, `EIAUDIT_AI_APPROVED_MODEL` | IDs idênticos, aprovados contra documentação oficial |
| `EIAUDIT_AI_INPUT_NANOS`, `EIAUDIT_AI_OUTPUT_NANOS` | Inteiros em bilionésimos de dólar por token. Por exemplo, 1 USD por milhão de tokens equivale a 1.000 por token nessa unidade |
| `EIAUDIT_AI_INPUT_BOUND`, `EIAUDIT_AI_OUTPUT_LIMIT` | Teto conservador de tokens de entrada do perfil, incluindo schema e imagens, e teto de saída enviado ao provedor |
| `EIAUDIT_AI_ANALYSIS_NANOS`, `EIAUDIT_AI_DAILY_NANOS`, `EIAUDIT_AI_GLOBAL_NANOS` | Tetos inteiros em bilionésimos de dólar por diagnóstico, por proprietário/dia UTC e cumulativo da instância |

O piloto precisa confirmar o teto de entrada com o modelo e o detalhe visual selecionados. Tarifas precisam corresponder ao perfil aprovado. A reserva cobre entrada e saída máximas de cada tentativa, sob uma trava transacional no PostgreSQL compartilhada por todos os workers. Há até duas tentativas para falhas transitórias, cada uma sujeita aos mesmos tetos. A reconciliação usa os tokens informados e o preço configurado, sem cobrar novamente raciocínio e imagens já incluídos. Consumo desconhecido mantém a reserva integral. Se o consumo extrapolar a reserva, o ledger registra o valor e bloqueia novas reservas. A contabilidade preserva as reservas e consumos mesmo após apagar o relatório. Os valores calculados são estimativas de uso. Antes de autorizar o piloto, limite também o projeto no provedor e defina a conciliação com o faturamento do período.

## Validação

```sh
pnpm test
pnpm test:integration
pnpm build
pnpm test:e2e:reports
```

A suíte de relatórios usa o banco dedicado `TEST_DATABASE_URL`, Chromium e o laboratório existente. Em Cloud sem cgroups efetivos, use a imagem fixture-lab e `EIAUDIT_FIXTURE_LAB=1 pnpm test:e2e:reports`. Use `EIAUDIT_SCREENSHOTS_DIR` para salvar o PDF e as capturas. A CI executa os contratos, o transporte HTTP local, o controle financeiro em PostgreSQL e as regressões web. A coleta com contêiner isolado é validada separadamente em laboratório.

O transporte usa o SDK real contra um servidor HTTP local e respostas controladas. A resistência semântica a instruções em texto e imagem, qualidade das recomendações e faturamento do provedor dependem de piloto autorizado. A Etapa 03 realiza zero chamadas pagas.

## Bloqueios obrigatórios da Etapa 04

1. Implementar transporte HTTPS nativo com fiscalização das requisições e prevenção de efeitos indesejados, incluindo submissões GET.
2. Integrar admissão pública, worker e gateway externo, e evoluir os contratos de execução pública.
3. Homologar nftables, topologia e isolamento de rede, cgroups, sandbox e limites efetivos.
4. Validar uma auditoria externa autorizada de ponta a ponta no host homologado.

O modo público do motor continua bloqueado. [Homologação do motor](public-egress.md)
