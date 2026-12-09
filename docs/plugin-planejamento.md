# Plugin de planejamento do Meu Ritmo

O plugin publicado no ChatGPT Sites valida a identidade da proprietária antes de chamar o Worker `meu-ritmo-agent`. O segredo `AGENT_BRIDGE_TOKEN` é compartilhado somente entre o Site e esse Worker. Nunca deve aparecer no código, no GitHub ou em um link de compartilhamento.

O gateway usa uma service binding `APP` para o entrypoint `TrainingAgent` do Worker principal. As operações usam `OWNER_USER_ID`, os padrões de planejamento compilados e o banco `DB` da aplicação atual. A autenticação Cloudflare Access e os links de consulta permanecem no fetch handler original.

As ferramentas permitem consultar, cadastrar, editar, substituir uma semana e conferir os registros. Tempo e pace usam segundos e segundos/km. Corridas e musculação podem conter etapas e exercícios. As ferramentas não enviam prescrições ao Garmin/Intervals; o envio continua pela integração existente.

Antes de uma alteração, consulte a revisão atual. A substituição semanal usa segunda a domingo e começa com `dryRun: true`. Treinos realizados, importados, com resultados, cargas, repetições realizadas ou anotações são preservados. A edição de prescrição não aceita campos de resultados. Cargas omitidas são mantidas por nome do exercício; exercícios com cargas não podem ser removidos pela ferramenta.

As gravações compartilham o bloqueio Garmin, fazem checagens de concorrência dentro de um batch atômico do D1 e confirmam os dados com uma leitura no primário. `training_plan_operations` registra o conteúdo anterior e o resultado para recuperação e idempotência. A migração `drizzle/0004_training_plan_operations.sql` precisa ser aplicada antes da publicação. IDs retirados na substituição são mantidos com uma marca de exclusão, sem exclusão física.

Publique primeiro o Worker principal, depois o gateway autenticado, e por último o plugin no Sites. Configure `TRAINING_AGENT_URL` no Site com a URL HTTPS do gateway terminada em `/tools`, e `AGENT_BRIDGE_TOKEN` como segredo em ambos. Republicar o Site atualiza o catálogo de ferramentas do plugin. Uma conversa já aberta pode precisar ser reaberta para carregar o catálogo novo.
