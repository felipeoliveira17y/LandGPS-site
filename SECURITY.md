# Auditoria de segurança do painel

A revisão cobre os arquivos públicos, as funções Vercel, a integração Supabase, os dados de backup e a cadeia de dependências. A referência é o [OWASP Top 10:2025](https://top10.owasp.org/2025/pt-BR/0x00_2025-Introduction/).

| Categoria | Controles revisados |
| --- | --- |
| A01 · Controle de acesso | Cada consulta privada valida a sessão no Supabase Auth. A consulta usa o JWT do usuário, filtro explícito por proprietário e a política RLS do banco. Sincronização e histórico verificam a assinatura no servidor. A página inicial pública carrega somente a interface. |
| A02 · Configuração | CSP restringe scripts e requisições à própria origem e permite imagens de mapas apenas dos provedores usados. HSTS, proteção contra enquadramento, `nosniff` e política de permissões são configurados na Vercel. Respostas de API têm `private, no-store`. |
| A03 · Cadeia de suprimentos | Leaflet é a única dependência npm de produção. A versão e a integridade do pacote ficam no lockfile. A Vercel instala com `npm ci`. Scripts do painel e do Leaflet são servidos pela própria aplicação. |
| A04 · Criptografia | Senhas são encaminhadas via HTTPS para o Supabase Auth. A aplicação não armazena senhas. O cookie guarda o token de acesso criptografado e autenticado com AES-256-GCM e usa prefixo `__Host-`, `Secure`, `HttpOnly` e `SameSite=Strict` em produção. Os tokens de renovação ficam fora do painel. |
| A05 · Injeções | O servidor aceita apenas campos e tamanhos esperados. IDs e paginação são validados antes de construir os filtros para o PostgREST. Dados da conta e de arquivos entram no DOM por APIs de texto e nós. O CSV trata células interpretáveis como fórmula, e o KML escapa XML. Nenhuma entrada de usuário é executada pelo shell. |
| A06 · Projeto seguro | Mutações exigem origem HTTPS configurada e requisições JSON quando há corpo. A saída HTTP usa o host Supabase preconfigurado, rotas conhecidas, redirecionamentos desativados e limites de tempo e tamanho. Backups são processados no navegador. |
| A07 · Autenticação | Sessões expiram em até 30 minutos e são verificadas no provedor. A recuperação usa PKCE e cookies separados da sessão do painel. O Supabase Auth aplica seus limites de autenticação. A resposta de recuperação evita confirmar se um e-mail existe. |
| A08 · Integridade | Cookies são autenticados e atrelados à finalidade. Revisões são lidas pelo contrato do Android, com validação de coordenadas e do formato de importação. A referência de schema preserva o mecanismo de revisões do aplicativo. |
| A09 · Registro e alerta | Falhas operacionais e bloqueios do provedor produzem eventos com nome fixo. Senhas, chaves, tokens, coordenadas e respostas internas do provedor ficam fora dos logs da aplicação. |
| A10 · Exceções | Erros têm mensagens públicas limitadas. Falha ao validar conta ou plano bloqueia consultas privadas. Chamadas ao provedor, corpos de requisição e páginas de revisão têm limites. |

## Validação

Os testes automatizados cobrem o contrato de login e logout, cookie protegido, sessão rejeitada, filtro por conta, plano Free sem acesso à consulta, histórico validado, controles de origem e corpo, erros genéricos, PKCE, exportações e cabeçalhos. Eles simulam as respostas do Supabase. A configuração e as políticas efetivas do projeto hospedado exigem a verificação indicada no README com contas de homologação.

Em produção, monitore os eventos `landgps_request_failed` e `landgps_auth_throttled`. Os limites do Supabase Auth são aplicados ao tráfego do servidor intermediário. Se o painel precisar de limitação por visitante no primeiro salto, configure uma regra de taxa para as mutações de autenticação no Firewall da Vercel. Nenhuma chave de serviço do Supabase é necessária para o painel. [Limites do Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits) · [Firewall da Vercel](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)
