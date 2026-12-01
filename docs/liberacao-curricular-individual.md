# Controle individual de liberação curricular

A seção **Liberação de Conteúdo** fica no acompanhamento individual do
aluno. Ela lista as matrículas existentes e mostra a quantidade de aulas
publicadas acessíveis, concluídas e em preparação. A professora pode
revisar a prévia, escolher o modo, editar a hierarquia e salvar. Entrar em
modo controlado ou reduzir acesso exige uma confirmação explícita,
validada também no servidor.

## Modelo e regras

- A identidade é a matrícula existente em `student_courses`, distinguida
  pelo aluno, curso e `created_at`. Matrículas anteriores à migration
  continuam com a sequência anterior até a primeira alteração explícita.
  A equipe administrativa pode criar uma matrícula pela seção **Nova
  matrícula** na jornada do aluno. O modo **Controlado** é a opção inicial
  e deixa o curso oculto até que uma aula publicada seja liberada. A opção
  **Livre** libera o acesso na mesma operação que cria a matrícula.
- O modo **Livre** libera as aulas publicadas do currículo disponível à
  matrícula. O modo **Controlado** requer habilitação do módulo e seleção
  dos submódulos autorizados. Bloquear o módulo preserva as seleções dos
  filhos. Habilitá-lo novamente restaura só as liberações que já existiam.
- A autorização recai sobre o submódulo. Aulas futuras que forem publicadas
  em um submódulo autorizado entram automaticamente, respeitando a versão
  curricular da matrícula. Rascunhos continuam indisponíveis. Novos
  módulos e submódulos exigem seleção explícita no modo controlado.
- As tabelas privadas `individual_curriculum_release` e
  `individual_curriculum_release_audit` guardam seleção, revisão e histórico
  das edições com autoria, horário e estado antes e depois. Uma terceira
  tabela guarda as definições anteriores dos controles reaproveitados
  para a recuperação. A gravação trava a linha da matrícula e confere o
  token da prévia sob travas de leitura na estrutura curricular. A mesma operação atende a alteração isolada, o módulo
  inteiro e os lotes. Ela pode ser chamada por um futuro fluxo autorizado
  de liberação da próxima etapa.
- As contas docentes usam o vínculo existente com o aluno. O dashboard
  usa uma projeção de títulos e estado das aulas da matrícula. As
  restrições se aplicam nas consultas diretas, RPCs de aula, registro de
  progresso, atividades e na resolução e assinatura de apresentações
  gerenciadas.
- Progressos, respostas, XP, durações e requisitos de certificação
  continuam nos registros originais. As regras de liberação operam sobre
  acesso de estudo. Agenda, planos e realização de encontros mantêm suas
  autorizações próprias.

## Verificação

- O teste de integração cria 32 aulas em oito submódulos e três matrículas
  sintéticas na mesma formação. As matrículas A, B e C veem 8, 16 e 32
  aulas. O teste cobre prévia vencida, permissões, bloqueios temporários,
  publicação posterior, mudança de modo, rematrícula, progresso, XP,
  consultas diretas, RPCs e assinaturas de apresentações.
- A fixture de compatibilidade usa a migration da Central já publicada. Com oito encontros sintéticos, o cenário
  confirmou 1.220 minutos previstos. A professora vinculou e registrou
  um encontro de 45 minutos mesmo com o conteúdo assíncrono bloqueado.
- A migration e a reversão foram verificadas em PGlite e PostgreSQL
  17.6 isolado. O navegador verificou também o acesso direto a uma URL
  de aula bloqueada.
- Foram executados testes de regressão do Importador de Matriz e do Kit
  Work, teste Chrome em 390 px e TypeScript e build.
- Banco: `tests/individual-curriculum-release.test.mjs`. Para incluir a
  Central, aponte `BITARIA_PEDAGOGICAL_MIGRATION` para o arquivo da
  migration local da Central e rode o mesmo teste.
- Navegador: `PLAYWRIGHT_CHANNEL=chrome node tests/individual-curriculum-release-browser.test.mjs`.
  As capturas ficam em `test-results/individual-release/`.

## Arquivos

A liberação individual foi criada pela migration
`20261201010000_individual_curriculum_release.sql`. A migration
`20261201020000_require_course_enrollment.sql` exige a matrícula em todos
os cursos e registra o acesso inicial na mesma transação.
Os pontos de entrada são `PedagogyJourney.tsx`, `IndividualContentRelease.tsx`,
`Dashboard.tsx` e `LessonCard.tsx`. Os testes estão nos arquivos
`tests/individual-curriculum-release*.test.mjs` e nas fixtures de navegador.

## Limites e recuperação

- URLs de Drive compartilhadas fora da Bitaria continuam regidas pelas
  permissões do Drive. Links externos conhecidos ou recursos já baixados
  podem continuar acessíveis. URLs temporárias de apresentações já emitidas
  podem permanecer válidas até expirarem. O bloqueio impede a emissão de
  novas URLs pela plataforma.
- O acesso às aulas e ao catálogo da jornada exige matrícula. Quando um
  acesso legado fica oculto, os registros de progresso permanecem no
  banco. O schema exige submódulo por aula.
- Após autorização de publicação, reconfirme o deployment ativo
  e as funções SQL reaproveitadas. Estabeleça e valide um ponto de
  recuperação atualizado que inclua a Central já publicada. Aplique só
  a migration de liberação e depois publique a interface correspondente. A migration aborta se os trechos esperados das funções
  reaproveitadas tiverem divergido.
- Para uma instalação ainda sem liberações gravadas, o script
  `supabase/rollbacks/individual_curriculum_release_unused.sql` restaura
  as funções e a política anteriores. Esse caminho foi ensaiado em
  banco sintético, com reversão e reaplicação. Havendo liberações ou
  matrículas novas registradas pela migration, o script recusa a reversão.
  Recupere o serviço mantendo a proteção no banco e a leitura da jornada,
  preservando estados e auditoria. Um rollback que retire as restrições
  exige avaliação específica, pois reabriria conteúdos bloqueados.
- O teste usou exclusivamente dados sintéticos. Produção não recebeu
  migration, alteração de dados, push, merge ou deploy.

## Base de integração

O candidato parte de `5043c57`, correspondente ao deployment ativo
`dpl_Fp4ebR1McLEgqsmvT3DZgYigjqnB` na verificação. Para reproduzir os
testes no checkout reconstruído, complete os arquivos de suporte ausentes
com as fixtures, migrations históricas e manifestos do checkout de
homologação da Central (`5cf194a`), sem sobrescrever arquivos do candidato.
