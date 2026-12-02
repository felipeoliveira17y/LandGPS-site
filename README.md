# LandGPS

Painel web para entrar com a conta do LandGPS, consultar os levantamentos enviados pelo Android e revisar área, perímetro, mapa e altitude por vértice. A sincronização com a conta usa o Pro já existente no app. Também é possível abrir e exportar backups JSON e, no Pro, consultar o histórico e exportar CSV, KML, GeoJSON e o memorial para impressão em PDF.

## Publicar na Vercel

1. Importe o repositório `LandGPS-site` na Vercel. Mantenha a raiz do repositório. O `vercel.json` define o build, a pasta pública `dist`, as funções Node.js e os cabeçalhos.
2. Configure estas variáveis nas configurações do projeto:

   | Variável | Valor |
   | --- | --- |
   | `SUPABASE_URL` | `https://tfuiwogiwbvqxfqktnwe.supabase.co`, o projeto usado pelo app. |
   | `SUPABASE_PUBLISHABLE_KEY` | A chave do projeto que começa com `sb_publishable_`. |
   | `SESSION_SECRET` | Um segredo aleatório de 32 bytes em Base64URL. Gere com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` e insira diretamente na Vercel. |
   | `APP_ORIGIN` | A origem HTTPS do domínio principal, sem barra no fim. A Vercel também pode fornecer essa origem por meio de suas variáveis de sistema. Configure uma origem própria para Preview somente se ela corresponder ao endereço usado nesse ambiente. |

3. No Supabase, confirme que `public.survey_revisions` está com RLS ativa, que a política de leitura compara `owner_id` com `auth.uid()` e que o RPC `public.has_active_pro()` está instalado. A migration incluída serve como referência do contrato do Android. Se a tabela já existir, confira as políticas atuais no painel em vez de aplicar a migration de criação pela segunda vez. Para um projeto Supabase novo, aplique primeiro as migrations de assinatura do repositório Android.
4. Em **Authentication → URL Configuration** do Supabase, adicione a URL exata do painel com a barra final à lista de redirecionamento. Para recuperação pelo navegador, o template **Reset password** deve enviar o link de confirmação do Supabase, `{{ .ConfirmationURL }}`. Se já usa um template personalizado, confira o efeito de qualquer alteração no Android antes de publicar.
5. Faça o deploy. Depois, teste com contas de homologação. Entre com duas contas, sincronize projetos distintos e confira que cada uma vê apenas seus dados. Teste também o logout, um acesso sem sessão, o plano Free e o recebimento do link de recuperação.

O plano Hobby da Vercel é gratuito para uso pessoal e não comercial. Se o painel for oferecido a clientes do LandGPS Pro, use um plano ou provedor que permita esse uso. [Vercel Hobby](https://vercel.com/docs/plans/hobby)

As variáveis ficam no servidor. Use um segredo de sessão diferente em cada ambiente. A rotação do segredo encerra as sessões web existentes. A sessão web dura até 30 minutos e pede um novo login ao expirar. O painel consulta os dados da nuvem sob demanda. A coleta e o envio original de levantamentos continuam no Android.

## Desenvolvimento

Use Node.js 24. Copie `.env.example` para `.env.local` e preencha os valores.

```sh
npm ci
npm test
npm audit --omit=dev
npm run build
npm run dev
```

O servidor local abre em `http://127.0.0.1:4173` e serve as mesmas funções usadas na Vercel. Para testar recuperação local com o provedor real, autorize também esse endereço no Supabase. O projeto de testes usa respostas simuladas e não envia e-mails nem altera contas reais.

Veja o [registro da auditoria](SECURITY.md) para os controles revisados, a cobertura dos testes e as verificações de produção.
