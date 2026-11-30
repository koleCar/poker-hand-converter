import { statsUiHr } from "@rail/ui/strings/stats.hr";
import { plural } from "../plural";
import type { Dict } from "../types";

/**
 * Strings for the stats components, Croatian. Same shape as `stats.en.ts`;
 * the tile's, the table's and the graph's words are the shared package's
 * (`packages/ui/strings/stats.hr.ts`, R2.7b).
 */

const num = (value: number) => value.toLocaleString("hr-HR");
/** Nominativ: 1 ruka, 2 ruke, 5 ruku. */
const { hands } = statsUiHr;
/** Genitiv, iza "od" / "kroz": od 1 ruke, od 2 ruke, od 5 ruku. */
const handsGen = (count: number) => `${num(count)} ${plural(count, "ruke", "ruke", "ruku")}`;
/** Akuzativ, iza "kroz": kroz 1 ruku, kroz 2 ruke, kroz 5 ruku. */
const handsAcc = (count: number) => `${num(count)} ${plural(count, "ruku", "ruke", "ruku")}`;

export const statsHr: Dict["stats"] = {
  common: {
    hands,
    handsHead: statsUiHr.handsHead,
    result: "Rezultat",
    bb100: "bb/100",
    bb: statsUiHr.bb,
    winRate: "Winrate",
    tryAgain: "Pokušaj ponovno",
    unknownStakes: "Nepoznat limit",
  },

  tab: {
    heading: "Izvještaji",
    sample: (count: number, version: string) => `${hands(count)} · ${version}`,
    signInHeading: "Prijavi se da vidiš svoju statistiku",
    signInBody:
      "Statistika se računa iz ruku u tvojoj biblioteci, pa joj treba račun kojem pripada. Za pretvaranje, pregled i preuzimanje račun nikad ne treba.",
    signIn: "Prijavi se",
    notInstalledHeading: "Statistika još nije postavljena na ovoj bazi",
    notInstalledBody: {
      beforeTable: "Tvoje ruke su na sigurnom — ovaj ekran čita zasebnu tablicu, ",
      beforeFile: ", koja stiže s vlastitom migracijom. Primijeni ",
      afterFile:
        " i ponovno učitaj stranicu. Ništa drugo na Railu nije pogođeno: učitavanje, pregledavanje, replay i dijeljenje rade i bez nje.",
    },
    loading: "Čitam tvoje ruke…",
    emptyHeading: "Još nema ruku sa statistikom",
    emptyLink: "Učitaj hand history →",
    emptyBody:
      "Statistika se računa iz ruku u tvojoj biblioteci, na serveru, čim se spreme. Učitaj hand history i ovaj ekran će se popuniti.",
    winRateNote:
      "Kumulativni big blindovi, grupirani po broju ruku, a ne po datumu — pauza između sesija ne zaslužuje ni djelić x-osi.",
  },

  coverage: {
    processing: (count: number) =>
      `${plural(count, "Još se obrađuje", "Još se obrađuju", "Još se obrađuje")} ${hands(count)}.`,
  },

  scope: {
    ariaLabel: "Koje ruke",
    formats: {
      cash: "Cash igre",
      tournament: "Turniri",
      "sit-and-go": "Sit & Go",
      spin: "Spinovi",
    },
    stakes: "Limit",
    allStakes: "Svi limiti",
    stakeOption: (stake: string, count: number) => `${stake} · ${hands(count)}`,
  },

  tile: statsUiHr.tile,

  table: statsUiHr.table,

  hud: {
    mixedUnitKind:
      "Ovaj uzorak miješa turnirske čipove i cash. Čipovi nisu novac — vrijede onoliko koliko kaže struktura isplata — pa nema zbroja koji bi se mogao prikazati. Filtriraj na jedan format igre.",
    noMoney: "Za ovaj uzorak nema iznosa u novcu.",
    sample: statsUiHr.sampleOnly,
    provisional: (count: number, floor: number) =>
      `${hands(count)}. Winrate se ne smiri prije otprilike ${handsGen(floor)}, pa ovo čitaj kao smjer, a ne kao broj.`,
    currency: "Valuta",
    inMoney: "U novcu",
    mixed: "miješano",
    mixedCurrency:
      "Ovaj uzorak obuhvaća više valuta, pa je zbroj u novcu izostavljen — dolari zbrojeni s eurima daju broj bez jedinice. Brojke u big blindovima iznad nisu pogođene: big blind je jedinica igre, a ne valute, i upravo se u njemu sprema.",
    preflop: "Preflop",
    postflop: "Postflop",
    showdown: "Showdown",
    postflopNote: {
      before: "Lanac continuation betova prati PokerTrackerovo pravilo: cbet na turnu računa se samo ako je cbet na flopu bio ",
      emphasis: "callan",
      after: ", jer ta definicija odgovara na pitanje „barrelam li”.",
    },
    aggressionFactor: "Faktor agresije",
    aggressionFrequency: "Učestalost agresije",
    tiles: {
      vpip: { label: "VPIP", hint: "Dobrovoljno uložen novac" },
      pfr: { label: "PFR", hint: "Raise preflop" },
      rfi: { label: "RFI", hint: "Prvi raise u neotvoreni pot" },
      threeBet: { label: "3-bet", hint: "Protiv jednog raisea" },
      foldToThreeBet: { label: "Fold na 3-bet", hint: "Nakon otvaranja" },
      fourBet: { label: "4-bet", hint: "Protiv dva raisea" },
      squeeze: { label: "Squeeze", hint: "Raise preko raisea i callera" },
      coldCall: { label: "Cold call", hint: "Call na raise bez uloženog novca" },
      steal: { label: "Steal", hint: "CO / BTN / SB, svi su foldali do tebe" },
      foldToSteal: { label: "Fold na steal", hint: "Na blindu, protiv steala" },
      cbetFlop: { label: "Cbet flop", hint: "Kao preflop raiser" },
      cbetTurn: { label: "Cbet turn", hint: "Nakon što je cbet na flopu callan" },
      cbetRiver: { label: "Cbet river", hint: "Treći barrel" },
      foldToCbet: { label: "Fold na cbet", hint: "Na flopu" },
      raiseCbet: { label: "Raise na cbet", hint: "Na flopu" },
      donkBet: { label: "Donk bet", hint: "U prethodnog agresora" },
      checkRaise: { label: "Check-raise", hint: "Na flopu" },
      sawFlop: { label: "Vidio/la flop", hint: "Od svih podijeljenih ruku" },
      wwsf: { label: "WWSF", hint: "Dobiveno nakon viđenog flopa" },
      wtsd: { label: "WTSD", hint: "Došao/la do showdowna nakon viđenog flopa" },
      wsd: { label: "W$SD", hint: "Dobiveno na showdownu" },
    },
  },

  breakdown: {
    heading: "Raščlamba",
    splitBy: "Podijeli po",
    groups: {
      position: { label: "Pozicija", head: "Pozicija" },
      table_size: { label: "Broj igrača", head: "Igrači" },
      stack_bb: { label: "Dubina stacka", head: "Stack (bb)" },
      stakes: { label: "Limit", head: "Limit" },
      site: { label: "Soba", head: "Soba" },
      pot_type: { label: "Tip pota", head: "Pot" },
    },
    potTypes: {
      limped: "Limpani",
      "single-raised": "Jedan raise",
      "3bet": "3-bet pot",
      "4bet+": "4-bet+ pot",
      walk: "Walk",
      bomb: "Bomb pot",
    },
    bb100Title: "Big blindovi dobiveni na 100 ruku",
    unknown: "Nepoznato",
    headsUp: "Heads-up",
    handed: (players: string) => `${players} za stolom`,
    moneyTitle: (net: string, count: number) => `${net} bb kroz ${handsAcc(count)}`,
    opportunities: (count: number) => `${num(count)} ${plural(count, "prilika", "prilike", "prilika")}`,
    note: (thin: number) =>
      `Sivi brojevi počivaju na manje od ${thin} prilika, a točkasti winrate na manje od 100 ruku — to je smjer, a ne očitanje.`,
  },

  matrix: {
    heading: "Početne ruke",
    colourBy: "Boja prema",
    metrics: {
      bb100: "Winrate",
      vpip: "VPIP",
      pfr: "PFR",
      hands: "Podijeljeno",
    },
    position: "Pozicija",
    everySeat: "Sve pozicije",
    gridLabel: "Početne ruke, trinaest puta trinaest",
    cellLabel: (handClass: string, count: number | null) =>
      `${handClass}: ${count === null ? "nikad podijeljena" : hands(count)}`,
    detailMoney: (net: string, bb100: string) => `${net} bb (${bb100} bb/100)`,
    neverDealt: "nikad podijeljena u ovom uzorku",
    hint: {
      bb100: "Winrate po ruci, u bb po odigranoj ruci. Blijede ćelije su mali uzorci, a ne mali rezultati.",
      hands: "Koliko je često svaka ruka podijeljena, po kombinaciji — ujednačena mreža znači pošten špil.",
      played: "Koliko si često igrao/la svaku ruku. Odaberi ćeliju za brojke.",
    },
  },

  opponents: {
    turnOn: "Uključi statistiku protivnika",
    reading: "Čitam protivnike iz tvojih ruku…",
    removing: "Uklanjam statistiku protivnika…",
    turnOff: "Isključi i obriši statistiku protivnika",
  },

  players: {
    heading: "Igrači",
    signInHeading: "Prijavi se da vidiš svoje protivnike",
    signInBody: "Protivnici se čitaju iz ruku u tvojoj biblioteci, pa trebaju račun kojem pripadaju.",
    offHeading: "Statistika protivnika je isključena",
    offBody:
      "Igrači navode protivnike iz tvojih ruku u sobama koje prikazuju korisnička imena, njihovu statistiku i tvoj rezultat protiv svakog. Dolaze iz statistike protivnika: redak po protivniku po ruci, otprilike šest puta više prostora od tvoje vlastite statistike, pa je isključena dok je ne uključiš. Možeš je opet isključiti na dnu ove stranice; tvoje ruke i tvoji brojevi ostaju netaknuti.",
    empty:
      "Još nema protivnika. Pojavljuju se ovdje kako tvoje ruke iz soba koje prikazuju korisnička imena dobivaju statistiku protivnika.",
    notInstalledBefore: "Tvoje ruke su sigurne: ovaj zaslon čita sažetke protivnika koji stižu s vlastitom migracijom. Primijeni ",
    notesFootnote:
      "Bilješke su privatne, vezane uz tvoj račun. Oznake bojom i oznake pripadaju aplikaciji za računalo i ostaju u njoj.",
  },

  graph: statsUiHr.graph,
};
