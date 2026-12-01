# Central de Encontros Pedagógicos

## Base verificada

O checkout de origem estava em `integration/pending-20261121` no commit
`5becb59`, com alterações locais da Matriz Curricular e do Kit Work. A
referência remota registrada da Matriz, `origin/release/curriculum-matrix-20261127`,
apontava para `fe8b2f3`. A branch isolada `feat/encontros-pedagogicos` parte
do checkout de integração com uma cópia dessas alterações registrada em
`7eb70f3`. A configuração Git do clone local não tem remotos.

A consulta de leitura ao Vercel confirmou o deployment de produção
`dpl_35esBr8m9XUYMvRNLgz17UvNYej6` como `READY`, associado ao domínio
`plataforma-ensino-chi.vercel.app`. Os metadados retornados vieram sem SHA
Git. A equivalência entre o deployment e um commit específico ficou sem
confirmação. A validação desta entrega usa o código e as migrations locais.

## Arquitetura reaproveitada

- A hierarquia continua em `courses`, `modules`, `submodules` e `lessons`.
  A validação usa os UUIDs reais e o mesmo validador SQL da Matriz. A tela
  reaproveita o download de JSON e o padrão de prévia e confirmação.
- A matrícula continua em `student_courses`. A Central registra aluno,
  curso e data de criação da matrícula para distinguir uma nova matrícula
  após desvinculação. Vínculos de professores continuam em
  `teacher_student_relations`.
- A sessão permanece em `scheduled_lessons`. Reserva, reagendamento,
  cancelamento, Google Calendar e Google Meet continuam pelos caminhos
  existentes. O vínculo pedagógico usa uma chamada separada. A série
  recorrente aplica a escolha somente à primeira sessão.
- A preparação e a conclusão assíncrona usam `student_progress` e os
  critérios curriculares que já determinam o progresso. O catálogo síncrono
  modela planos reutilizáveis por curso. Os planos docentes que já existiam
  na plataforma seguem associados a atividades assíncronas. Na sala, os dois
  fluxos podem ser consultados conforme a respectiva disponibilidade.

## Entidades adicionadas

| Entidade privada | Relação e dados |
| --- | --- |
| `pedagogical_meetings` | Curso 1:N encontros. UUID interno, código único por curso, planejamento validado e revisão incremental. |
| `pedagogical_sessions` | Sessão 1:0–1 vínculo e encontro 1:N sessões. Matrícula, autoria, data, cópia do plano e registro de realização. |
| `pedagogical_session_audit` | Versões anterior e atual de cada alteração pedagógica, com autoria e data. Repetir o mesmo registro é idempotente. |
| `pedagogical_async_minutes` | Uma captura por matrícula e aula concluída, em minutos, com a duração curricular reconhecida no primeiro registro aplicável. |

As tabelas usam RLS no schema privado e privilégios revogados de usuários
da API. As funções de API chamam operações privadas que validam perfil ativo,
responsabilidade pela sessão e matrícula conforme a operação. A resposta
discente seleciona explicitamente os dados compartilháveis. Os materiais e
observações docentes ficam disponíveis em operações autorizadas. Configure
também o compartilhamento dos documentos no Google Drive.

O plano e a revisão são fixados no momento do vínculo. Encontros já
vinculados usam essa revisão. Antes do registro, retire o vínculo e
escolha novamente o encontro se desejar adotar uma revisão posterior.
Depois de registrar a realização, a correção autorizada preserva o vínculo
e a revisão. Links de planos podem mudar externamente, por isso o contrato
exige uma cópia textual do plano quando existe link do plano ou RAE.

A consulta discente calcula carga prevista pela soma das aulas da versão
curricular e dos encontros-base disponíveis. Carga síncrona conta cada
sessão explicitamente realizada e validada. Conclusão de encontro-base
conta por UUID e matrícula. Consolidação e expansão são parcelas da
carga síncrona e aparecem em indicadores próprios.

## Testes locais

- `npm run build` verifica TypeScript e a compilação Vite.
- `node tests/pedagogical-meetings.test.mjs` aplica a migration em PGlite e
  verifica autorização, importação, exportação, conflito, prévia, vínculo,
  plano, sessão avulsa, repetição, falta, cancelamento, reagendamento,
  correção, privacidade e cálculo por matrícula. A fixture de Lógica de
  Programação usa 8 submódulos, 32 aulas e 8 encontros-base. As durações
  totalizam 740 minutos assíncronos e 480 minutos síncronos.
- `PLAYWRIGHT_CHANNEL=chrome node tests/pedagogical-meetings-browser.test.mjs`
  usa Chrome, Vite e uma API local que chama as RPCs reais em PGlite.
  Os resultados de Central, sala e jornada são gravados em
  `test-results/encontros/`.

## Arquivos da entrega

| Área | Arquivos |
| --- | --- |
| Gestão Curricular | `src/components/management/PedagogicalMeetings.tsx` e `TabContent.tsx` |
| Agenda e sala | `src/pages/TeacherScheduling.tsx`, `src/pages/LessonRoom.tsx`, `src/components/learning/PedagogicalBookingFields.tsx` e `PedagogicalSession.tsx` |
| Jornada discente | `src/pages/Dashboard.tsx` e `src/components/learning/PedagogicalJourney.tsx` |
| Banco | `supabase/migrations/20261201000000_pedagogical_meetings.sql` |
| Contrato | `src/contracts/pedagogical-meetings.v1.md`, `pedagogical-meetings.v1.schema.json` e `examples/pedagogical-meetings.v1.json` |
| Testes | `tests/pedagogical-meetings.test.mjs`, `tests/pedagogical-meetings-browser.test.mjs` e fixtures de navegador |

As regressões locais de saldo administrativo, importação de calendário,
Google Calendar, Meet, Matriz Curricular e Kit Work passaram. Os testes de
Matriz e Kit Work também passaram no navegador. O teste preexistente de
Meet e impressão passou em uma cópia temporária com o canal ajustado para
o Chrome instalado neste ambiente. O build apresentou avisos de tamanho
de chunks do Vite.

## Limites e recuperação

- A carga de aulas concluídas antes de existir a captura aparece como
  duração histórica a confirmar. Use uma fonte histórica confiável para
  validar esses minutos antes de qualquer preenchimento retroativo.
- Se houver falha no vínculo logo após uma reserva, a agenda informa que
  a reserva foi salva. Abra **Vínculo pedagógico** na sessão agendada e
  tente salvar novamente. Se o curso ou o encontro tiver mudado, reveja
  as opções disponíveis. A chamada pedagógica opera no banco da plataforma.
- As remoções de eventos importados por limpeza de calendário mantêm os
  registros pedagógicos realizados. A jornada exibe o histórico arquivado
  mesmo quando a sala correspondente deixou de existir.
- Um lote aceita 500 encontros e 1 MB. Se a exportação acumulada ultrapassar
  o limite, divida a edição em lotes, mantendo `schemaVersion`, `courseId`
  e a identidade de cada encontro.
- Os testes usam o PostgreSQL embarcado no PGlite e transportes externos
  simulados. Em homologação, confira a exposição do schema e das RPCs
  no PostgREST, os advisors e uma reserva no calendário de teste antes de
  publicar.
- Após autorização, aplique a migration
  `20261201000000_pedagogical_meetings.sql` depois das dependências da
  Matriz Curricular e antes do frontend. Se for preciso reverter uma
  publicação futura, volte o frontend primeiro e preserve as tabelas
  privadas para manter os registros. Se houver falha de banco, exporte e
  valide a recuperação das quatro tabelas privadas em homologação antes de
  remover qualquer objeto. Para descartar o ambiente de validação local,
  descarte a instância PGlite.

A documentação para ChatGPT Work, o [schema](../src/contracts/pedagogical-meetings.v1.schema.json)
e o [exemplo sintético](../src/contracts/examples/pedagogical-meetings.v1.json)
estão no [contrato síncrono v1](../src/contracts/pedagogical-meetings.v1.md).
