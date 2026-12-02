# Ficha pedagógica compacta

A interface existente foi reorganizada em escolhas rápidas. Na sala, a identificação continua vindo da sessão, da matrícula e da versão do RAE. Uma ficha nova começa sem avaliações, presença ou duração selecionadas. O rascunho aceita escolhas incompletas. Opções como **Não observado** e **Não verificado** são valores explícitos.

A realização oferece as durações de 30, 45, 60 e 90 minutos e uma duração inteira personalizada. Ausência e cancelamento ocultam a avaliação e registram zero minutos. O cancelamento na ficha registra a situação pedagógica. Para cancelar a reserva e tratar um evento externo, use o fluxo de agenda. Rascunhos ou confirmações não enviam eventos para o Google Calendar.

A conclusão mantém revisão explícita. Consolidação reconhece os minutos confirmados e mantém o encontro aberto pedagogicamente. Progressão e expansão pedem que a professora decida se a aprendizagem pode ser concluída. A mentoria avulsa mantém a seleção de tecnologia. O único campo discursivo da ficha inicial é a observação privada opcional. Correções continuam exigindo justificativa.

## Contrato e histórico

A migration `20261202010000_compact_pedagogical_record.sql` estende a RPC de registro atual. O discriminador `fields.format = "compact_v1"` identifica o formato novo. As escolhas são armazenadas com códigos estáveis. As competências usam o identificador já existente no roteiro congelado. No formato atual dos roteiros, cada competência é identificada pelo seu texto nessa versão.

O servidor valida enumerações, exclusividade, competências, estágio do rascunho, duração, decisão pedagógica e permissões. A RPC usa o mesmo bloqueio de sessão, contabilização de minutos e auditoria. O formato anterior continua aceito para compatibilidade durante a transição. As fichas, realizações e rascunhos históricos mantêm seus textos no registro original ou na auditoria, com consulta restrita à equipe. A ficha compacta não transforma narrativas antigas em avaliações de múltipla escolha.

## Validação e publicação

Os testes de banco e de navegador usam dados sintéticos. Os arquivos centrais são `PedagogicalRecordForm.tsx`, `PedagogicalSession.tsx`, `LessonRoom.tsx` e a migration. As suítes direcionadas exercitam rascunho, validação, ausência, cancelamento, continuidade, mentoria e preservação de registros anteriores. As capturas ficam em `test-results/encontros/`.

Em uma publicação futura autorizada, aplique primeiro a migration, que aceita os dois formatos, depois publique o frontend. Se houver problema na interface, mantenha os dados e a auditoria e corrija a interface sem apagar a migration ou converter fichas compactas em textos. A interface anterior deve servir apenas como retorno transitório, pois não exibe adequadamente todos os campos compactos.
