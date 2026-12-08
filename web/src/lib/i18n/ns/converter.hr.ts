import { plural } from "../plural";
import type { Dict } from "../types";

/** Strings for the converter components, Croatian. Same shape as `converter.en.ts`. */

const num = (value: number) => value.toLocaleString("hr-HR");
/** 1 ruka, 2 ruke, 5 ruku. */
const ruka = (count: number) => plural(count, "ruka", "ruke", "ruku");
/** "1 ruka pretvorena", "2 ruke pretvorene", "5 ruku pretvoreno". */
const converted = (count: number) =>
  `${num(count)} ${plural(count, "ruka pretvorena", "ruke pretvorene", "ruku pretvoreno")}`;

export const converterHr: Dict["converter"] = {
  upload: {
    title: "Zalijepi ruku ili ispusti datoteke",
    hint: "Lijepi bilo gdje na stranici · .txt, .zip ili cijela izvezena mapa",
    areaLabel: "Zalijepi hand history",
    chooseFiles: "Odaberi datoteke",
    chooseFolder: "Odaberi mapu",
    dropToConvert: "Ispusti za pretvaranje",
    dropHint: "Datoteke, zipovi i mape. Sve što nije hand history se preskače.",
    veil: "Ispusti bilo gdje za pretvaranje",
    reading: "Čitam…",
    handCount: (count: number) => `${num(count)} ${ruka(count)}`,
    replay: "Odigraj",
    convertAll: (count: number) => `Pretvori sve (${num(count)})`,
    clear: "Očisti",
    notRecognised: "To nije hand history koji prepoznajemo",
    couldNotRead: "To nije moguće pročitati.",
    rooms: (count: number) => `${num(count)} ${plural(count, "soba", "sobe", "soba")}`,
  },

  save: {
    signInReason: "Prijavi se da zadržiš ovu ruku. Vidjet ćeš je samo ti.",
    alreadySaved: "Već je u tvojoj biblioteci.",
    saved: "Spremljeno u tvoju biblioteku.",
    failed: "Spremanje nije uspjelo.",
    button: "Spremi u moju biblioteku",
    saving: "Spremam…",
  },

  batch: {
    unknownFormat: "Format koji još ne poznajemo",
    pastedText: "Zalijepljeni tekst",
    pastedTextNumbered: (index: number) => `Zalijepljeni tekst ${index}`,
    autoSave: "Spremi u moju biblioteku",
    autoSaveUnavailable: "Nije dostupno u ovoj verziji.",
    autoSaveSignedOut: "Pretvori sad, prijavi se poslije.",
    startOver: "Kreni ispočetka",
    dbNotConfigured:
      "Baza podataka nije spojena. Postavi NEXT_PUBLIC_SUPABASE_URL i NEXT_PUBLIC_SUPABASE_ANON_KEY za spremanje, pregledavanje i dijeljenje ruku. Pretvaranje i preuzimanje rade i bez nje.",
    held: (count: number) => `${converted(count)}. Prijavi se da ${count === 1 ? "je" : "ih"} zadržiš.`,
    heldSignInReason: (count: number) =>
      `Prijavi se da spremiš ${num(count)} ${plural(count, "pretvorenu ruku", "pretvorene ruke", "pretvorenih ruku")} u svoju biblioteku.`,
    signInAndSave: "Prijavi se i spremi",
    notNow: "Ne sada",
    readingFiles: "Čitam tvoje datoteke…",
    convertingFile: (name: string) => `Pretvaram ${name}`,
    converting: "Pretvaram…",
    stop: "Zaustavi",
    noWorker:
      "Ovaj preglednik nije htio pokrenuti pozadinski worker, pa je pretvaranje radilo na samoj stranici. Velike datoteke zato su se mogle činiti sporima.",
    workerStopped: "Pretvaranje se neočekivano zaustavilo.",
    progressBulk: (handsDone: number, files: number, read: string, total: string, percent: number) =>
      `${converted(handsDone)} · ${num(files)} ${plural(files, "datoteka", "datoteke", "datoteka")} · ${read} od ${total} (${percent} %)`,
    saveLive: (inserted: number, duplicates: number, refused: number, aof: number) =>
      [
        inserted || !aof ? `${num(inserted)} ${plural(inserted, "spremljena", "spremljene", "spremljenih")} u biblioteku` : "",
        aof ? `${num(aof)} All-in or Fold` : "",
        duplicates ? `${num(duplicates)} ${plural(duplicates, "već postoji", "već postoje", "već postoji")}` : "",
        refused ? `${num(refused)} ${plural(refused, "odbijena", "odbijene", "odbijenih")}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    saveRetrying: (seconds: number) => `Problem s vezom — novi pokušaj za ${num(seconds)} s.`,
    saveWaitingBudget: (time: string) =>
      `Ovaj račun je na nekoliko minuta potrošio kvotu za učitavanje — nastavljamo u ${time}.`,
    savePausedOffline: "Spremanje je zaustavljeno: poslužitelj nije dostupan. Pretvorene ruke čekaju u ovoj kartici.",
    savePausedSignedOut: "Sesija je istekla. Prijavi se ponovno pa pokušaj opet.",
    savePausedDayBudget:
      "Ovaj račun je danas spremio najviše ruku koliko se može u jednom danu. Sutra ponovno ubaci iste datoteke da završiš; spremljeno ostaje spremljeno.",
    saveRetry: "Pokušaj ponovno",
    resumeNotice: (date: string, files: number, inserted: number) =>
      `Učitavanje od ${date} nije završeno: ${num(files)} ${plural(files, "datoteka spremljena", "datoteke spremljene", "datoteka spremljeno")} (${num(inserted)} ${ruka(inserted)}). Ponovno ubaci iste datoteke ili mapu da ga završiš — spremljeno se preskače.`,
    resumeForget: "Zaboravi",
    resumed: (files: number) =>
      `Nastavljam: preskačem ${num(files)} ${plural(files, "ranije spremljenu datoteku", "ranije spremljene datoteke", "ranije spremljenih datoteka")}.`,
    skippedOther: (files: number) =>
      `Izostavljeno: ${num(files)} ${plural(files, "datoteka koja nije", "datoteke koje nisu", "datoteka koje nisu")} hand history.`,
    heldTooMany: (count: number) =>
      `${converted(count)} — previše da ih kartica čuva dok se ne prijaviš. Prijavi se pa ponovno ubaci iste datoteke da ih spremiš.`,
  },

  problems: {
    empty: "Datoteka je prazna.",
    noText: "U datoteci nema teksta.",
    binary: "Ovo izgleda kao binarna datoteka, a ne hand history. Provjeri jesi li odabrao/la pravu datoteku.",
    notZip: "Ovo nije zip arhiva koju možemo pročitati.",
    encryptedEntry: "Šifrirane datoteke u zip arhivi nisu podržane.",
    cannotUnzip: "Ovaj preglednik ne zna raspakirati datoteke. Raspakiraj arhivu sam/a i ubaci .txt datoteke.",
    unreadableEntry: "Ovu datoteku iz arhive nije moguće pročitati.",
    emptyArchive: "U arhivi nema datoteka.",
    tooLarge: (size: string) => `Ta datoteka ima ${size}. Hand historyji nisu toliko veliki — ova se preskače.`,
    unreadableFile: "Ovu datoteku nije moguće pročitati.",
    nothingPasted: "U okviru nije bilo ničega.",
  },

  results: {
    heading: (count: number, stopped: boolean) => `${converted(count)}${stopped ? " zasad" : ""}`,
    savingOffBuild: "Spremanje je isključeno u ovoj verziji — preuzmi datoteku da zadržiš svoje ruke.",
    savingSwitchedOff: "Spremanje je isključeno. Tvoje ruke ostaju samo u ovoj kartici.",
    savingProgress: (done: number, total: number) => `Spremam u tvoju biblioteku… ${num(done)} od ${num(total)}`,
    savedLine: (inserted: number, duplicates: number, aof: number) =>
      `${[
        inserted || !aof
          ? `${num(inserted)} ${plural(inserted, "spremljena", "spremljene", "spremljeno")} u tvoju biblioteku`
          : "",
        aof ? `${num(aof)} All-in or Fold` : "",
        duplicates ? `${num(duplicates)} ${plural(duplicates, "već je bila", "već su bile", "već je bilo")} ondje` : "",
      ]
        .filter(Boolean)
        .join(", ")}.`,
    saveError: "Neke ruke nije bilo moguće spremiti. Tvoja pretvorena datoteka i dalje je potpuna.",
    downloadAll: "Preuzmi sve",
    downloadAllName: (stamp: string, count: number) => `pokerconverter ${stamp} - ${count} ${ruka(count)}.txt`,
    fileSuffix: "pretvoreno",
    fileStemFallback: "ruke",
    writeRefused: "Baza podataka odbila je zapis.",
    retrySave: "Pokušaj ponovno spremiti",
    statHands: (count: number) => ruka(count),
    statFiles: (total: number) => `od ${num(total)} ${plural(total, "datoteke", "datoteke", "datoteka")}`,
    statSaved: "spremljeno",
    statDuplicates: "već u tvojoj biblioteci",
    statAof: "All-in or Fold",
    statFailed: "nije pretvoreno",
    sitesDetected: "Prepoznate sobe",
    handsChip: (count: number) => `${num(count)} ${ruka(count)}`,
    skippedChip: (count: number) =>
      `${num(count)} ${plural(count, "preskočena", "preskočene", "preskočeno")}`,
    stopped: "zaustavljeno",
    download: "Preuzmi",
    detail: "Detalji",
    hideDetail: "Sakrij detalje",
    moreFailures: (count: number) => `Još ${num(count)} — pogledaj panel ispod.`,
    moreFiles: (count: number) => `…i još ${num(count)} ${plural(count, "datoteka", "datoteke", "datoteka")}`,
    notAllKept: (kept: number) =>
      `Previše ruku da ih ova kartica čuva: popis pokazuje prvih ${num(kept)}, a preuzimanje je za ovo učitavanje isključeno.`,
    convertedHands: "Pretvorene ruke",
    showMore: (left: number) =>
      `Prikaži više — ${plural(left, "preostala je", "preostale su", "preostalo je")} ${num(left)}`,
    players: (count: number) => `${num(count)} ${plural(count, "igrač", "igrača", "igrača")}`,
    pot: (amount: string) => `pot ${amount}`,
    preview: "Pregled",
    replay: "Odigraj",
  },

  failures: {
    heading: (count: number, refusedOnly: boolean) =>
      `${num(count)} ${plural(count, "ruka koju", "ruke koje", "ruku koje")} ${refusedOnly ? "" : "još "}nismo uspjeli pretvoriti`,
    downloadForCopy: "Preuzmi ih ispod za svoju kopiju.",
    notKeptNoDb: "Ništa nije napustilo tvoj preglednik — ova verzija nema bazu podataka.",
    notKeptSavingOff: "Ništa nije napustilo tvoj preglednik; spremanje je isključeno.",
    keeping: "Spremamo kopiju kako bismo mogli napisati konverter…",
    kept: (created: number, updated: number) => {
      const fresh = `${num(created)} ${plural(created, "novu ruku", "nove ruke", "novih ruku")}`;
      if (created > 0 && updated > 0) {
        return `Zadržali smo ${fresh}, a ${num(updated)} smo već imali. Iz tog reda pišemo sljedeće konvertere.`;
      }
      if (created > 0) {
        return `Zadržali smo ${fresh}. Iz tog reda pišemo sljedeće konvertere.`;
      }
      if (updated > 0) {
        return updated === 1
          ? "Ovu smo već imali — tvoje učitavanje pomaknulo ju je naprijed u redu."
          : `Već smo imali svih ${num(updated)} — tvoje učitavanje pomaknulo ih je naprijed u redu.`;
      }
      return "Nismo uspjeli zadržati kopiju ovih ruku, pa ih preuzmi ako želiš da ih vidimo.";
    },
    notSupported: "Nije podržano",
    showHand: "Prikaži ruku",
    hideHand: "Sakrij ruku",
    copied: "Kopirano",
    copySample: "Kopiraj primjer",
    downloadCount: (count: number) => `Preuzmi ${num(count)}`,
    moreLikeThis: (count: number) =>
      `Još ${num(count)} ${plural(count, "takva", "takve", "takvih")} — preuzmi grupu da ih vidiš sve.`,
    fileName: (site: string, reason: string) => `nepretvoreno - ${site} - ${reason}.txt`,
    refusals: {
      "wpt-global":
        "Ovo je ruka s WPT Globala. WPT Global je u lipnju 2026. uklonio izvoz hand historyja iz svog klijenta, pa se ovakve datoteke više ne mogu dobiti i za njih ne dodajemo konverter. Tvoju datoteku i dalje možeš preuzeti ispod.",
      pppoker:
        "Ovo je ruka s PPPokera. PPPoker nema izvoz hand historyja — ovu datoteku nije napravio njegov klijent, pa je ne možemo pouzdano pretvoriti i za nju ne dodajemo konverter.",
    },
    stages: {
      detect: "Nepodržani format",
      split: "Ne može se razdvojiti na ruke",
      parse: "Ne može se pročitati",
      validate: "Nije prošlo naše provjere",
      serialize: "Ne može se zapisati",
    },
    reasons: {
      "unknown-site": "Ovaj format hand historyja još ne prepoznajemo.",
      "no-hands": "Prepoznali smo format, ali u tekstu nismo našli nijednu cijelu ruku.",
      "split-failed": "Ovu datoteku nismo uspjeli razdvojiti na pojedinačne ruke.",
      "parser-error": "Naš konverter naišao je u ovoj ruci na nešto što nije očekivao.",
      "tournament-in-cash-mode": "Turnirska ruka, preskočena jer je konverter bio postavljen samo na cash igre.",
      "bomb-pot": "Bomb pot, preskočen na zahtjev.",
      "chip-mismatch": "Žetoni u ovoj ruci ne zbrajaju se, pa bi pretvaranje dalo pogrešne brojeve.",
      "duplicate-card": "Ista karta pojavljuje se dvaput u ovoj ruci.",
      "bb-only-walk": "Svi su foldali do big blinda, pa nema ruke za replay.",
      "uncalled-exceeds-commitment": "Vraćeni nepozvani bet veći je od onoga što je stvarno uloženo.",
      "normalized-unparseable": "Ruka je ispravno pročišćena, ali je naš čitač i dalje ne razumije.",
      "invalid-hand": "Pretvorena ruka nije prošla naše provjere dosljednosti.",
    },
  },

  preview: {
    dialogLabel: (handId: string) => `Ruka ${handId}`,
    heading: (handId: string) => `Ruka #${handId}`,
    close: "Zatvori",
    openInReplayer: "Otvori u replayeru",
    copied: "Kopirano",
    copyText: "Kopiraj tekst",
    download: "Preuzmi",
    fileName: (handId: string) => `ruka-${handId}.txt`,
  },

  library: {
    heading: "Ruke",
    noDatabase: "Baza podataka nije postavljena.",
    privateToAccount: "Vidljivo samo tvom računu.",
    count: (count: number) => `${num(count)} ${ruka(count)}`,
    loadHandFailed: "Učitavanje ove ruke nije uspjelo.",
    fromConverter: "Iz konvertera — nije spremljeno u tvoju biblioteku.",
    signInPrompt: "Prijavi se da vidiš ruke koje si spremio/la.",
    signInReason: "Prijavi se da otvoriš svoje ruke.",
    signIn: "Prijavi se",
    syncing: (device: string | null) =>
      device ? `Ruke stižu s računala ${device}` : "Ruke stižu iz desktop aplikacije",
    syncingTitle: (time: string) => `Zadnja sinkronizacija: ${time}`,
    empty: "Još nema spremljenih ruku. Pretvori svoje povijesti ruku na kartici Konverter ili ondje učitaj jednu ruku.",
    loadingHand: "Učitavam ruku…",
    openInNewTab: "Otvori u novoj kartici",
    standardFormat: "Standardni format",
    analysis: "Analiza",
    analysisTitle: "Otvori ocjene ove ruke, odluku po odluku",
    solver: "Solver",
    solverTitle: "Otvori Solver na ovom spotu ruke",
    solverLooking: "Tražim spot…",
    solverNone: "Solver ovdje nema spot: flop su vidjela tri ili više igrača, ili ni stol ni linija ruke nisu u chartovima.",
    tag: "Označi",
    exportText: {
      action: (count: number) =>
        count === 1 ? "Izvezi ruku u .txt" : `Izvezi ${num(count)} ${plural(count, "ruku", "ruke", "ruku")} u .txt`,
      button: "Izvezi .txt",
      exporting: (done: number, total: number) => `Izvozim… ${num(done)} / ${num(total)}`,
      fileName: (date: string) => `Rail ruke ${date}.txt`,
      missing: (count: number) => `${num(count)} ${ruka(count)} više nije na tvom računu, izostavljeno`,
      failed: (reason: string) => `Ruke nisu spremljene: ${reason}`,
    },
    delete: {
      menuLabel: (count: number) => `${num(count)} ${ruka(count)}`,
      action: (count: number) => (count === 1 ? "Obriši" : `Obriši ${num(count)} ${ruka(count)}`),
      button: "Obriši",
      deleteHand: "Obriši ruku",
      chosen: (count: number) => `${num(count)} ${plural(count, "odabrana", "odabrane", "odabranih")}`,
      clear: "Poništi odabir",
      pickHint: "Dodirni ruke za odabir",
      title: (count: number) => (count === 1 ? "Obrisati ovu ruku?" : `Obrisati ${num(count)} ${ruka(count)}?`),
      body: (count: number) =>
        `${count === 1 ? "Njezina" : "Njihova"} statistika i analiza brišu se s ${count === 1 ? "njom" : "njima"}. Objave na forumu ostaju. Ne može se poništiti.`,
      cancel: "Odustani",
      deleting: (done: number, total: number) => `Brišem… ${num(done)} / ${num(total)}`,
      failed: (message: string) => `Brisanje nije uspjelo: ${message}`,
      allTitle: "Obriši sve ruke",
      allHint: "Sve spremljene ruke, sa statistikom i analizom.",
      allOpen: "Obriši…",
      allEmpty: "Tvoja biblioteka je prazna.",
      allDialogTitle: (count: number) => `Obrisati ${count === 1 ? "" : "svih "}${num(count)} ${ruka(count)}?`,
      allBody: "Briše se svaka ruka iz tvoje biblioteke, sa statistikom i analizom. Objave na forumu ostaju. Ne može se poništiti.",
      allType: "Upiši DELETE za potvrdu",
      allWord: "DELETE",
      allConfirm: "Obriši sve",
      allDone: (count: number) => `${num(count)} ${ruka(count)} obrisano.`,
    },
  },
};
