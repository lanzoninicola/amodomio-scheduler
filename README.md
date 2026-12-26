# Scheduler — MVP

Aplicação independente (repositório próprio): React/Vite, Tailwind, Select shadcn/ui/Radix, Express, Prisma 6 e SQLite. Usa um processo e uma réplica, sem dependências da aplicação principal. Identificadores e migrations existentes foram preservados.

## Desenvolvimento local

```bash
source ~/.nvm/nvm.sh >/dev/null 2>&1
nvm use
npm ci
cp .env.example .env
# Preencha ADMIN_PASSWORD e ENCRYPTION_KEY antes de iniciar.
npm run db:generate
npm run db:deploy
npm run dev
```

Use Node 22 (a versão validada está em `.nvmrc`). Frontend: http://localhost:5173; API: porta 7433. A chave deve conter 64 caracteres hexadecimais (`openssl rand -hex 32`). A senha inicial precisa ter pelo menos 12 caracteres e é aplicada somente ao criar o administrador. As alterações posteriores de senha devem ser feitas na interface.

`DATABASE_URL=file:./scheduler.db` é relativo a `prisma/`. O comando `db:deploy` cria o diretório/arquivo SQLite se necessário e aplica migrations versionadas de forma idempotente. O arquivo novo é criado com permissão 0600. Não use o banco ou as variáveis da aplicação principal.

```bash
npm test
npm run build
npm start
```

O build compila frontend e backend com Vite/esbuild, sem executar typecheck. O comando separado `npm run typecheck` permanece disponível, mas não foi concluído nem repetido nesta revisão, conforme orientação do usuário. Não há lint integrado neste MVP.

Para servir o build localmente, ajuste `PUBLIC_ORIGIN=http://localhost:7433` no `.env`. O frontend compilado é servido pelo Express. Não exponha o servidor Vite publicamente.

## Acesso sem senha pelo WhatsApp

O login com usuário e senha continua disponível. Para habilitar a segunda opção, configure no **servidor do Scheduler**:

```dotenv
AMODOMIO_WHATSAPP_URL=https://www.amodomio.com.br/api/messages/text
AMODOMIO_API_KEY=
SCHEDULER_AUTH_WHATSAPP_PHONE=
```

Preencha `AMODOMIO_API_KEY` com a chave autorizada da API do Amodomio (o mesmo valor usado lá como `VITE_REST_API_SECRET_KEY`), sem prefixo `VITE_` no Scheduler. Preencha `SCHEDULER_AUTH_WHATSAPP_PHONE` somente com o número previamente verificado/autorizado, incluindo DDI e DDD, apenas dígitos. Não há número padrão: sem chave ou sem número, a opção fica desativada. A configuração é lida ao iniciar o processo; reinicie após alterá-la.

O backend faz `POST` com `x-api-key` e JSON `{ "phone": "...", "message": "Seu código de acesso ao Scheduler é: ..." }`. O número vem exclusivamente da configuração; o navegador não escolhe destinatário nem recebe a chave, o código, o telefone completo ou a URL de rastreio na resposta HTTP. O Scheduler não seleciona o provedor de WhatsApp: usa a API do Amodomio, que mantém essa escolha nas próprias configurações.

HTTP 202 significa **solicitação aceita**, sem confirmação de entrega. Quando o Amodomio fornece `trackingId` e `statusUrl`, o backend mantém o rastreio em memória e consulta a URL com o mesmo `x-api-key`. A URL deve pertencer à mesma origem configurada; redirecionamentos não são seguidos. A interface consulta a cada 10 segundos enquanto o código está válido. Somente estados explícitos `delivered`/`read` confirmam entrega; `sent` ainda não confirma. Estados desconhecidos ou falhas de consulta deixam a entrega sem confirmação e não impedem o uso de um código recebido. A interpretação do rastreio usa o campo JSON `status`; outros formatos permanecem sem confirmação.

O código tem seis dígitos, expira em cinco minutos, aceita no máximo cinco tentativas e só pode ser usado uma vez, no mesmo navegador que o solicitou (cookie HttpOnly/SameSite=Strict). Existe um único código ativo para o administrador configurado; reenviar invalida o anterior. Há intervalo global de 60 segundos entre solicitações, inclusive após falha do provedor, além dos limites por IP: cinco solicitações e quinze verificações por quinze minutos. O rastreio tem cache de cinco segundos e limite de vinte consultas por minuto por IP. Os limites por IP dependem da configuração correta de `TRUST_PROXY`.

Códigos são mantidos somente como hashes em memória, vinculados a um token aleatório; reiniciar a única réplica invalida códigos pendentes e reinicia os limites em memória. A troca de senha revoga sessões e o código pendente. O login por código cria a mesma sessão persistente de sete dias usada pelo login com senha. Nenhuma tabela ou formato de criptografia é alterado. Falhas do provedor retornam mensagens genéricas, sem registrar corpo, chave, telefone ou código nos logs. Use HTTPS na origem pública para proteger os cookies.

Os testes usam somente SQLite temporário e uma API HTTP local simulada. A entrega real depende da configuração e da validação com o número autorizado.

## Docker e Dokploy

```bash
docker compose up --build
```

O Compose usa `.env`, publica somente `127.0.0.1:7433` e mantém o banco em volume nomeado. O container roda como UID 1000, aplica migrations antes de iniciar o HTTP e atende em `0.0.0.0:7433`. `/ready` consulta o banco; `/health` verifica o HTTP. A imagem usa build multi-stage e `npm ci` com lockfile obrigatório.

| Campo | Valor |
|---|---|
| Provider | GitHub |
| Repository | amodomio-scheduler |
| Branch | Branch de produção existente |
| Build Path | `/` |
| Build Type | Dockerfile |
| Dockerfile Path | `Dockerfile` |
| Docker Context Path | `.` |
| Container Port | `7433` |
| Volume Mount | `/data`, gravável pelo UID 1000 |
| Domain | `cron.amodomio.com.br` |
| HTTPS | Let's Encrypt |
| Autodeploy | Desativado inicialmente |
| Watch Paths | `**` |

No Dokploy, defina `NODE_ENV=production`, `DATABASE_URL=file:/data/scheduler.db`, `PUBLIC_ORIGIN=https://cron.amodomio.com.br` e `TRUST_PROXY=1` quando houver exatamente um proxy confiável. Bloqueie acesso direto à porta do container. O padrão `TRUST_PROXY=0` evita confiar em headers enviados diretamente por clientes. Em produção, origens externas precisam usar HTTPS; HTTP é permitido para testes em localhost. Cookies são HttpOnly, SameSite=Strict e Secure quando a origem usa HTTPS.

Não reutilize o volume Cronbase. Preserve o banco e a chave de criptografia em backup seguro; perder ou trocar a chave torna as tarefas ilegíveis. Backups SQLite devem ser consistentes: pare a aplicação ou use ferramenta de backup SQLite. Não copie somente o arquivo de um banco ativo. Para bind mount, prepare a pasta com proprietário UID 1000; o processo não root não corrige permissões do host.

Depois da validação no ambiente de destino, habilite Autodeploy com Watch Paths `**`. Nenhum workflow ou deploy principal é alterado pelo Scheduler.

## Comportamento e segurança

- Intervalo, cron com cinco campos ou execução única; polling de 1 segundo e fuso por tarefa. A UI oferece presets de dia, semana e mês e preview das próximas cinco datas. Datas únicas usam ISO 8601 com offset explícito.
- Reinicialização descarta horários perdidos e marca tentativas em andamento como interrompidas. Tarefas únicas são pausadas quando disparadas ou quando a data foi perdida; não são executadas retroativamente. Ativar uma tarefa única exige uma data futura.
- Retry em memória, histórico por tentativa e bloqueio de sobreposição por tarefa. Execução manual funciona em tarefas pausadas. Pausar impede novos agendamentos, sem cancelar uma tentativa já iniciada. Retry pendente não é retomado após reinício. Não há garantia de execução exatamente uma vez em caso de crash: prefira endpoints idempotentes.
- Configuração HTTP e respostas são criptografadas com AES-256-GCM, preservando o formato e a chave existentes. Senhas usam scrypt e sessões persistentes armazenam somente o hash do token aleatório. Trocar senha revoga todas as sessões.
- O editor oferece Mostrar/Ocultar valores. Headers salvos são revelados somente sob demanda por sessão autenticada em `POST /api/jobs/:id/headers/reveal`, com validação de Origin e sem cache. Listagens e edições retornam valores protegidos como `••••••••`. Manter esse marcador preserva o valor; digitar outro substitui. Duplicação ocorre no servidor para preservar credenciais sem expô-las. Parâmetros protegidos de URL precisam ser informados novamente se o destino mudar.
- A última execução com falha oferece o botão Detalhes do erro diretamente na lista de tarefas, com status, HTTP, duração e resposta. O histórico resumido não inclui body. A resposta é carregada sob demanda em `/api/history/:id`, com mascaramento de valores conhecidos da requisição e campos sensíveis comuns. Respostas novas são mascaradas antes da criptografia e limitadas a 16 KiB. Esse filtro não identifica todos os possíveis segredos em texto arbitrário; mantenha o acesso administrativo restrito.
- API administrativa exige sessão. Mutações exigem `Origin` exatamente igual a `PUBLIC_ORIGIN` (sem barra final). Login tem rate limiting; não há execução de shell ou scripts. Respostas e configurações não são registradas nos logs.
- SSRF: somente HTTP(S), sem credenciais na URL, endereços públicos por padrão, DNS validado e conexão fixada ao IP validado. `ALLOW_PRIVATE_HOSTS` aceita apenas hosts internos exatos separados por vírgula. Metadados cloud e endereços reservados permanecem bloqueados mesmo com allowlist. Redirecionamentos são revalidados e restritos à mesma origem.
- Retenção, fuso padrão e allowlist são configurados por ambiente; veja `.env.example`.

## Validação desta revisão

Testes automatizados usam SQLite temporário e HTTP local, sem serviços externos: autenticação/CSRF, validação HTTP, mascaramento/criptografia, CRUD/duplicação/pausa, execução manual/agendada, retry, timeout, concorrência, SSRF/redirecionamentos, tamanho de resposta, mudança de fuso/DST, recuperação após SIGKILL/SIGTERM e retenção.

A auditoria reduziu os alertas de dependências diretas. Permanecem quatro classificações altas relacionadas ao Prisma CLI 6 (`prisma`, `@prisma/config`, `deepmerge-ts` e `effect`). O npm sugere atualização principal do Prisma; ela não foi forçada nem substituída por overrides incompatíveis. Avalie essa atualização antes da produção. Não se trata de quatro vulnerabilidades independentes: o relatório também conta os pacotes que propagam as dependências afetadas.

O Docker Compose foi validado estaticamente com o arquivo de exemplo. O build/smoke test da imagem depende de Docker daemon disponível; não declare o container validado somente pelo build local.

## Escopo preservado

Continuam fora deste MVP: importação/exportação, teste HTTP pré-cadastro, múltiplos horários, edição visual reversível de cron, filtros avançados, headers de resposta e ajustes de retenção pela UI. Não foram implementados recursos adicionais nesta revisão.

## Alertas de falha por WhatsApp

Em **Configurações → Alertas de falha por WhatsApp**, informe um número autorizado com DDI e DDD (somente dígitos), ative os avisos e clique em **Salvar alertas**. O número é independente daquele usado no login por WhatsApp. A chave `AMODOMIO_API_KEY` e a URL `AMODOMIO_WHATSAPP_URL` continuam somente no servidor; a interface indica quando falta a chave.

O Scheduler solicita um aviso por execução manual ou agendada que termina com erro HTTP, timeout ou falha de conexão após esgotar as retentativas. Sucesso, inclusive após retry, execuções ignoradas e interrupções não enviam avisos. A mensagem contém identificadores da tarefa/execução, resultado, número de tentativas e código HTTP quando disponível; consulte nome e detalhes no histórico. Não inclui URL, headers, body ou resposta HTTP. Falhar ao enviar o aviso não altera o resultado do job; um erro genérico é registrado sem dados do provedor.

As configurações ficam criptografadas com a `ENCRYPTION_KEY` existente no arquivo `<caminho-do-banco>.notifications`, junto ao SQLite no mesmo volume persistente (no Docker: `/data/scheduler.db.notifications`). Inclua esse arquivo nos backups e preserve a chave. Não há alteração do esquema SQLite. Novas instalações começam com avisos desativados.

O envio usa a API HTTP do Amodomio com timeout de 10 segundos e sem redirecionamentos. HTTP `202` significa solicitação aceita, sem confirmação de entrega. Não há fila persistente nem reenvio automático de alertas; reinício/crash pode perder um aviso pendente.
