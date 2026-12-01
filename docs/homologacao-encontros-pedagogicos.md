# Homologação da Central de Encontros Pedagógicos

Homologação iniciada a partir de `c4ec598` na branch
`feat/encontros-pedagogicos`, em 30/11/2026. A revisão trata integridade e
funcionamento. O frontend e os contratos JSON permanecem os do commit aprovado.

## Produção e compatibilidade

O domínio `plataforma-ensino-chi.vercel.app` aponta para
`dpl_35esBr8m9XUYMvRNLgz17UvNYej6`, deployment de produção `READY` enviado
em 30/11/2026 às 17h27, horário de São Paulo. A resposta autenticada da
Vercel mostrou metadados Git vazios e disponibilizou uma árvore de arquivos
enviados, compatível com uma publicação por upload via CLI ou API. O SHA de
origem e o comando usado no upload ficaram sem confirmação.

Comparei as 323 impressões SHA-1 dos arquivos enviados com os commits
locais, considerando LF e CRLF. A base local sem a Central, `7eb70f3`,
corresponde a 313 arquivos. As dez divergências são:

- `package.json` e `package-lock.json`.
- `public/apresentacoes/package.js` e `public/apresentacoes/zip.js`.
- `src/components/EvaluationDetails.tsx`, `EvaluationPrintDocument.tsx`
  e `PrintEvaluationButton.tsx`.
- `src/lib/lessonReportPdf.ts`, `lessonReportPdfDocument.ts` e
  `src/pages/StudentReport.tsx`.

A produção contém a correção de rolagem do diálogo de reserva. O conteúdo
publicado de `TeacherScheduling.tsx` corresponde ao arquivo de `1798a9e`
com CRLF, alteração presente no checkout da Central. Suas quatro
diferenças adicionais de frontend correspondem às integrações previstas
em `TabContent.tsx`, `Dashboard.tsx`, `LessonRoom.tsx` e
`TeacherScheduling.tsx`. Ainda é preciso recuperar a árvore de origem
integral ou uma referência Git verificável e usar essa base para preparar
o futuro candidato. Publicar o checkout atual pode substituir mudanças
existentes nos dez arquivos divergentes.

Consultas de leitura ao Supabase confirmaram PostgreSQL 17.6, as tabelas
de matrícula, agenda e progresso, suas colunas usadas pela migration e
as funções de currículo, validação e autorização necessárias. Os quatro
corpos SQL dessas funções coincidem com a base isolada após normalizar
os finais de linha. O histórico
de produção contém `20261127120000_curriculum_matrix` e
`20261130203308_allow_admin_booking_without_balance`. O SQL de saldo
registrado em produção coincide com o arquivo local cujo prefixo é
`20261130171200`. Essa diferença de histórico exige reconciliação antes
do futuro procedimento de aplicação. O procedimento não deve executar
novamente a alteração de saldo como se fosse inédita.

## Integridade e testes direcionados

| Cenário | Resultado |
| --- | --- |
| Alterar duração assíncrona após conclusão | Captura de 10 minutos preservada depois de editar o cadastro para 90 minutos. |
| Editar duração, tipo, obrigatoriedade ou disponibilidade de encontro e acrescentar encontro-base | A matrícula antiga manteve o encontro-base, sua obrigatoriedade, sua conclusão e o total previsto. A primeira publicação com encontros disponíveis fixa a base síncrona das matrículas existentes. Matrículas posteriores recebem a base vigente quando entram. |
| Editar o RAE após uso | A sala manteve a revisão, o conteúdo e os materiais fixados no vínculo. |
| Retirar e criar novamente a matrícula | O progresso assíncrono anterior ficou fora da nova contagem de conclusão, de minutos legados e de carga reconhecida. |
| Trocar a professora responsável | A nova professora recebe os indicadores agregados de sua aluna sem receber detalhes das sessões anteriores de outra professora. O acesso ao registro privado continua restrito à responsabilidade pela sessão. |
| Repetir encontro ou realizar complemento | Duas realizações legítimas somaram minutos. A base concluída foi contabilizada uma vez. A carga de consolidação e expansão ficou incluída uma vez no total síncrono. |
| Reagendar, cancelar e remover | O reagendamento preservou o vínculo e o link sintético de Meet. Cancelamento excluiu minutos. Remoção de sessão registrada preservou o histórico arquivado e o estado vigente na remoção. |
| Sobreposição | O banco serializa os registros por aluno, inclusive entre cursos. Um registro que se sobrepõe a outra realização válida é rejeitado. O intervalo usa o horário inicial preservado e os minutos informados. |
| Lógica de Programação | Um módulo, 8 submódulos, 32 aulas e 8 encontros de 60 minutos. Confirmados 740 minutos assíncronos, 480 síncronos e 1.220 curriculares previstos. Carga realizada e conclusão pedagógica foram verificadas separadamente. |

A base síncrona fixada é usada para os requisitos e a duração prevista do
encontro. Os minutos da sessão e sua classificação vêm do registro e do
plano preservados. As regras curriculares existentes continuam definindo
a versão das aulas. Em cursos em preparação, publique o primeiro grupo de
encontros-base em conjunto. Se houver um requisito antigo ainda pendente
que precise ser desativado, defina o procedimento de equivalência antes
de fazê-lo. O cadastro inativo deixa de aparecer como opção na agenda, mas
o requisito da matrícula fica preservado.

## Homologação de API e advisors

A migration foi aplicada em PostgreSQL **17.6** usando o esquema sintético
do projeto. As RPCs foram chamadas por HTTP no **PostgREST 14.8**, com
JWTs sintéticos de administradora, professora e aluna. A importação
concorrente resultou em uma confirmação e um HTTP 409. Dois registros
concorrentes com horários sobrepostos resultaram em um único crédito e
um HTTP 409. Verifiquei os acessos administrativo, docente, discente e anônimo,
privacidade do RAE e das observações, correção de minutos e cancelamento.
A correção usou um erro de conflito HTTP explícito porque o PostgREST
repetia a solicitação quando a prévia desatualizada era tratada como
falha de serialização do PostgreSQL.

O Supabase Splinter foi executado na base isolada. O índice de suporte
à chave estrangeira de encontro resolveu o achado inicial de chave
estrangeira sem índice. Na execução final, os únicos avisos da Central
foram informativos: índice ainda sem uso na amostra e RLS sem políticas
em cinco tabelas internas. Essas tabelas têm acesso direto revogado.
A API expõe somente as RPCs públicas, com as verificações de papel,
responsabilidade e projeção de campos nas funções internas.

**Parecer:** o banco e a API passaram nos testes isolados. A publicação
segue bloqueada até reconciliar a base ativa e validar o fluxo OAuth e
o calendário de teste. A certificação também depende de um procedimento
para as conclusões assíncronas legadas.

## Histórico

Uma docente autorizada pode abrir uma sessão anterior, associá-la a uma
matrícula ativa e registrar presença, minutos efetivos e resultado com
base em evidência. O vínculo retroativo, por si só, não atribui minutos.
O cadastro assíncrono legado sem captura de duração continua pendente de
verificação. Ainda falta um procedimento autorizado para reconhecer
minutos com evidência histórica ou refazer a conclusão quando a plataforma
conserva um progresso anterior a uma nova matrícula. Nenhuma duração foi
inferida ou preenchida em produção.

## Publicação e recuperação

1. Identificar e preservar a base integral enviada à Vercel. Comparar o
   próximo candidato com os arquivos ativos e reconciliar o prefixo da
   migration de saldo antes de qualquer aplicação.
2. Validar o OAuth e uma reserva, um reagendamento e um cancelamento com
   evento sintético num calendário de teste autorizado.
3. Após autorização de publicação, verificar a atualidade do backup de
   27/11/2026, estabelecer um ponto de recuperação imediatamente anterior
   e ensaiar a restauração isolada. Aplicar apenas a migration da Central
   na ordem acordada e verificar RPCs, grants e advisors antes de publicar
   o frontend.
4. Em recuperação, voltar primeiro ao deployment anterior. Preservar as
   tabelas privadas se houver dados pedagógicos. Em instalação vazia, o
   script `supabase/rollbacks/pedagogical_meetings_unused.sql` remove
   explicitamente os objetos da Central e recusa a operação se qualquer
   uma das cinco tabelas contiver dados. Aplicação, reversão antes do uso,
   reaplicação e recusa com dados foram verificadas em PostgreSQL 17.6.
   Um eventual ajuste no histórico de migrations deve acompanhar o
   procedimento de recuperação aprovado, após verificar o estado real.

O acesso ao Google Calendar ficou bloqueado. O conector respondeu com
`ACCESS_TOKEN_SCOPE_INSUFFICIENT` e houve relato do erro OAuth
`redirect_uri_mismatch`. Se a tentativa ocorreu em Agendamentos da
Bitaria, a URI gerada é a origem aberta no navegador seguida de
`/agendamentos`. O cliente OAuth de teste precisa autorizar exatamente a
URI enviada. Se ocorreu na reconexão do conector, é o callback do conector
que precisa de correção. A homologação não acessou eventos reais dos
alunos.

Nenhuma migration foi aplicada em produção. Não houve push, merge,
deploy ou contratação de serviços.

## Arquivos alterados

- `supabase/migrations/20261201000000_pedagogical_meetings.sql`
- `supabase/rollbacks/pedagogical_meetings_unused.sql`
- `tests/pedagogical-meetings.test.mjs`
- `docs/homologacao-encontros-pedagogicos.md`
