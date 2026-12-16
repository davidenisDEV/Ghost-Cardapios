# DashGhost — v0.2.0

Portal interno de avaliação do projeto Ghosts. Frontend responsivo com tema claro/escuro; API Node.js; dados compartilhados no Vercel Blob privado, com escrita condicional por ETag para evitar sobrescrever alterações concorrentes.

## Recursos
- Visão geral com contagens reais e atividade recente.
- Relatos de bug, melhoria ou informação, módulo, versão, prioridade, descrição e reprodução. Alteração de status com histórico e comentários.
- Notas da equipe e histórico de versões. Administrador pode publicar notas de lançamento e cadastrar/retirar referências de download.
- Central de arquivos: referências HTTPS com origem, compatibilidade, hash SHA-256 opcional e confirmação de revisão. POS-58 e POS-80: o instalador fornecido POS Printer Driver Setup V7.11.exe foi registrado como recebido, mas não publicado. A checagem estática encontrou o SHA-1 Authenticode calculado divergente do digest incorporado na assinatura; a compatibilidade e a cadeia de confiança ainda não foram verificadas. SHA-256 do arquivo recebido: d33c2368e8b95f75b1bc3a8dcd35997082fc62757242d1f639c482696629c069. Não executar ou redistribuir antes de confirmar a origem e assinatura em ambiente seguro. Nenhum driver binário foi hospedado nesta versão.
- Sem coleta automática de dados da extensão. Não registre tokens, senhas, dados de clientes, capturas identificáveis ou informações confidenciais.

## Controle de acesso
- Código compartilhado da equipe + nome declarado pelo usuário; código separado para administrador. Não é identidade individual verificada. Compartilhe apenas o código de membro.
- Sessão assinada, HttpOnly, Secure, SameSite=Strict, validade de 12 horas. API verifica autorização e origem da mutação; dados do workspace não entram no GitHub público.
- Rotacione o segredo de sessão junto com o código para revogar sessões existentes. Para uso operacional, adote identidade individual, política de retenção, backup e monitoramento/rate limiting adequados. A versão inicial limita o volume de registros e não tem importação automática de logs.
- A página de login pode ser pública, mas o conteúdo compartilhado exige o código. O GitHub contém apenas o código, nunca os segredos ou relatos.

## Avaliar localmente
Requer Node.js 22+. Na pasta `dashghost` execute `npm test` e `npm run dev`. Abra http://127.0.0.1:3000. Códigos **exclusivamente locais**, públicos no código de avaliação: `local-equipe-teste-2026` e `local-admin-teste-2026`. O servidor de avaliação escuta somente no loopback e armazena em memória; reiniciar apaga os testes. Não utilize esse servidor ou os códigos locais em produção.

## Configuração para hospedagem
1. Importe o repositório na Vercel com Root Directory `dashghost` e framework Other (vercel.json configura `public`). Selecione plano/hospedagem compatível com a finalidade: Hobby é pessoal e não comercial.
2. Conecte um Blob store privado dedicado; nunca use um bucket público para relatos.
3. Crie `GHOST_TEAM_CODE` e `GHOST_ADMIN_CODE` diferentes e aleatórios (mínimo 16 caracteres; recomenda-se 24+), além de `GHOST_SESSION_SECRET` (mínimo 32 caracteres). Use variáveis sensíveis de ambiente; não coloque em arquivos frontend, commits ou mensagens de equipe.
4. Redeploy após configurar. Teste login, persistência em dois navegadores, permissão de administrador, verificação de acesso sem sessão e concorrência antes de uso.
5. Na central, cadastre somente links autorizados pelo administrador. Um link revisado por humano não equivale a análise antimalware; valide assinatura, hash e fabricante antes de distribuir binários.

## Testes
`npm test`: regras de domínio, CRUD colaborativo, papéis, links e sessão. A integração de armazenamento e autenticação na hospedagem deve passar por smoke test antes do uso profissional.


## v0.2.0 — Histórico de acesso, exclusão e prints
- Cada login bem-sucedido cria um registro privado (nome informado, perfil, data/hora, ID). Nenhuma senha, endereço IP ou código de acesso é armazenado. A data/hora exibida é America/Fortaleza. Refresh de uma sessão existente não é novo login.
- Administrador: histórico de acessos paginado, status de sincronização e abertura do Google Sheets; somente o servidor autoriza a leitura. O nome é autodeclarado, não identidade verificada.
- Administrador pode excluir um relato com confirmação; comentários e referências aos prints são removidos junto, e os Blobs associados são apagados em seguida. Se a limpeza falhar, os prints já não ficam acessíveis pela API.
- Envie até 3 prints no novo relato, carregando arquivos ou colando Ctrl+V. O navegador reduz para JPEG (até 700 KB por imagem, dimensão inicial máxima de 1920 px); o servidor valida tamanho e formato, armazena em Blob privado e entrega exclusivamente mediante sessão e associação a um relato existente. Não inclua dados pessoais de clientes, senhas ou tokens.
- Relatos da versão anterior permanecem compatíveis, inclusive sem anexos.

### Ativar integração Google Sheets
Destino fixo: [Ghost Data — Acessos](https://docs.google.com/spreadsheets/d/1P2ULhW2m5UK01fuDPrQZDsVqqZOiEj0DBqTIBqzyzKk/edit#gid=60012026), cabeçalho `Data | Hora (Fortaleza) | Nome informado | Perfil | ID do acesso`.
1. No Google Cloud, habilite Google Sheets API em um projeto seu. Crie uma conta de serviço dedicada à DashGhost (sem permissões amplas de IAM, não habilite delegação de domínio).
2. Na planilha Ghost Data, compartilhe **somente esta planilha** como Editor com o endereço `client_email` da conta de serviço. Mantenha o acesso geral restrito.
3. Crie uma chave JSON para essa conta. Na Vercel (projeto dashghost → Settings → Environment Variables), adicione `GHOST_GOOGLE_SERVICE_ACCOUNT_JSON` como Secret de Production, com o conteúdo completo do JSON. Não envie o JSON por chat nem publique em repositório.
4. Faça redeploy de produção. A API utiliza OAuth 2.0 server-to-server e escreve as células com RAW (sem interpretar nomes como fórmulas). Cada novo login é gravado primeiro em Blob. Se a planilha estiver indisponível ou a variável ausente, o acesso continua registrado e marcado pendente.
5. Na DashGhost, entre como administrador, abra Histórico de acessos e clique em Sincronizar pendentes nas páginas que contêm registros não enviados. A sincronização verifica o ID já presente na planilha antes de fazer append; não execute o reenvio em duas sessões simultaneamente. Não compartilhe a planilha com membros da equipe se não deseja que vejam os acessos.
6. Confirme que uma nova linha aparece após um login e que não há registros duplicados. Para revogar o acesso do serviço, remova sua permissão na planilha e rotacione/revogue a chave.

O armazenamento privado é obrigatório para gravar o acesso e permitir o login. A integração externa é opcional até configurar as credenciais: os dados não são descartados.
