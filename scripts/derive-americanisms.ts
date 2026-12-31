import { readFileSync, writeFileSync } from 'node:fs';


import { americanismsHeader, americanismsPath, deriveAmericanisms } from '../src/lib/prose/americanisms';
import { englishSpeller } from '../src/lib/prose/resources';

/* Regenerates data/prose/americanisms.txt from VarCon (http://wordlist.aspell.net/varcon/), the variant table SCOWL builds the en-GB Hunspell dictionary from. Usage: derive-americanisms <path to varcon.txt>. The checker itself never reads VarCon: it reads the committed list this writes. */

const [source] = process.argv.slice(2);
if (source === undefined) {
  process.stderr.write('derive-americanisms: give the path to a downloaded varcon.txt\n');
  process.exit(2);
}
const speller = englishSpeller();
const pairs = deriveAmericanisms(readFileSync(source, 'utf8'), (word) => speller.correct(word));
writeFileSync(americanismsPath, `${americanismsHeader}${pairs.map(([american, british]) => `${american} ${british}`).join('\n')}\n`);
process.stdout.write(`derive-americanisms: wrote ${String(pairs.length)} pairs to ${americanismsPath}\n`);
