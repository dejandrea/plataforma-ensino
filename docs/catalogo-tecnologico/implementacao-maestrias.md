# Bitaria · Classificação curricular e maestrias tecnológicas

**21/12/2026 · Candidata local sobre 8448885.** A matriz v2 está publicada. As 11 tecnologias existentes permanecem no catálogo. A expansão de 48 registros fica fora desta entrega e não foi executada nesta rodada.

## Proposta implementada

O catálogo central conserva uma única identidade por tecnologia. O indicador booleano mastery_enabled decide se ela pode receber XP de missões e apresentar régua de maestria. A classificação curricular continua disponível para qualquer registro cadastrado. A [migration](../../supabase/migrations/20261221230000_technology_mastery.sql) adiciona a coluna, auditoria, controles de integridade e uma consulta do aluno. Substitui a rotina de medalhas e o núcleo de recálculo existente sem recriar as tabelas ou percorrer todos os alunos.

### Administração e apresentação

- Em **Conquistas → Tecnologias**, o administrador ativo controla **Maestria própria**. Os registros anteriores iniciam habilitados e novos cadastros começam desabilitados por padrão. A interface solicita confirmação para mudanças, protege contra edição com estado desatualizado e informa uma missão ativa impeditiva. Títulos omitidos num novo cadastro curricular recebem valores básicos para satisfazer as colunas obrigatórias. Personalize os três ao habilitar.
- Cada criação e transição gera um evento privado com UUID, estado anterior, estado final, instante e ator autenticado. A carga SQL de manutenção pode ter ator nulo. A atualização administrativa depende das políticas RLS de administrador ativo. Somente usuários autenticados têm a permissão de coluna necessária pelo fluxo normal.
- Habilitar insere apenas definições ausentes. Repetir a operação preserva descrições, ícones e títulos personalizados quando o título da tecnologia não mudou. Não há concessão imediata de XP ou medalha. Desabilitar conserva as definições anteriores e os registros individuais, sem criar novas definições. Uma tecnologia exclusivamente curricular desde a criação não gera medalhas.
- **Meu percurso** mostra primeiro XP positivo, depois vínculos de matrícula e em seguida histórico de progresso ou conquista. Empates seguem ordem alfabética. O filtro **Explorar todas** inclui as demais habilitadas. Sem registros relevantes, o aluno recebe orientação para explorar. A vitrine mantém as conquistas obtidas e oculta medalhas bloqueadas das tecnologias fora da seleção. Uma maestria desabilitada nunca mostra uma régua ao aluno.
- A RPC my_curriculum_mastery_ids não aceita UUID de aluno. Usa auth.uid(), exige aluno ativo e retorna apenas IDs habilitados associados aos quatro níveis de cursos matriculados. Funciona sem a estrutura da matriz, retornando coleção vazia. Se o vínculo não puder ser consultado, a interface ainda usa XP e histórico. A disponibilidade de aula individual não faz parte do critério de matrícula.
- As rotas de classificação e o catálogo da matriz v2 não filtram por mastery_enabled. A RPC de exportação curricular mantém id, slug, name e available. Não distribuir os UUIDs da simulação como referências do ambiente publicado.

## Auditoria de XP e missões

O formulário de missões só oferece tecnologias habilitadas para novas recompensas. Uma referência desabilitada em missão arquivada fica visível para remoção. O banco valida os UUIDs ao cadastrar, alterar ou reativar uma missão e confere a seleção efetiva da entrega aprovada. Desativar uma maestria é bloqueado enquanto uma missão ativa depender dela, mesmo quando seu XP for zero. Resolver a missão explicitamente antes de tentar novamente.

A conclusão manual continua usando complete_mission, a validação de entrega e o snapshot approved_technologies. A divisão usa sempre a quantidade original de tecnologias da entrega. O recálculo ignora tecnologias congeladas sem transferir sua parcela às demais. Exemplo verificado em três missões de 40 XP com duas tecnologias. Cada uma manteve 60 XP e três conclusões, inclusive após desativação de uma delas e nova sincronização. A repetição das entregas não duplicou o crédito.

A função sync_student_pre_learning_masteries foi ajustada no ponto comum usado pelas rotinas posteriores de XP. Congela o progresso e as medalhas tecnológicas já ativas durante a desabilitação. A reativação não executa um recálculo global. Uma sincronização posterior segue as regras normais e as entregas aprovadas. XP geral, níveis, regras de bronze, prata, ouro e conquistas de atividade, projeto e perfil mantêm seus fluxos. O código não implementa novas fontes de experiência ou reconhecimento retroativo.

Na concorrência, a escrita de missão valida e bloqueia em ordem de UUID as tecnologias de recompensa. O recálculo mantém bloqueios compartilhados nas tecnologias relevantes para o aluno. A desativação exige READ COMMITTED para rever dependências depois de uma espera.

## Validação integrada de 21/12/2026

A migration local 20261221230000_technology_mastery.sql substitui a numeração inédita 20261218120000. A matriz v2 já consta como 20261221220938 no histórico remoto. Conferir novamente as versões e o conteúdo SQL antes de publicar.

A execução local usou PostgreSQL 17.6, Supabase Auth v2.200.0 com ES256, PostgREST 16.8 e Chrome. Foram aprovados 55 testes e subtestes da suíte funcional e 82 de segurança. Os 55 incluem as duas versões da matriz. O teste de maestrias chama prepareCurriculumMatrix com v2 explícita após validar o funcionamento sem a estrutura curricular. O contrato de exportação do catálogo permanece independente do indicador de maestria.

O ensaio adicional usou componentes reais e uma ponte HTTP local, sem dados pessoais. Comparou 23 conjuntos na instalação, verificou as 11 tecnologias habilitadas, o bloqueio por missão ativa nas duas ordens de concorrência, a preservação das medalhas e a divisão de 120 XP em duas parcelas de 60. O cadastro adicional para testar o padrão desligado ocorreu somente em clone descartável. Uma regra ausente na primeira base sintética foi identificada por comparação com e sem a migration. Com a regra de aula, ambas as bases preservaram o saldo inicial de 10 e atingiram 130 XP.

## Implantação condicionada a autorização

1. Revalidar main, histórico remoto, backup recuperável, políticas de tecnologias, triggers, funções de XP e indicadores. Interromper se houver divergência. Não executar a expansão.
2. Suspender edições administrativas e aplicar apenas a migration de maestrias. Verificar UUIDs, slugs, permissões, 11 indicadores verdadeiros e ausência de novos créditos, avanços ou medalhas. Conferir a atualização do cache da Data API.
3. Publicar os três componentes em conjunto. Validar uma sessão administrativa e outra de aluno, sem alterar registros reais. Não desabilitar maestrias enquanto houver frontend anterior em uso. Repetir os indicadores e revisar os advisors.
4. Em falha antes do commit SQL, abortar a transação. A reversão foi ensaiada com erro injetado. Após o commit, congelar edições e operações de recompensa afetadas. Preservar coluna, histórico, saldos e gatilhos de proteção. A interface anterior ignora o indicador. Só retornar a ela se não houver maestrias desligadas e após verificar compatibilidade. Caso contrário, manter restritos os fluxos afetados e corrigir em nova versão autorizada. Não reabilitar automaticamente tecnologias nem recalcular históricos.
5. Para corrigir uma configuração individual, consultar a auditoria privada e usar a administração após resolver as dependências de missões. Nunca apagar entregas ou medalhas.

## Reprodução das suítes da candidata

Executar a partir da raiz em ambiente local isolado com dependências pré-instaladas e Chrome disponível.

```bash
node --test --test-isolation=none tests/{technology-mastery,technology-mastery-browser,gamification,improvements,official-xp,curriculum-matrix,curriculum-matrix-v2}.test.mjs
node --test --test-isolation=none tests/{edge-profile-access,feedback-security,generate-feedback,security-edge-handlers,google-calendar-sync,security-auth-browser}.test.mjs
```

O teste de componente da suíte histórica usa transporte simulado. A execução adicional com os três serviços locais é registrada no relatório de homologação privado e não adiciona ferramentas ao produto.
