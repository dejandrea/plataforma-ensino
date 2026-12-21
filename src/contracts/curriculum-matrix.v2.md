# Matriz curricular Bitaria v2

Na Gestão Curricular, escolha **v2 · Com tecnologias** para os downloads. Baixe o catálogo de tecnologias e o JSON Schema. Para revisar um curso, selecione-o e exporte a matriz. O importador reconhece a versão pelo arquivo, independentemente da versão selecionada nos downloads.

## Formato

Entregue um único JSON UTF-8 com `schemaVersion` numérico igual a 2 e `course`. O esquema [curriculum-matrix.v2.schema.json](curriculum-matrix.v2.schema.json) e o [exemplo completo](examples/curriculum-matrix.v2.json) acompanham este guia. Limites de 1 MB e 1.000 registros incluindo a raiz. Os objetos são fechados.

| Nível | Campos específicos |
| --- | --- |
| course | totalHours inteiro de 0 a 100.000, modules |
| modules[] | orderIndex numérico, durationMinutes, submodules |
| submodules[] | orderIndex numérico, durationMinutes, lessons |
| lessons[] | orderIndex inteiro, durationMinutes, curriculumNumber de 0 a 999, lessonKey, objectives |

Em todos os níveis, title é obrigatório, visível e tem até 300 caracteres. São opcionais id (UUID), description (até 20.000 caracteres) e technologies. A ordem varia de −1.000.000 a 1.000.000 e a duração é inteira de 0 a 1.440 minutos. Use até 100 objetivos distintos de até 2.000 caracteres. Preserve a chave editorial da aula. Filhos omitidos são mantidos. Um array vazio de filhos não apaga registros.

## Catálogo

O arquivo technology-catalog.json contém exportedAt e technologies com id (UUID real), slug, name e available. O cadastro atual não tem inativação individual. Todos os registros cadastrados estão disponíveis. Baixe a lista atual antes de produzir uma matriz. Use somente o slug exato, inclusive o prefixo tech- quando houver. Nunca envie o nome, o UUID ou os objetos do catálogo em technologies. O banco resolve os slugs para UUIDs. Nomes podem mudar.

Em cada nível, technologies aceita uma lista de strings únicas. Exemplo válido para uma seleção explícita — `"technologies": ["html", "css"]`. A ordem é indiferente. Não use null, strings vazias, duplicatas ou espaços nas extremidades. A validação estrutural pelo schema não substitui a verificação contra o catálogo. A prévia bloqueia o lote por valor inválido ou desconhecido, sem criar tecnologias.

## Criação e manutenção

| technologies | Registro novo em qualquer modo | Existente em Complementar | Existente em Atualizar |
| --- | --- | --- | --- |
| Omitido | Copia o estado final do pai. Curso fica pendente | Preserva | Preserva |
| Lista preenchida | Define exatamente a lista | Preenche apenas pendências | Substitui a seleção inteira |
| [] | Sem tecnologias por escolha | Resolve uma pendência como sem tecnologias. Preserva seleções existentes | Define ausência intencional |

A herança é uma cópia única, inclusive se o pai estiver pendente ou intencionalmente vazio. Cada descendente pode ter seleção própria. Não há propagação para registros existentes. Para adicionar git mantendo html em um registro classificado, use Atualizar com ["git","html"]. Ao remover qualquer vínculo, inclusive por substituição parcial, confirme também a lista de remoções. Alterações de catálogo ou de plano invalidam a prévia.

- **Criar novo curso** gera UUIDs. Omita id e lessonKey. Aulas começam em preparação. A ordem padrão é a posição na lista a partir de 1. Horas e duração ausentes usam zero.
- **Complementar curso existente** cria filhos permitidos e preenche lacunas. Para tecnologias, [] é configuração concluída. Para duração e carga horária, zero é lacuna.
- **Atualizar curso existente** inclui novos registros permitidos e substitui campos informados. Campos textuais em branco, opcionais nulos admitidos pelo schema e objectives vazio preservam valores anteriores. Essa regra não se aplica a technologies.

O UUID precisa corresponder ao pai e ao nível. Sem UUID a aula pode ser identificada por lessonKey já registrada no submódulo. Depois vale título exato e inequívoco sob o mesmo pai. Para renomear preserve o UUID. Continuam valendo as restrições editoriais e de sequência curricular. Classificação isolada é permitida com publicação, matrículas e progresso. Não modifica conteúdo, encontros, evidências, XP ou maestrias. Não reconhece missões.

## Classificação retroativa em lote

1. Exporte v2 no curso de destino. Guarde uma cópia original. A ausência do campo representa pendência, [] representa decisão intencional e listas mostram vínculos efetivos, inclusive herdados.
2. Preencha externamente apenas technologies nos registros desejados, incluindo cada descendente existente a classificar. Preserve UUIDs, pais e todas as outras propriedades. Não deduza decisões definitivas apenas pelos títulos.
3. Importe em Complementar para tratar pendências ou Atualizar para corrigir classificações. Confira os filtros, vínculos preservados, acréscimos e remoções. Um conflito impede todo o lote.
4. Confirme e exporte novamente. Reimportar no mesmo destino deve indicar ausência de mudanças. Uma cópia sem IDs cria registros novos e volta a aplicar herança. Omitir o campo nunca desfaz uma decisão anterior.

Para usar um arquivo v1 sem classificações, mantenha a versão 1. Nenhum vínculo existente será modificado. Para convertê-lo, prefira uma nova exportação v2 ou mude schemaVersion para 2 e inclua apenas as listas validadas. Não preencha pendências com []. Exportação v1 omite todas as classificações.

## Instrução para ChatGPT ou Work

> Use o schema v2, o catálogo atual e a matriz fornecida. Devolva um único JSON válido. Em revisões altere somente technologies nos registros autorizados. Preserve UUIDs, títulos, hierarquia, chaves e demais metadados. Em criações omita IDs e chaves. Use apenas slugs disponíveis copiados literalmente do catálogo. Omita o campo em novos filhos que devam herdar. Use [] somente quando houver decisão pedagógica explícita. Se a intenção estiver incerta, solicite esclarecimento antes de gerar o arquivo. Não crie tecnologias, atividades, encontros nem materiais dentro da matriz.

O Kit Work de aula contém referências para a matriz. O ZIP de retorno da aula continua com o contrato próprio. Não adicione technologies em identidade.json, context, aula.json, planos de encontros ou projetos. Para encontros copie os UUIDs aplicáveis da matriz e mantenha o formato de encontros v1. Projetos permanecem atividades. Não há classificação independente nesses contratos nesta etapa.
