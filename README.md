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

Não há segredos neste repositório público. Use `.env.example` como modelo e nunca commite um `.env`.

## Roadmap

- **Marco 1** — decoder CW, waterfall, AFC, gerador sintético, NR básica, log ADIF, CI e deploy no GitHub Pages.
- **Marco 2** — controle de rádio por CAT via Web Serial (protocolos do Hamlib).
- **Marco 3** — entrada por SDR (WebUSB e SDRs de rede como KiwiSDR e OpenWebRX) e integração com o "PT2VHF SDR Tool".
- **Marco 4** — transmissão por CAT/keying, com kill switch e controle do operador.
- **Marco 5** — backend em nuvem: assistente de QSO com IA (sugestão por padrão; modo automático só com indicativo transmitido e kill switch), banco SQL e sincronização com QRZ e LoTW.

## Licença

MIT. Veja [LICENSE](LICENSE).
