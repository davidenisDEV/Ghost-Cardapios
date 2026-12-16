# Ghosts — Ghost Cardápios 1.4.0

Extensão Chrome Manifest V3 com quatro módulos: **monitoramento de demandas do CW Engine**, **extração de cardápios**, **macros de atendimento** e **Ghost Fotos**.

## 1.4.0 — Ghost Fotos

Abra a aba **Fotos** no Ghost para abrir o conversor em uma nova aba. Escolha o local de destino (ou use Downloads/Ghost-Fotos), o nome da nova pasta e o formato dos arquivos que precisam de conversão. Então arraste um RAR ou selecione o arquivo. Desmarque a conversão automática caso queira alterar as opções após selecionar o RAR.

- PNG e JPEG/JPG identificados pela assinatura do arquivo são copiados byte por byte, sem recodificação; JPG vira .jpeg. O formato selecionado vale somente para as demais imagens.
- WebP, AVIF, GIF, BMP, ICO e TIFF podem ser convertidos para PNG ou JPEG; GIF/TIFF usam o primeiro quadro/página. Para JPEG, transparência recebe fundo branco. A qualidade é configurável.
- Selecione a pasta onde será criada a nova subpasta pelo seletor nativo do Chrome. Caso indisponível, a extensão salva os arquivos individualmente em uma pasta exclusiva dentro de Downloads/Ghost-Fotos (sem criar ZIP ou RAR). Configurações do navegador podem solicitar confirmação de downloads.
- Subpastas do RAR são reunidas em uma só pasta; nomes duplicados recebem sufixos e arquivos existentes não são substituídos.
- Senha opcional, RAR único até 200 MB e 3.000 entradas, até 700 MB descompactados, 64 MB por imagem e limite de 60 megapixels para conversões. RAR multipartes, HEIC/RAW e outros formatos não reconhecidos não são convertidos. Detalhes de falhas aparecem na tela; em corrupção do arquivo, a extração pode parar e preservar resultados parciais.
- O decodificador local não envia fotos ao servidor. As preferências de qualidade, formato e automação são salvas localmente; o acesso a uma pasta precisa ser concedido pelo usuário a cada nova aba.
- Módulos Demandas (somente alertas), Extrator e Macros permanecem disponíveis.

## 1.3.2 — Monitoramento somente com alertas

Alteração solicitada para manter as mesmas regras de distribuição para toda a equipe.

- Removidos do código os fluxos de atribuição automática individual, distribuição em rodízio, limites por responsável e pesquisa de colaboradores.
- A versão não clica em **ME ATRIBUIR**, não abre o seletor de responsáveis e não altera o status ou responsável de uma demanda. Configurações antigas de autoatribuição são desativadas e ignoradas; não existe opção para reativá-las.
- A notificação identifica novos cardápios com status **Pendente** e responsável **Livre**. Clique no alerta para voltar à aba original da fila, quando ela ainda estiver aberta, e atribua a demanda manualmente no CW Engine.
- Na primeira verificação de uma nova instalação, os IDs existentes formam a referência inicial; nos ciclos seguintes, apenas IDs ainda não vistos geram alerta. IDs recentes e atividade ficam no armazenamento local. Não há notificação repetida para um ID já visto no histórico recente.
- A identificação usa a fila atualmente visível, com os filtros configurados. Demandas fora do período, páginas não carregadas ou abas suspensas pelo Chrome podem não ser detectadas imediatamente.
- Notificações do Windows e alerta sonoro têm controles independentes; o áudio depende das políticas do navegador.
- Preferências de recarga, filtros, tema, histórico, Extrator e Macros preservadas. Perfil, lista de responsáveis e limite de atribuição não são mais usados.
- Testes simulados cobrem migração de configurações antigas, ausência de ações de atribuição, alertas, deduplicação, intervalo de 5 segundos, clique na notificação e persistência do painel. A fila autenticada real do CW Engine não foi usada neste teste.

## Módulo Demandas (CW Engine)

- Monitoramento com refresh completo da página em intervalo configurável (5 a 300 segundos; padrão 30). O valor de 5 segundos é aceito pelo painel e pelo agendador do content script.
- O refresh usa `window.location.reload()` e mantém a query string, preservando os filtros já selecionados.
- Interações manuais recentes, inclusive um clique para assumir uma demanda, recebem breve adiamento de recarga (até 12 segundos após o horário previsto). Se estiver editando ou realizando uma operação prolongada, pause o monitoramento.
- Ao retornar à fila, reaplica os filtros configurados quando necessário.
- Período: hoje até o próximo dia útil (segunda a sexta; feriados não contemplados).
- Status: `to_start` (Pendente) e `in_production` (Em andamento). Em andamento e demandas já atribuídas não geram alertas de novas demandas livres.
- Tema claro/escuro, histórico local, notificações e preferências persistidas em `chrome.storage.local`. Mantendo a mesma pasta/ID da extensão, os dados continuam disponíveis após fechar o navegador.
- A aba **Avançado** mostra as regras de monitoramento e o último salvamento. O botão ME ATRIBUIR do sistema só é acionado pelo usuário.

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
4. Se for instalação nova, clique em **Carregar sem compactação** e selecione a pasta `Ghost-Cardapios-1.4.0` (a pasta que contém `manifest.json`).
5. Para atualizar sem perder dados: pause o Ghost, exporte um backup de suas macros e substitua os arquivos dentro da mesma pasta permanente da instalação antiga (sem criar uma pasta aninhada). Em `chrome://extensions`, clique no ícone de recarregar da extensão e recarregue as abas do site. Não remova a extensão antiga antes de fazer backup; outra pasta/ID tem outro armazenamento. Nunca monitore com duas cópias ativas.
6. Fixe a extensão na barra do Chrome. Abra Demandas, mantenha o intervalo/filtros desejados e ative o monitoramento de alertas. Assuma cardápios exclusivamente pelo botão nativo do CW Engine. Teste o Extrator e Macros normalmente.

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
- Atualize na mesma pasta e recarregue a extensão e a fila. A atribuição automática foi removida na versão 1.3.2. Chrome pode atrasar timers em abas inativas ou suspensas.

## 1.2.2 — Filtros nativos
Sincroniza checkboxes pelo estado checked e clique nativo, datas por ID e eventos input/change. A URL GET continua sendo usada para aplicar filtros no servidor. Proteção contra redirecionamento repetido. Feriados não contemplados.

## Histórico até 1.3.1
As versões anteriores tinham atribuição automática com limite e perfis individuais/equipe. Essa funcionalidade foi descontinuada e removida na 1.3.2.

## 1.3.0 — Ghost Macros
Nova aba Macros. Atalhos /, edição, categorias, sugestões e backup JSON compatível com R Wolf. Dados locais persistentes, separados das demandas. Exporte o backup na extensão antiga e importe no Ghost; desative a antiga para evitar expansão duplicada. Recarregue as abas após atualizar.

## DashGhost — portal de desenvolvimento

O portal colaborativo está na pasta [dashghost](./dashghost/README.md), separado da extensão. Ele inclui Bugs & melhorias, notas de versão, notas da equipe e central de arquivos. A extensão continua sendo carregada pela raiz (onde está manifest.json). Relatos são armazenados separadamente, com acesso protegido por código; o repositório contém somente o código.
