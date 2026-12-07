/** Riječi weba oko All-in or Fold odjeljka (`/aof`), hrvatski. Isti oblik kao `aofWeb.en.ts`. */

import { plural } from "../plural";

const n = (value: number) => value.toLocaleString("hr-HR");

export const aofWebHr = {
  signIn: "Prijavi se za All-in or Fold.",
  notAllowed: "All-in or Fold nije uključen za ovaj račun.",
  reading: (done: number, total: number) =>
    total === 0 ? "Čitam tvoje All-in or Fold ruke…" : `Čitam tvoje All-in or Fold ruke… ${n(done)} od ${n(total)}`,
  readingNote: "Svaka se ruka u ovom pregledniku čita jednom, a zatim se ovdje čuva.",
  failed: (reason: string) => `Tvoje All-in or Fold ruke se nisu učitale: ${reason}`,
  retry: "Pokušaj ponovno",
  noHands: "Još nema All-in or Fold ruku. Učitaj PokerCraft datoteke na Učitaj ruku ili ih uvezi u desktop aplikaciji.",
  upload: "Učitaj ruku",
  noTable: (stake: string) => `Još nema tablice za ${stake}`,
  noTableNote: (hands: number) =>
    `${n(hands)} ${plural(hands, "ruka spremljena", "ruke spremljene", "ruku spremljeno")}. Tablice se rješavaju za igrane stakeove; ova se pojavljuje ovdje kad bude riješena.`,
};
