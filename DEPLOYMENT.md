# EMBER Business — preparação para produção

Este documento descreve os requisitos para publicar a aplicação com segurança. A existência de um build bem-sucedido não significa, por si só, que o serviço esteja pronto para receber dados reais de clientes.

## Estado atual e limite importante

- O servidor usa o armazenamento persistente em ficheiro `data/ember-store.json` e a pasta `data/uploads/`.
- **Antes de utilizar dados reais de clientes, o alojamento tem de garantir disco persistente, backups testados e uma única instância de escrita.** Não executar várias réplicas com o armazenamento JSON atual.
- Para escalar horizontalmente ou operar com garantias de produção, migrar primeiro utilizadores, sessões, workspaces, vendas, automações e metadados de uploads para PostgreSQL e storage de objetos.
- A recuperação de palavra-passe por email só fica ativa quando o fornecedor Resend está configurado.
- As automações semanais correm no processo da aplicação; não são um serviço de jobs distribuído e deixam de executar enquanto o servidor estiver parado.

## Comandos de validação

Executar no ambiente de CI ou antes de cada publicação:

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

O comando `bun run build` gera o cliente em `dist/` e o servidor em `dist-server/server.js`. O arranque de produção é `bun run start` (ou `node dist-server/server.js`).

## Variáveis de ambiente

| Variável | Obrigatória | Finalidade |
| --- | --- | --- |
| `PORT` | Não | Porta HTTP; por omissão, 3000. |
| `APP_URL` | Sim em produção | URL HTTPS pública; também participa na validação de origem WebSocket. |
| `GEMINI_API_KEY` | Para funcionalidades Gemini | Chave de acesso às funcionalidades de IA que a utilizam. |
| `RESEND_API_KEY` | Não | Ativa o envio de emails de recuperação de palavra-passe. |
| `EMAIL_FROM` | Com Resend | Remetente verificado para os emails de recuperação. |
| `ALLOWED_WS_ORIGINS` | Conforme a arquitetura | Origens HTTPS adicionais, separadas por vírgulas. |

Não guardar segredos no repositório, no frontend ou em logs.

## Health checks

- `GET /healthz`: confirma que o processo HTTP responde.
- `GET /readyz`: confirma que o armazenamento está pronto; responde 503 quando está degradado ou em encerramento.

Configurar o health check do alojamento para usar `/readyz`, não apenas a página inicial.

## Checklist antes de publicar

- [ ] Configurar domínio e HTTPS; definir `APP_URL` com o URL final.
- [ ] Configurar armazenamento persistente para `data/` e testar reinício sem perda de dados.
- [ ] Ativar backups automáticos e testar uma restauração.
- [ ] Manter uma única instância enquanto o armazenamento for JSON.
- [ ] Configurar Resend e testar recuperação de palavra-passe, ou informar claramente que não está disponível.
- [ ] Configurar limites de CPU/memória, logs e alertas para falhas de `/readyz`.
- [ ] Executar lint, testes e build no commit exato a publicar.
- [ ] Testar registo, login, logout, importação CSV, isolamento de workspaces e uploads no ambiente publicado.
- [ ] Validar navegação e formulários em iPhone e Android reais, incluindo safe areas e teclado.
- [ ] Fazer um teste de carga antes de aceitar tráfego real.

## Publicação

Não publicar diretamente a partir desta checklist. A publicação deve usar o commit validado, segredos configurados no alojamento e um plano de rollback. Não ligar múltiplas réplicas antes da migração para PostgreSQL e armazenamento de objetos.
