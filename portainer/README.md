# Instalar no Portainer — copiar e colar

Nesta pasta:

| Ficheiro | Para quê |
|---|---|
| [`stack-completo.yml`](stack-completo.yml) | **Tudo de raiz:** site + API + **MySQL + uTorrent + Jackett**, já ligados entre si (os valores vêm de *Environment variables* — cola o [`.env.example`](../.env.example) e muda as passwords). |
| [`stack-env.yml`](stack-env.yml) + [`env.txt`](env.txt) + [`stack-maquina-mysql.yml`](stack-maquina-mysql.yml) + [`stack-maquina-torrents.yml`](stack-maquina-torrents.yml) | **Máquinas diferentes:** site+API numa máquina, MySQL noutra, uTorrent+Jackett noutra — ligados por IP (o `env.txt` já vem preparado para isto). |
| [`stack.yml`](stack.yml) | **Já tens MySQL/uTorrent/Jackett.** Liga-se aos teus e cria a base de dados `movies` no teu MySQL. |
| [`stack-env.yml`](stack-env.yml) + [`env.txt`](env.txt) | O mesmo, mas com os valores em *Environment variables* (Advanced mode → cola o `env.txt`). |
| [`stack-com-mysql-novo.yml`](stack-com-mysql-novo.yml) | Só se **não** tiveres MySQL: traz um contentor MySQL próprio. |
| [`stack-whisper.yml`](stack-whisper.yml) | **Opcional, à parte:** o Whisper para as legendas (melhor com gráfica NVIDIA). Junta-se ao stack que escolheste. |

Escolhe **um** (o `stack-whisper.yml` é um extra, que se põe além desse).

## Stack completo (MySQL + uTorrent + Jackett)

1. Portainer → **Stacks → Add stack** → Web editor → cola o [`stack-completo.yml`](stack-completo.yml).
2. Em **Environment variables → Advanced mode**, cola o [`.env.example`](../.env.example) e muda: `ADMIN_PASS`, `JWT_SECRET`, `MYSQL_ROOT_PASSWORD`, `DB_PASS`, `UTORRENT_PASS`, `DATA_PATH` e `PUID/PGID` (comando `id` no servidor).
3. **Deploy the stack**.
4. Jackett (`http://IP:9117`) → *Add indexer* → escolhe os sites; mete uma password de admin.
5. Admin (`http://IP:8095/admin`) → Definições → uTorrent → **Testar ligação** ✓ → Procurar → descarregar.

Tudo já vem ligado: a API fala com `movies-mysql`, `movies-utorrent` e `movies-jackett` pela rede interna, e a chave do Jackett é lida sozinha. O uTorrent fica em `http://IP:8081/gui`.

## Usar uma rede Docker que já tens (ex. a do Nginx Proxy Manager)

Em vez de mudar a secção `networks:` do ficheiro (que volta ao original a cada atualização), define **uma vez** nas
*Environment variables* do stack:

```
NETWORK_NAME=nome-da-tua-rede
NETWORK_EXTERNAL=true
```

O Portainer guarda estas variáveis, por isso a rede mantém-se em todas as atualizações (*Update the stack* / *Pull and redeploy*).
Sem elas, o stack cria e usa a rede `movies`, como antes.

## 1. Pôr as imagens públicas (só uma vez)

O Portainer descarrega as imagens `ghcr.io/nunesdanielpt/movies-api` e `movies-web`, que o GitHub Actions constrói a cada push.

1. Abre <https://github.com/NunesDanielPT?tab=packages>
2. `movies-api` → **Package settings** → **Change visibility** → **Public**
3. Repete para `movies-web`

## 2. Preparar as pastas no servidor

As pastas dos filmes/séries (e a de downloads do uTorrent) têm de existir no servidor, por exemplo:

```bash
ls /media/earth /media/jupiter
```

## 3. Colar no Portainer

1. Abre [`stack.yml`](stack.yml) → botão **Copy raw file** (ícone de copiar, em cima à direita)
2. Portainer → **Stacks** → **+ Add stack** → nome `movies` → **Web editor** → cola
3. Altera **só** as linhas com ⚠️:
   - passwords (`MUDA-…`) e os dados do teu MySQL (`DB_HOST`, `DB_USER`, `DB_PASS`)
   - dados do uTorrent
   - **pastas dos discos**: em `DISKS` **e** em `volumes` (os dois sítios com o alerta grande)
   - porta do site (por defeito `8095`)
4. **Deploy the stack** e espera ~30 s

## 3b. O teu MySQL

**Faz backup antes:**
```bash
mysqldump -u root -p NOME_DA_BD > backup-$(date +%F).sql
```

No primeiro arranque a API:
1. **Cria a base de dados `DB_NAME`** (por defeito `movies`) no teu MySQL, se ainda não existir;
2. cria lá as tabelas: `media`, `users`, `settings`, `watch_progress`, `my_list`, `requests`, `torrent_meta`.

O utilizador só precisa de acesso a essa base de dados (pode ainda não existir):
```sql
CREATE USER IF NOT EXISTS 'movies'@'%' IDENTIFIED BY 'password-forte';
GRANT ALL ON movies.* TO 'movies'@'%';
FLUSH PRIVILEGES;
```

**Reaproveitar uma tabela de filmes que já tens?** Põe `DB_NAME` = a base de dados onde ela está e `MEDIA_TABLE` = o nome dela. A app só lhe **acrescenta** colunas opcionais vazias (`season`, `episode`, `plot`, `genre`, `file_path`, `torrent_hash`) e cria uma *view* `media` a apontar para ela — não apaga nem altera dados. Faz backup antes.

Se o MySQL está instalado no próprio servidor (fora do Docker), confirma em `/etc/mysql/mysql.conf.d/mysqld.cnf` que `bind-address = 0.0.0.0` e reinicia o MySQL.

**Séries:** cada episódio é uma linha com `type = 'series'`, o mesmo `name`/`imdbid` da série e as colunas novas `season`/`episode` preenchidas.

## 3c. Subdomínios diferentes (site, admin e API)

Por defeito tudo funciona num só endereço (`http://IP:8095`, `/admin`, `/api`). Para usar subdomínios, no teu reverse proxy (Nginx Proxy Manager, Traefik, Cloudflare Tunnel…):

| Subdomínio | Aponta para |
|---|---|
| `filmes.dominio.pt` | `IP:8095` (contentor `movies-web`) |
| `admin.dominio.pt` | `IP:8095` (abre em `/admin/`) |
| `api.dominio.pt` | `IP:4000` (descomenta `ports: "4000:4000"` no `movies-api`) |

E no stack:
- `movies-web` → `API_URL: "https://api.dominio.pt"`, `SITE_URL: "https://filmes.dominio.pt"`, `ADMIN_URL: "https://admin.dominio.pt/admin/"`
- `movies-api` → `CORS_ORIGINS: "https://filmes.dominio.pt,https://admin.dominio.pt"`

Depois **Update the stack**. O `API_URL` é lido quando o contentor arranca (gera `/config.js`), por isso não é preciso reconstruir imagens. Vídeo, imagens e legendas funcionam entre subdomínios.

## 4. Entrar

- Site: `http://IP-DO-SERVIDOR:8095`
- Admin: `http://IP-DO-SERVIDOR:8095/admin` (login = `ADMIN_USER` / `ADMIN_PASS`)

No admin: **Definições** → *Testar ligação* ao uTorrent; **Discos** → confirma que os discos aparecem a verde.

## Importar do sistema antigo (MongoDB, MySQL/MariaDB, PostgreSQL, SQL Server, SQLite)

Admin → **Migração**:
1. Escolhe o tipo de base de dados e preenche a ligação (MongoDB: URI, ex. `mongodb://IP-DO-MARS:27017`; SQL: host, porta, utilizador, password; SQLite: caminho dentro do contentor ou **Enviar ficheiro**) → **Ligar**.
2. Escolhe a base de dados e a tabela/coleção de origem (ex.: `MARS` → `files`) e a tabela de destino (`media`).
3. Arrasta cada campo de origem para a coluna de destino (ou toca no campo e depois na coluna). **Sugerir** liga sozinho os nomes parecidos; o cadeado põe um valor fixo (ex.: `disk = library`).
4. **Pré-visualizar** → **Migrar**.

O contentor `movies-api` tem de chegar à base de dados de origem (mesma rede Docker ou IP acessível). A origem só é lida; pode repetir-se (com "Atualizar os que já existem" atualiza em vez de duplicar).

## Conversão com a gráfica (opcional)

No `stack.yml`, no serviço `movies-api`, há um bloco comentado **⚡ CONVERSÃO PARA MP4 COM A GRÁFICA**:

- **Intel / AMD** (ex.: gráfica Intel integrada): descomenta só `devices: - /dev/dri:/dev/dri`.
- **NVIDIA**: instala no servidor o driver e o NVIDIA Container Toolkit, descomenta o bloco `deploy:` e, em `environment`, `NVIDIA_VISIBLE_DEVICES: "all"` e `NVIDIA_DRIVER_CAPABILITIES: "compute,video,utility"`.

Depois **Update the stack** → Admin → Definições → Conversão (ffmpeg) → **Detetar de novo**.

## APIMesh (partilhar com outros servidores)

Admin → **APIMesh**: confirma o *Endereço da minha API* (o subdomínio público da API), **Gerar token** e envia o convite `mfx1:…` à outra pessoa. Ela cola-o em APIMesh → Servidores ligados → **Testar** → **Ligar**. A API de quem partilha tem de estar acessível pela internet.

**Envio de vídeos:** se ao enviar um vídeo na Biblioteca aparecer o erro **413**, aumenta o limite do reverse proxy da API (Nginx Proxy Manager → o host da API → *Advanced* → `client_max_body_size 64m;`).

## Atualizar para uma versão nova

1. Push para o GitHub → espera que o **Actions** fique verde
2. Portainer → Stacks → `movies` → **Editor** → **Update the stack** com **Re-pull image and redeploy** ligado

## Problemas comuns

| Sintoma | Solução |
|---|---|
| `unauthorized` / `denied` ao fazer deploy | As imagens ainda são privadas → passo 1 |
| `movies-api` reinicia em loop | Vê o log: normalmente `DB_HOST`/`DB_USER`/`DB_PASS` errados |
| Disco vermelho em **Discos** | A pasta está em `DISKS` mas falta a linha em `volumes` (ou o caminho está errado) |
| `movies-api` para com *A tabela … não existe* | `MEDIA_TABLE` errado — põe o nome exato da tabela |
| `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` / `caching_sha2_password` | Atualiza a imagem (passa a TLS sozinha) ou põe `DB_SSL: "true"`. Se o MySQL não tiver TLS: `DB_SSL: "false"` + `DB_ALLOW_PUBLIC_KEY_RETRIEVAL: "true"` |
| `Access denied … to database` | Falta o `GRANT ALL ON movies.* TO 'user'@'%'` |
| `ECONNREFUSED` / `Access denied` no log do `movies-api` | `DB_HOST`/utilizador/password, `bind-address` do MySQL ou o utilizador não aceita ligações de `%` |
| uTorrent desligado | `UTORRENT_HOST`: usa o IP da máquina; confirma que a WebUI está ligada |
