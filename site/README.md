# Página www.pt2vhf.com/cw

Arquivos da página do projeto no site PT2VHF. A publicação é feita no repositório `alexpmr/PT2VHF-Site`: o push na `main` de lá publica na Hostinger.

| Arquivo neste repositório | Destino no repositório do site |
|---|---|
| `site/cw/index.html` | `cw.html` (rota `/cw` no `.htaccess`) |
| `site/assets/img/cw/*.png` | `assets/img/cw/` |
| instalador do workflow "Instalador Windows (teste)" | `downloads/cw-decoder/`, dividido em partes < 100 MiB (`<nome>.partNN` + `<nome>.parts.json`), remontadas pelo `download.php` |
| `cw-update.json` do mesmo workflow | produto `cw` do `updates.json` |

## OTA (atualização automática do app desktop)
O app consulta `https://www.pt2vhf.com/update.php?product=cw&platform=windows-x64&kind=installer` 8 s depois de abrir e em **Ajuda › Verificar atualizações**. Só oferece a atualização se o manifesto tiver:
- `schema` 1, `source` `https://www.pt2vhf.com`, `product` `cw` e `status` `available`;
- uma versão semver mais nova que a instalada;
- um arquivo `windows-x64`/`installer` chamado `PT2VHF-CW-Setup-*.exe` em `https://www.pt2vhf.com/downloads/cw-decoder/<mesmo nome>`, com `size` e `sha256` válidos.

O download é recusado se o tamanho ou o SHA-256 não conferirem. A URL é reescrita para o `download.php`, que conta o download uma vez (agente `PT2VHF-CW-Decoder/<versão>` conta como OTA). A página `/cw` lê a versão, o arquivo e o SHA-256 do mesmo manifesto.

## Contadores
- Apps ativos: `installs.php?product=cw` (visitantes únicos por dia no `update.php`, sem guardar IP).
- Downloads: `download.php?mode=stats`, chave `cw` / `win-setup-x64`.
- Pendente (issue #1): estatística por país com consentimento (`cw_activity.php`).
