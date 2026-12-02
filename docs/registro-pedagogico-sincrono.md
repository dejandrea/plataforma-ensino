# Registro pedagógico de sessões síncronas

A agenda identificava sessões passadas pelo horário, mas não registrava presença ao expirar a janela. Havia dois atalhos para concluir sem ficha. A sala gravava `completed` diretamente e o sincronizador Google marcava eventos passados com aluno como concluídos. O lançamento manual também inseria o registro já concluído. A Central mantinha separadamente uma realização com presença, minutos, resultado e feedback, vinculada à matrícula, com cópia do roteiro e auditoria.

A ficha usa a sala, a verificação de permissões, a auditoria e a contabilização já existentes. Em **Relatórios → Presença**, use **Status da aula → Pendentes** para abrir as fichas que aguardam registro. A mesma lista respeita os filtros de aluno, professora e período. O estado pendente é calculado com base no fim do horário previsto, na existência de aluno, no status e na ausência de realização. A expiração não muda a agenda, não presume presença e não gera carga horária.

## Ficha e mentoria

- O rascunho fica separado da realização confirmada. Só uma confirmação explícita validada na RPC pode reconhecer minutos ou concluir o encontro.
- A ficha reúne diagnóstico, rota, missão e continuidade. A evidência usa as competências da versão congelada no vínculo. O código opcional `raeCode` completa o contrato de importação. Roteiros anteriores sem código continuam com a indicação de código não registrado.
- Ausências e sessões não realizadas são encerradas administrativamente com justificativa e zero minutos. Uma ficha confirmada pode recomendar consolidação sem marcar a conclusão pedagógica. A recomendação não aciona liberação de conteúdo.
- Sessões avulsas e mentorias usam a mesma ficha. Uma mentoria avulsa pode receber uma tecnologia do catálogo. O histórico guarda o identificador e o nome confirmado, e mostra a soma por tecnologia. A carga horária reconhecida inclui mentorias realizadas com ou sem tecnologia. A ficha não emite certificado.
- Correções exigem justificativa. As versões anteriores da ficha continuam consultáveis na sala enquanto a sessão agendada existir. Se uma sessão for removida externamente, o registro arquivado permanece no banco e pode integrar os totais conforme seu status. A sala antiga fica indisponível quando o agendamento foi removido.
- Registros realizados anteriores à migration permanecem no histórico e mantêm seus minutos registrados. Sessões antigas encerradas somente pela agenda não ganham minutos presumidos. A duração pedagógica fica separada do cálculo comercial já existente.

## Publicação e reversão

1. Em ambiente isolado, compare as versões disponíveis das funções reaproveitadas pela migration. Teste a agenda, a sala e os lotes de sincronização com conta e calendário de teste.
2. Antes de publicar, valide um ponto de recuperação e agende a atualização conjunta da migration `20261202000000_manual_pedagogical_completion.sql`, das funções Edge `google-calendar-sync` e `create-manual-lesson` e do frontend. Aplique a migration antes do frontend e das Edge Functions. A importação converte os estados enviados pelo sincronizador antigo durante a transição. O lançamento administrativo antigo é convertido em sessão pendente durante a atualização, sem gravar conclusão ou presença.
3. Verifique no ambiente publicado com dados isolados o formulário, a sincronização de um evento passado, a preservação de vínculos e Meet, a contagem de minutos e o filtro da agenda.
4. Em caso de falha de interface, mantenha a migration e o bloqueio de escrita fora da ficha. Restaure a versão testada da interface ou pause o acesso à ação afetada até corrigir o frontend. Mantenha ativos os ajustes do sincronizador e do lançamento manual.
5. Se houver falha de banco, revise a migration em um clone restaurado e publique uma correção que preserve fichas, auditoria e resultados. Restaurar um snapshot integral só é uma opção quando a janela de perda foi avaliada e todos os registros posteriores podem ser recuperados. A reversão que reativa conclusão automática ou descarta fichas e evidências não faz parte deste procedimento.

## Validação

O teste `tests/manual-pedagogical-completion.test.mjs` usa sessões e pessoas sintéticas. Ele cobre a migração do fluxo antigo, os efeitos sobre carga horária, a proteção da ficha e a importação simulada do Google com a RPC real. O teste `tests/pedagogical-meetings-browser.test.mjs` percorre a interface móvel e desktop com a base isolada. As imagens ficam em `test-results/encontros/`.
