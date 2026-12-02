# Instalar no Portainer — copiar e colar

Nesta pasta:

| Ficheiro | Para quê |
|---|---|
| [`stack.yml`](stack.yml) | Stack completo **com MySQL novo** incluído. |
| [`stack-bd-existente.yml`](stack-bd-existente.yml) | Stack para usar a **tua base de dados MySQL que já existe** (sem MySQL novo). |

| [`stack-env.yml`](stack-env.yml) + [`env.txt`](env.txt) | Igual ao `stack-bd-existente.yml`, mas com tudo em **variáveis de ambiente** (Portainer → *Environment variables* → *Advanced mode* → cola o `env.txt`). |

Escolhe **um**.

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
   - passwords (`MUDA-…`) — a do root aparece **duas vezes** (`MYSQL_ROOT_PASSWORD` e `healthcheck`), a da BD também (`MYSQL_PASSWORD` e `DB_PASS`)
   - dados do uTorrent
   - **pastas dos discos**: em `DISKS` **e** em `volumes` (os dois sítios com o alerta grande)
   - porta do site (por defeito `8095`)
4. **Deploy the stack** e espera ~30 s

## 3b. Se usas a tua base de dados (`stack-bd-existente.yml`)

**Faz backup antes:**
```bash
mysqldump -u root -p NOME_DA_BD > backup-$(date +%F).sql
```

O que a app faz na tua base de dados (no primeiro arranque):
- **Na tua tabela** (`MEDIA_TABLE`): só **acrescenta** colunas opcionais, todas vazias — `season`, `episode`, `plot`, `genre`, `file_path`, `torrent_hash`. Não apaga nem altera nenhum dado.
- Cria as tabelas da app: `users`, `settings`, `watch_progress`, `my_list`, `requests`, `torrent_meta`.
- Se a tua tabela não se chamar `media`, cria uma **view** `media` que aponta para ela (os dados continuam na tua tabela).

O utilizador da BD precisa de: `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, CREATE VIEW` nessa base de dados:
```sql
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, CREATE VIEW ON NOME_DA_BD.* TO 'utilizador'@'%';
FLUSH PRIVILEGES;
```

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

## Atualizar para uma versão nova

1. Push para o GitHub → espera que o **Actions** fique verde
2. Portainer → Stacks → `movies` → **Editor** → **Update the stack** com **Re-pull image and redeploy** ligado

## Problemas comuns

| Sintoma | Solução |
|---|---|
| `unauthorized` / `denied` ao fazer deploy | As imagens ainda são privadas → passo 1 |
| `movies-api` reinicia em loop | Passwords da BD diferentes entre `movies-db` e `movies-api` |
| Disco vermelho em **Discos** | A pasta está em `DISKS` mas falta a linha em `volumes` (ou o caminho está errado) |
| `movies-api` para com *A tabela … não existe* | `MEDIA_TABLE` errado — põe o nome exato da tabela |
| `ECONNREFUSED` / `Access denied` no log do `movies-api` | `DB_HOST`/utilizador/password, `bind-address` do MySQL ou o utilizador não aceita ligações de `%` |
| uTorrent desligado | `UTORRENT_HOST`: usa o IP da máquina; confirma que a WebUI está ligada |
