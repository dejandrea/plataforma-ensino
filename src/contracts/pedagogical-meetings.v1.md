# Planejamento síncrono Bitaria v1

Na Gestão Curricular, selecione o curso e abra **Encontros Pedagógicos**. Baixe
a matriz do curso, o modelo de encontros e o JSON Schema v1. Anexe os três ao
ChatGPT Work e copie esta instrução.

> Produza um único JSON UTF-8 no formato do schema de encontros. Use em courseId
> o UUID do curso exportado. Copie moduleId, submoduleId e lessonIds da matriz.
> Escreva códigos estáveis e distintos, ordene os encontros e informe a duração
> prevista em minutos. Para atualizar registros, use também a exportação da
> Central e preserve o código e o UUID de cada encontro. Coloque os recursos
> em studentMaterials ou teacherMaterials conforme o público. Use links HTTPS.
> Inclua planVersion e uma cópia do plano em planSnapshot ao informar raeUrl
> ou planUrl. Deixe available como false enquanto o planejamento estiver em revisão.

Cada novo encontro exige código, título, ordem, duração, tipo,
obrigatoriedade, disponibilidade e versão do plano. Os tipos são
`progression`, `consolidation` e `expansion`. O código identifica o
encontro dentro do curso. A Central atribui o UUID ao criar.

Em **Criar ou atualizar**, os campos enviados substituem os valores atuais
e os campos omitidos são preservados. Listas vazias limpam listas neste
modo. Os campos opcionais de texto e de vínculo curricular que aceitam
`null` podem ser removidos enviando esse valor. Em **Criar ou complementar**, os campos existentes são preservados e
os campos ausentes são preenchidos. Ambos os modos preservam encontros
omitidos. O arquivo aceita até 500 encontros e 1 MB.

Revise a prévia antes de confirmar. Uma mudança concorrente em uma operação
exibida exige nova prévia. A confirmação aplica o lote inteiro em uma
transação. Uma reimportação idêntica mantém os identificadores.

A exportação completa contém materiais docentes e o conteúdo do plano.
Compartilhe esses arquivos apenas com pessoas autorizadas e configure
também as permissões dos documentos externos no Google Drive.
