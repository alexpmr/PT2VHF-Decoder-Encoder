/**
 * Tabela Morse internacional (ITU-R M.1677-1) e utilitários de texto.
 *
 * Prosigns são escritos entre sinais de menor/maior: <AR>, <SK>, <BT>, <KN>, <BK>.
 * Alguns prosigns têm o mesmo código de um sinal de pontuação:
 *   AR = "+", BT = "=", KN = "(".
 * Na decodificação sempre mostramos a forma de prosign, que é a leitura usual em QSO.
 */

export const MORSE_TABLE: Readonly<Record<string, string>> = Object.freeze({
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..',
  '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-',
  '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--',
  '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...',
  ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', '_': '..--.-',
  '"': '.-..-.', $: '...-..-', '@': '.--.-.',
});

export const PROSIGNS: Readonly<Record<string, string>> = Object.freeze({
  '<AR>': '.-.-.',
  '<SK>': '...-.-',
  '<BT>': '-...-',
  '<KN>': '-.--.',
  '<BK>': '-...-.-',
});

const DECODE: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [ch, code] of Object.entries(MORSE_TABLE)) m.set(code, ch);
  // Prosigns têm prioridade sobre a pontuação de mesmo código.
  for (const [ps, code] of Object.entries(PROSIGNS)) m.set(code, ps);
  return m;
})();

/** Caractere marcado quando o padrão recebido não existe na tabela. */
export const UNKNOWN_CHAR = '*';

/** Converte um padrão de pontos e traços ("-.-.") no caractere correspondente. */
export function decodeSymbol(code: string): string {
  if (code === '') return '';
  return DECODE.get(code) ?? UNKNOWN_CHAR;
}

/**
 * Quebra o texto em tokens: um caractere, um prosign ("<AR>") ou um espaço " ".
 * Converte para maiúsculas e colapsa espaços repetidos.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const src = text.toUpperCase();
  for (let i = 0; i < src.length; ) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      if (tokens.length > 0 && tokens[tokens.length - 1] !== ' ') tokens.push(' ');
      i++;
      continue;
    }
    if (ch === '<') {
      const end = src.indexOf('>', i);
      if (end > i) {
        tokens.push(src.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }
    tokens.push(ch);
    i++;
  }
  if (tokens[tokens.length - 1] === ' ') tokens.pop();
  return tokens;
}

/** Código Morse de um token (caractere ou prosign). Lança erro se não existir. */
export function codeForToken(token: string): string {
  const code = PROSIGNS[token] ?? MORSE_TABLE[token];
  if (!code) throw new Error(`Caractere sem código Morse: "${token}"`);
  return code;
}

/** Texto → palavras → códigos de cada caractere. */
export function encodeText(text: string): string[][] {
  const words: string[][] = [[]];
  for (const tok of tokenize(text)) {
    if (tok === ' ') words.push([]);
    else (words[words.length - 1] as string[]).push(codeForToken(tok));
  }
  return words.filter((w) => w.length > 0);
}
