# Ghosts — Ghost Cardápios 1.3.1

Extensão Chrome Manifest V3 com três módulos: **monitoramento de demandas do CW Engine**, **extração de cardápios** e **macros de atendimento**.

## 1.3.1 — Perfis individuais e compartilhamento

- O modo Individual usa sempre o botão nativo **ME ATRIBUIR**, qualquer que seja o nome da pessoa conectada. Não depende de permissão de pesquisa de outros responsáveis.
- Cada instalação tem seu próprio perfil e armazenamento local. Não há nome de usuário predefinido. Abra **Demandas**, informe seu nome exatamente como aparece na coluna Responsável do CW Engine, salve e ative o monitoramento.
- Em **Avançado**, selecione Individual (padrão) ou Equipe (rodízio). No modo Equipe, confirme primeiro seu próprio nome em Demandas; somente outros responsáveis são pesquisados no seletor nativo, se sua conta tiver autorização. Sem correspondência exata, a extensão registra o erro, sem atribuir a outra pessoa no lugar.
- Na atualização da 1.3.0, as opções salvas são preservadas. Se houver uma configuração antiga sem perfil próprio, o monitoramento com atribuição automática é pausado. A lista antiga continua salva, mas não é usada como prova da identidade da conta.
- O limite padrão de uma instalação nova é de 2 cardápios ativos por pessoa, considerando Pendente + Em andamento na fila filtrada. Limites anteriormente salvos são preservados. Se houver paginação detectada ou a coluna Responsável não puder ser lida, a automação não tenta adivinhar a quantidade.
- A confirmação verifica o nome exato na coluna Responsável quando a linha atualizada pode ser identificada. Se a solicitação via ME ATRIBUIR resultar em um responsável diferente do esperado, o Ghost pausa o monitoramento; confira o nome, a sessão e se outra pessoa assumiu a demanda. Se não houver confirmação visual, a atividade aparece como enviada sem confirmação.
- Registros de falha mostram ID, destino, método e motivo. Notificações respeitam a preferência local. Não há envio automático dos históricos para a equipe.
- Não substitua responsáveis existentes. A automação normal só processa demandas Pendentes e Livres; não muda o status. O servidor do CW Engine decide a atribuição efetiva e precisa lidar com concorrência entre contas. Uma extensão local não garante exclusividade entre navegadores.
- O perfil é informado pelo usuário, não detectado automaticamente: não foi fornecido o HTML do menu da conta autenticada. Pause e atualize o perfil ao trocar de conta no mesmo navegador.
- Testes 1.3.1: simulações JavaScript com DOM e armazenamento representados por fixtures cobriram inicialização, migração, atribuição individual para diferentes nomes, limite por pessoa, demanda Em andamento, demanda ocupada, ausência de perfil, fila paginada, conflito de identidade, rodízio pelo seletor e falha de pesquisa. O CW Engine autenticado não foi utilizado; valide em produção com uma demanda livre.

## Módulo Demandas (CW Engine)

- Monitoramento com refresh completo da página em intervalo configurável (5 a 300 segundos; padrão 30). O valor de 5 segundos é aceito pelo painel e pelo agendador do content script.
- O refresh usa `window.location.reload()` e mantém o mesmo endereço e query string, preservando os filtros já selecionados.
- Se uma interação recente estiver ocorrendo, a recarga pode ser adiada por alguns segundos; um campo/menu aberto não bloqueia o refresh indefinidamente (limite de adiamento de 12 segundos após o horário previsto).
- Ao retornar à tela depois de sair ou de uma sessão longa, reaplica os filtros configurados quando necessário.
- Configurações, tema, limite de atribuições e lista de responsáveis são salvos em `chrome.storage.local`; persistem após fechar o Chrome, desde que a extensão continue instalada com o mesmo ID/pasta.
- Período: hoje até o próximo dia útil (segunda a sexta; fins de semana pulam para segunda-feira).
- Status: `to_start` (Pendente) e `in_production` (Em andamento).
- Atribuição automática somente quando o card mostra `Livre` e status Pendente, com o botão `ME ATRIBUIR`.
- Aba **Avançado** com limite de cardápios ativos por pessoa (1, 2, 3, 5, 10, 20 ou sem limite), contando Pendentes e Em andamento na fila filtrada, e modo individual/equipe. A própria conta usa o botão `ME ATRIBUIR`; outros nomes são pesquisados no seletor nativo quando o modo equipe está ativo.
- Um nome não localizado gera registro de erro; não há fallback para atribuir a outro colaborador. Demandas já atribuídas continuam fora do escopo da automação normal.
- Tema claro/escuro com alternância pelo ícone no cabeçalho; preferência de tema persistida.
- Histórico local, notificações e configurações salvas no navegador.
- **ANTI-MICA** não está ativado nesta versão; permanece como Easter egg planejado para uma próxima etapa.

## Módulo Extrator de cardápios

Abra o ícone Ghost Cardápios e escolha a aba **Extrator de cardápios**.

A base técnica do pacote Hermes Universal Menu Extractor Alpha 0.8.315 fornecido pelo usuário foi incorporada com seus scrapers, bridges e módulos compartilhados. A interface também registra os extratores dedicados aos cinco HTMLs/textos fornecidos:

- **DGuests** — varre `div[id^="sectionCategoria"]`, ativa imagens lazy e captura categorias, nome, descrição, preço e imagem disponível.
- **FastFood / Cardapio.ai** — lê os cards `.product.product-detais`, captura código, preço, descrição e imagem, e deduplica as cópias desktop/mobile.
- **Wabiz** — lê cards Onsen UI (`ons-list-item`) e tenta aproveitar o objeto de produto exposto pelo AngularJS; mantém avisos quando a descrição/foto/preço não está disponível no card.
- **AçaíStation / Biblioteca Portátil** — utiliza `data-*` com JSON de tamanhos e adicionais, preservando grupos e opções quando a página os expõe.
- **NexApp / Adega do Homi** — percorre categorias e a grade principal, evita as áreas promocionais/recentes e consulta páginas de detalhe em paralelo para completar descrição e foto quando disponíveis.

A lista de plataformas herdadas do pacote Hermes é selecionável pela caixa **Plataforma** e também é detectada automaticamente quando os sinais de URL/DOM são reconhecidos. As plataformas herdadas não foram todas revalidadas individualmente dentro do Ghost; alguns sites podem exigir ajustes conforme mudem seus layouts ou APIs.

### Site não reconhecido

Quando a detecção automática não encontra uma plataforma compatível, o painel mostra **Analisar site e gerar código**. O botão:

1. Carrega o analisador universal no contexto isolado da extensão.
2. Inspeciona o DOM atualmente carregado, títulos, sinais de framework, dados JSON-LD e possíveis seletores repetidos de produtos.
3. Gera um único pacote JSON local contendo o relatório de diagnóstico, o código-base JavaScript e um prompt técnico para completar o extrator.

Também é possível selecionar manualmente **Extrator universal (experimental)** para tentar uma extração heurística de cards com nome e preço.

**Limite importante:** o diagnóstico não consegue garantir sozinho um extrator completo para qualquer site. Conteúdo protegido, APIs privadas, produtos carregados apenas após interação, modais, variantes e paginação específica podem exigir análise adicional e ajustes do código. O JavaScript gerado é uma base para revisão; ele não é executado automaticamente. Envie o JSON/HTML gerado para uma análise técnica e teste o scraper antes de usar em produção.

## Instalação / atualização

1. Extraia o arquivo ZIP para uma pasta permanente e não mova essa pasta depois da instalação, para manter o mesmo ID da extensão e seus dados locais.
2. Abra `chrome://extensions` no Google Chrome.
3. Ative **Modo do desenvolvedor**.
4. Se for instalação nova, clique em **Carregar sem compactação** e selecione a pasta `Ghost-Cardapios-1.3.1` (a pasta que contém `manifest.json`).
5. Para atualizar sem perder dados: pause o Ghost, exporte um backup de suas macros e substitua os arquivos dentro da mesma pasta permanente da instalação antiga (sem criar uma pasta aninhada). Em `chrome://extensions`, clique no ícone de recarregar da extensão e recarregue as abas do site. Não remova a extensão antiga antes de fazer backup; outra pasta/ID tem outro armazenamento. Nunca monitore com duas cópias ativas.
6. Fixe a extensão na barra do Chrome. Abra Demandas, configure seu próprio nome e salve. Em Avançado, confirme o modo e o limite; volte a Demandas para ativar. Teste o Extrator e Macros normalmente.

## Permissões e privacidade

- A permissão de acesso a sites (`<all_urls>`) é necessária porque o extrator precisa analisar e executar scrapers no site de cardápio que o usuário abrir, inclusive sites novos.
- A extração e o diagnóstico são executados localmente no navegador. O relatório não é enviado automaticamente para um servidor Ghosts.
- O envio opcional de imagens para Cloudinary é controlado pela opção da tela de extração; deixe desmarcada para não solicitar esse processamento.
- Configurações, tema e histórico do monitor ficam em `chrome.storage.local`; fechar o navegador não apaga esses dados. Remover a extensão ou instalar uma cópia com outro ID pode criar um armazenamento separado.
- A extensão não solicita nem armazena a senha do CW Engine; utiliza a sessão já autenticada no navegador.

## Validação desta entrega

- Histórico de validação da versão 1.2.0 (manifesto, scripts e extratores):
- `node --check` executado nos scripts JavaScript do monitor, painel e extratores.
- Conferência dos novos controles: mínimo de refresh 5s em HTML, leitura/salvamento do painel e limite no agendador do content script.
- Sintaxe JavaScript validada com `node --check` para scripts principais e novos extratores.
- Arquivos referenciados pelos mapas de extração e pelo manifesto conferidos quanto à existência.
- Conferência dos seletores contra os snapshots fornecidos: FastFood 44 cards, Wabiz 324 itens, AçaíStation 20 produtos e NexApp/Adega do Homi 40 cards. Esses números são contagens dos arquivos anexados, não garantia da quantidade total no site ao vivo.
- DGuests foi implementado com base no script de extração fornecido; não foi anexado um snapshot HTML correspondente para validação de contagem.
- Os extratores foram construídos a partir dos arquivos enviados, mas precisam de teste final em cada site real, pois snapshots HTML não comprovam comportamento em páginas dinâmicas ao vivo.

## Organização

- `popup.html/js/css`: painel Ghosts, temas, abas Demandas/Extrator/Avançado e persistência de preferências.
- `content.js`: monitoramento do CW Engine.
- `background.js`: notificações e integrações de background herdadas.
- `extrator.html/js/css`: interface do extrator.
- `core/`, `scrapers/`, `bridges/`, `runner/`, `src/`: motor e scrapers.
- `scrapers/universal.js`: analisador e tentativa de extração heurística para sites não reconhecidos.

## 1.2.1 — Correções
- Corrigido seletor da versão que interrompia a leitura do armazenamento local.
- Salvamento sem depender de resposta da aba; controles bloqueados até leitura inicial.
- Agendamento antes da verificação, proteção contra ciclos concorrentes e limite por carregamento.
- Opção de 5 itens por página e paleta roxa no extrator (scrapers preservados).
- Atualize na mesma pasta e recarregue a extensão e a fila. Teste com atribuição desligada inicialmente. Chrome pode atrasar timers em abas inativas ou suspensas.

## 1.2.2 — Filtros nativos
Sincroniza checkboxes pelo estado checked e clique nativo, datas por ID e eventos input/change. A URL GET continua sendo usada para aplicar filtros no servidor. Proteção contra redirecionamento repetido. Feriados não contemplados.

## 1.2.4
Atribuição somente de demandas Pendentes e Livres, com revalidação antes do clique. Status individual nunca alterado. O limite de 2 foi posteriormente ajustado para ser por pessoa, contando Pendentes e Em andamento na fila filtrada; a 1.3.1 preserva esse comportamento.

## 1.3.0 — Ghost Macros
Nova aba Macros. Atalhos /, edição, categorias, sugestões e backup JSON compatível com R Wolf. Dados locais persistentes, separados das demandas. Exporte o backup na extensão antiga e importe no Ghost; desative a antiga para evitar expansão duplicada. Recarregue as abas após atualizar.

## DashGhost — portal de desenvolvimento

O portal colaborativo está na pasta [dashghost](./dashghost/README.md), separado da extensão. Ele inclui Bugs & melhorias, notas de versão, notas da equipe e central de arquivos. A extensão continua sendo carregada pela raiz (onde está manifest.json). Relatos são armazenados separadamente, com acesso protegido por código; o repositório contém somente o código.
