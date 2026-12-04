# Relatório de acurácia do decoder (simulação)

Commit `4b578b8` · 2026-12-04 · 3 sementes por cenário · 16 kHz (salvo indicação) · pipeline completa (sintonia automática, AFC e noise blanker ligados) · 60 s

CER = erros de caractere / caracteres transmitidos. Faixas: ótimo ≤ 2%, bom ≤ 5%, regular ≤ 15%, ruim > 15%.
Sinais sintéticos: não substituem gravações reais.

| Grupo | Cenário | CER | Faixa | Erros |
|---|---|---|---|---|
| Referência | Keyer 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| SNR | Keyer 20 WPM, 6 dB | 0.0% | ótimo | 0/300 |
| SNR | Keyer 20 WPM, 3 dB | 0.0% | ótimo | 0/300 |
| SNR | Keyer 20 WPM, 0 dB | 0.7% | ótimo | 2/300 |
| SNR | Keyer 20 WPM, -3 dB | 95.3% | ruim | 286/300 |
| SNR | Keyer 20 WPM, -6 dB | 91.7% | ruim | 275/300 |
| Velocidade | Keyer 5 WPM, 10 dB | 2.0% | ótimo | 6/300 |
| Velocidade | Keyer 12 WPM, 10 dB | 0.7% | ótimo | 2/300 |
| Velocidade | Keyer 30 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Velocidade | Keyer 35 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Velocidade | Keyer 40 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Velocidade | Keyer 50 WPM, 10 dB | 1.0% | ótimo | 3/300 |
| Aula (LCWO) | Koch 40 caracteres, 20/5 WPM Farnsworth, 15 dB | 1.1% | ótimo | 2/177 |
| Aula (LCWO) | Koch 40 caracteres, 20/10 WPM Farnsworth, 15 dB | 1.1% | ótimo | 2/177 |
| Aula (LCWO) | Koch 40 caracteres, 25/15 WPM Farnsworth, 15 dB | 1.1% | ótimo | 2/177 |
| Punho | 18 WPM, chave manual, traço 3×, variação 10%, 15 dB | 0.0% | ótimo | 0/300 |
| Punho | 18 WPM, chave manual, traço 2,5×, variação 15%, 15 dB | 1.0% | ótimo | 3/300 |
| Punho | 18 WPM, chave manual, traço 4×, variação 15%, 15 dB | 1.3% | ótimo | 4/300 |
| Punho | 18 WPM, chave manual muito irregular (25%), 15 dB | 20.7% | ruim | 62/300 |
| Punho | 22 WPM, bug (pontos regulares, traço 3,5× com 20%), 15 dB | 4.3% | bom | 13/300 |
| Propagação | QSB 10 dB a cada 3 s, 20 WPM, 15 dB no pico | 0.0% | ótimo | 0/300 |
| Propagação | QSB 20 dB a cada 3 s, 20 WPM, 15 dB no pico | 33.7% | ruim | 101/300 |
| Propagação | QSB 20 dB a cada 8 s, 20 WPM, 15 dB no pico | 25.7% | ruim | 77/300 |
| Propagação | QSB 20 dB a cada 3 s, 20 WPM, 25 dB no pico | 5.0% | bom | 15/300 |
| Propagação | QSB 20 dB a cada 8 s, 20 WPM, 25 dB no pico | 0.0% | ótimo | 0/300 |
| Propagação | Flutter moderado (~7 dB a 12 e 17 Hz), 20 WPM, 15 dB | 0.0% | ótimo | 0/300 |
| Propagação | Flutter forte (~20 dB a 12 e 17 Hz), 20 WPM, 15 dB | > 100% | ruim | 643/300 |
| Transmissor | Chirp +40 Hz no começo de cada marca, 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Rádio | Filtro CW de 250 Hz (ringing), 20 WPM, 10 dB | 6.7% | regular | 20/300 |
| Rádio | Filtro CW de 250 Hz (ringing), 30 WPM, 10 dB | 2.7% | bom | 8/300 |
| Rádio | AGC rápido (0,1 s), 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Rádio | AGC lento (1 s), 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Rádio | Áudio saturado (clipping 6 dB), 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Interferência | Estação vizinha +10 dB a 150 Hz, 20 WPM, 10 dB | 0.3% | ótimo | 1/300 |
| Interferência | Estalos (QRN), 20 WPM, 10 dB | 0.0% | ótimo | 0/300 |
| Microfone | Sala com eco (RT60 0,4 s) e zumbido, tom 650 Hz, app em 700 | 2.0% | ótimo | 6/300 |
| QSO | Dois operadores: 22 WPM a 700 Hz e 15 WPM a 730 Hz (−6 dB), 15 dB | 0.6% | ótimo | 3/462 |
| Placa de som | Keyer 20 WPM, 10 dB a 44,1 kHz | 0.0% | ótimo | 0/300 |
| Início | 1ª palavra certa: app rodando, estação na sintonia (20 WPM, 10 dB) | 10/10 | bom | — |
| Início | 1ª palavra certa: app rodando, estação 100 Hz fora da sintonia (20 WPM, 10 dB) | 0/10 | ruim | — |
| Início | 1ª palavra certa: sinal começa 0,3 s depois de ligar o áudio (20 WPM, 10 dB) | 0/10 | ruim | — |
| Ruído sem sinal | Ruído branco fraco | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Ruído branco forte | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Receptor em SSB (300–2700 Hz) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Receptor com filtro de CW (500 Hz em 700) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Receptor com filtro de CW estreito (250 Hz) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | SSB com ruído subindo e descendo (AGC/QSB, ±10 dB) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | SSB com estática (estouros de 20–300 ms) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Filtro de CW com estática | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Microfone na sala: ruído fraco e batidas | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Microfone na sala com zumbido e batidas | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Voz (SSB ou alguém falando perto) | 10.5 car/min | ruim | `TEEETE TE` |
| Ruído sem sinal | Voz pelo receptor em SSB | 10.0 car/min | regular | `TNTEE TAMTT E` |
| Ruído sem sinal | Silêncio digital (zeros) | 0.0 car/min | ótimo | — |
| Ruído sem sinal | Quase silêncio (microfone mudo, ruído de −80 dB) | 0.0 car/min | ótimo | — |
