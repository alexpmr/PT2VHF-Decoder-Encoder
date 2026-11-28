# Página www.pt2vhf.com/cw

Arquivos da página do projeto no site PT2VHF (Hostinger). **Não são publicados automaticamente.**

| Arquivo no repositório | Destino no site |
|---|---|
| `site/cw/index.html` | `/cw/index.html` (ou a rota usada pelas outras páginas, como `/speed`) |
| `site/assets/img/cw/*.png` | `/assets/img/cw/` |
| instalador do workflow "Instalador Windows (teste)" | arquivo servido por `/download.php?product=cw&file=PT2VHF-CW-Setup-<versão>.exe` |

## Ao publicar uma nova versão
1. Baixar o artefato `PT2VHF-CW-Setup-windows-x64` do workflow e conferir o `SHA256SUMS.txt`.
2. Atualizar a versão, o tamanho e o **SHA-256** na seção `#download` da página com os valores do arquivo publicado.
3. Registrar `product=cw` em `download.php` (e, quando houver OTA, em `update.php`, conforme a issue #1).
4. Adicionar "CW Decoder" (`/cw`) ao menu "Projetos" das demais páginas.

## OTA (atualização automática do app desktop)
O app instalado consulta `https://www.pt2vhf.com/update.php?product=cw&platform=windows&kind=exe` 8 s depois de abrir, e também em **Ajuda › Verificar atualizações**. Ele só oferece a atualização se o manifesto tiver:
- `schema` 1, `source` `https://www.pt2vhf.com`, `product` `cw` e `status` `available`;
- uma versão semver mais nova que a instalada;
- um arquivo `windows`/`exe` chamado `PT2VHF-CW-Setup-*.exe`, baixado por `https://www.pt2vhf.com/download.php?product=cw&file=<mesmo nome>`, com `size` e `sha256` válidos.

O download é recusado se o tamanho ou o SHA-256 não conferirem. A página `/cw` lê a versão, o arquivo e o SHA-256 desse mesmo manifesto.

O workflow gera `cw-update.json` junto com o instalador. **No servidor:** fazer `update.php` responder com esse JSON para `product=cw&platform=windows&kind=exe`, no mesmo formato do Speed Alert. Hoje o servidor responde 400 para `product=cw`, então o app não encontra atualização e segue funcionando normalmente.

## Pendências (issue #1)
- `cw_stats.php` para o contador de usuários. Até existir, a página mostra "—".
- `cw_activity.php` e consentimento no app (LGPD).
