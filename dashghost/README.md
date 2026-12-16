# DashGhost — v0.1.0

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
