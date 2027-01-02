# EMBER Business — ligar Shopify e WooCommerce

## Preparar a chave de encriptação no Render

Antes de ligar qualquer loja, cria uma chave aleatória de 32 bytes:

```bash
openssl rand -hex 32
```

No serviço Render da EMBER, adiciona a variável de ambiente:

- **Name:** `EMBER_INTEGRATION_ENCRYPTION_KEY`
- **Value:** o resultado do comando acima (64 caracteres hexadecimais)

Guarda a chave num gestor de palavras-passe. Não a publiques no GitHub, não a envies no chat e não a alteres depois de ligares lojas: sem a chave original, os tokens guardados deixam de poder ser decifrados. O valor é usado apenas no servidor com AES-256-GCM.

## Shopify

1. No Shopify Admin, abre **Settings → Apps and sales channels → Develop apps**.
2. Cria uma aplicação personalizada para a loja e configura o acesso Admin API.
3. Dá à aplicação o âmbito de leitura de encomendas (**read_orders**). Para aceder a encomendas com mais de 60 dias, pede também **read_all_orders**, sujeito à aprovação/permissões da Shopify.
4. Instala a aplicação e copia o respetivo Admin API access token.
5. Na EMBER, abre **Settings → Lojas e integrações → Shopify**.
6. Introduz o domínio `nome-da-loja.myshopify.com` e o token. A EMBER testa a ligação antes de guardar.

A integração usa a Shopify Admin GraphQL API. Só importa encomendas com estado financeiro pago.

## WooCommerce

1. No WordPress, abre **WooCommerce → Settings → Advanced → REST API**.
2. Cria uma chave com permissões **Read**.
3. Copia o Consumer Key e o Consumer Secret.
4. Na EMBER, escolhe WooCommerce, introduz o endereço HTTPS da loja e as duas chaves.
5. A EMBER testa o acesso à REST API antes de guardar.

A integração importa encomendas nos estados `processing` e `completed`.

## Sincronização e limites

- A sincronização é iniciada manualmente na EMBER; não há sincronização automática em segundo plano nesta versão.
- São importadas até 500 encomendas recentes por execução.
- A sincronização substitui o conjunto de vendas CSV atual do workspace quando encontra encomendas elegíveis.
- Se a loja não devolver encomendas elegíveis, o conjunto anterior é preservado.
- As encomendas são isoladas por workspace. Apenas proprietários e administradores podem ligar, desligar ou sincronizar lojas.
- A EMBER não altera produtos, preços, descontos, pagamentos ou encomendas na loja.
- Desligar uma integração remove as credenciais cifradas, mas mantém os dados que já foram importados.

## Segurança

Os tokens/chaves são cifrados no servidor com AES-256-GCM e nunca são enviados de volta ao browser. As ligações exigem HTTPS; redirecionamentos externos são bloqueados; os pedidos têm timeout; e as rotas são autenticadas e limitadas ao workspace ativo.
