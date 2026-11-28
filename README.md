# PT2VHF Morse Decode & Sender

App web instalável (PWA) para radioamadores: decodifica CW (telegrafia Morse) a partir do áudio do rádio, mostra um waterfall com sintonia por clique e AFC, e mantém um log local de QSOs com exportação ADIF.

O app roda inteiro no navegador. O áudio é processado localmente num `AudioWorklet` e nada é enviado para servidores.

> **Aviso regulatório:** o operador licenciado é sempre responsável pela estação. O Marco 1 **não transmite**: o "Sender" só gera um sidetone local para pré-visualização.

## Visão geral

| Módulo | O que faz |
|---|---|
| Entrada de áudio | `getUserMedia` com seleção de dispositivo (placa de som, interface do rádio). Entrada alternativa por arquivo WAV. Faixa útil de 300 a 1200 Hz. |
| Waterfall | FFT com janela Hann, nível e contraste ajustáveis, escala em Hz. Clicar sintoniza o tom. |
| AFC | Localiza o pico perto da sintonia e acompanha a deriva de frequência. |
| Decoder CW | Detecção de tom → envoltória → limiar adaptativo com histerese → temporização → WPM adaptativo (5 a 50 WPM, Farnsworth) → tabela Morse. |
| Gerador CW | Texto → amostras (WPM, rampa, ruído com SNR definido, deriva, jitter de "punho"). Usado nos testes e como sidetone. |
| Redução de ruído | Interface de plugin e uma implementação básica (passa-banda + subtração espectral). |
| Log | IndexedDB local com exportação/importação ADIF 3.x. |

## Como usar

1. Ligue a saída de áudio do rádio (fone/line out ou interface USB) na entrada do computador.
2. Em **Entrada de áudio**, escolha o dispositivo e clique em **Iniciar áudio**. O app desliga o cancelamento de eco, a supressão de ruído e o controle automático de ganho do navegador, que estragam o sinal CW.
3. Clique no traço do sinal no **waterfall**. O app procura o pico a ±40 Hz do clique e sintoniza nele. O AFC acompanha a deriva (até ±150 Hz da sintonia).
4. O texto aparece em **Decoder CW**, com WPM (e velocidade efetiva, se for Farnsworth), SNR e correção do AFC.
5. Sem rádio, use **Arquivo WAV**. O botão **Baixar WAV de teste** (no Sender) gera um arquivo com o texto, a velocidade, o tom e o SNR escolhidos.
6. Registre o contato em **Log de QSOs** e use **Exportar ADIF** para levar ao QRZ, LoTW (via TQSL) ou outro logger.

Prosigns aparecem como `<AR>`, `<SK>`, `<BT>`, `<KN>` e `<BK>`. Como `+`, `=` e `(` têm o mesmo código de AR, BT e KN, o decoder sempre mostra a forma de prosign.

O arquivo `.adi` só aceita ASCII, então acentos são transliterados na exportação (`João` → `Joao`).

## Arquitetura

```
microfone / placa de som / arquivo WAV
        │  (AudioContext)
        ▼
 AudioWorklet  ── src/audio/cwWorklet.ts (só a cola)
        │
        ▼
 CwPipeline (src/audio/pipeline.ts)
   ├─ SpectrumAnalyzer (Hann + FFT) ──────────────► waterfall (canvas)
   └─ NoiseReducer (plugin) ─► CwDecoder ─────────► texto, WPM, AFC, SNR
```

Toda a lógica de sinal fica em módulos TypeScript puros em `src/dsp/`, sem APIs de navegador. Por isso os mesmos módulos rodam no AudioWorklet e nos testes em Node.

| Arquivo | Papel |
|---|---|
| `src/dsp/morse.ts` | Tabela Morse (ITU) e prosigns |
| `src/dsp/cwSynth.ts` | Gerador CW sintético (testes e sidetone) |
| `src/dsp/cwDecoder.ts` | Decoder: NCO + integração de 5 ms, média coerente, limiar com histerese, squelch, WPM adaptativo e AFC fino |
| `src/dsp/afc.ts` | AFC grosso (pico com interpolação parabólica) |
| `src/dsp/spectrum.ts`, `fft.ts` | Espectro do waterfall |
| `src/dsp/nr/` | Interface de plugin de NR, registro e NR básica |
| `src/log/` | Modelo de QSO, ADIF 3.1.4 e repositório IndexedDB |
| `src/audio/` | AudioWorklet, pipeline e motor de áudio |
| `src/ui/` | Waterfall e funções de desenho |

Para criar um novo plugin de redução de ruído, implemente `NoiseReducer` (`src/dsp/nr/NoiseReducer.ts`) e registre a fábrica em `src/dsp/nr/registry.ts`.

## Desenvolvimento

Requer Node.js 20 ou mais recente.

```bash
npm ci
npm run dev        # servidor de desenvolvimento
npm test           # testes unitários e simulações (Vitest)
npm run lint
npm run typecheck
npm run build      # gera dist/
```

O teste de aceite (`tests/acceptance.test.ts`) imprime uma tabela com a taxa de erro de caracteres (CER) por cenário simulado.

Não há segredos neste repositório público. Use `.env.example` como modelo e nunca commite um `.env`.

### O que os testes cobrem e o que não cobrem

- **Testes unitários e simulações (CI):** sinais sintéticos gerados por `cwSynth`, com ruído gaussiano, deriva e jitter. Não substituem sinal real de rádio, com fading, QRM, QRN impulsivo, chirp e cliques de tecla.
- **Teste de fumaça no navegador** (`scripts/e2e-smoke.cjs`, manual, fora do CI): roda o app no Chromium headless com um WAV sintético e com o microfone falso do Chromium.
- **Não testado:** placa de som real, rádio real, SDR, celulares e navegadores diferentes do Chromium.

## Deploy

O workflow `.github/workflows/deploy-pages.yml` publica o `dist/` no GitHub Pages a cada push no `main`. É preciso configurar uma vez em **Settings → Pages → Source: GitHub Actions**.

## Roadmap

- **Marco 1** — decoder CW, waterfall, AFC, gerador sintético, NR básica, log ADIF, CI e deploy no GitHub Pages.
- **Marco 2** — controle de rádio por CAT via Web Serial (protocolos do Hamlib).
- **Marco 3** — entrada por SDR (WebUSB e SDRs de rede como KiwiSDR e OpenWebRX) e integração com o "PT2VHF SDR Tool".
- **Marco 4** — transmissão por CAT/keying, com kill switch e controle do operador.
- **Marco 5** — backend em nuvem: assistente de QSO com IA (sugestão por padrão; modo automático só com indicativo transmitido e kill switch), banco SQL e sincronização com QRZ e LoTW.

## Licença

MIT. Veja [LICENSE](LICENSE).
