// Builds a 3-question quiz (Facile / Moyenne / Difficile) about the exact subject of the
// card chosen by the attacking player. Questions name the card directly (e.g. "En quelle
// année Paris a-t-elle été fondée ?") instead of hiding it behind a vague placeholder —
// what matters is that the answer options stay genuine facts, not the article title itself.

function articleSentences(card) {
  return (card.extract || "").match(/[^.!?]+[.!?]+|[^.!?]+$/g)
    ?.map((part) => part.trim())
    .filter((part) => part.length >= 20 && part.length <= 500) || [];
}

function shuffle(items, random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function uniqueOptions(correct, alternatives, fallbackOptions, random) {
  const distractors = [...new Set(alternatives.filter((item) => item && item !== correct))].slice(0, 3);
  for (const fallback of fallbackOptions) {
    if (distractors.length === 3) break;
    if (fallback && fallback !== correct && !distractors.includes(fallback)) distractors.push(fallback);
  }
  const options = shuffle([correct, ...distractors], random);
  return { options, correctIndex: options.indexOf(correct) };
}

function compactFact(sentence, maxLength = 100) {
  const normalized = sentence.replace(/\s+/g, " ").trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1).trimEnd()}…` : normalized;
}

function normalizeForMatching(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");
}

// A coarse grammatical gender per subject category, only used to correctly agree verbs and
// pronouns ("a-t-il"/"a-t-elle", "fondé"/"fondée") — the card title is always named in full.
const CATEGORY_RULES = [
  { id: "ville", feminine: true, pattern: /\best\s+(?:une?|la)\s+(?:commune|ville|municipalite|cite|capitale)\b/ },
  { id: "pays", feminine: false, pattern: /\best\s+(?:un|une)\s+(?:pays|etat souverain|etat insulaire|royaume)\b/ },
  { id: "riviere", feminine: true, pattern: /\best\s+une\s+riviere\b/ },
  { id: "fleuve", feminine: false, pattern: /\best\s+un\s+fleuve\b/ },
  { id: "montagne", feminine: true, pattern: /\best\s+(?:une|un)\s+(?:montagne|sommet|massif)\b/ },
  { id: "film", feminine: false, pattern: /\best\s+un\s+film\b/ },
  { id: "roman", feminine: false, pattern: /\best\s+un\s+roman\b/ },
  { id: "album", feminine: false, pattern: /\best\s+un\s+album\b/ },
  { id: "chanson", feminine: true, pattern: /\best\s+une\s+chanson\b/ },
  { id: "espece", feminine: true, pattern: /\best\s+(?:un|une)\s+(?:espece|genre\s+de\s+plantes?|plantes?|cactus)\b/ },
  { id: "animal", feminine: false, pattern: /\best\s+(?:un|une)\s+(?:animal|mammifere|oiseau|insecte|poisson|reptile|amphibien|grenouille)\b/ },
  { id: "vehicule", feminine: false, pattern: /\best\s+(?:un|une)\s+(?:voiture|automobile|vehicule|modele)\b/ },
  { id: "train", feminine: false, pattern: /\best\s+un\s+train\b/ },
  { id: "club", feminine: false, pattern: /\best\s+un\s+club\b/ },
  { id: "equipe", feminine: true, pattern: /\best\s+une\s+equipe\b/ },
  { id: "entreprise", feminine: true, pattern: /\best\s+(?:une|un)\s+(?:entreprise|societe|marque)\b/ },
  { id: "organisation", feminine: true, pattern: /\best\s+une\s+organisation\b/ },
  { id: "personne", feminine: false, pattern: /\bnee?\s+(?:le\s+\d{1,2}\s+\w+\s+)?(?:en\s+)?\d{4}\b/ },
];

function detectCategory(card) {
  const text = normalizeForMatching(`${card.title || ""}. ${(card.extract || "").slice(0, 400)}`);
  const rule = CATEGORY_RULES.find((entry) => entry.pattern.test(text));
  if (rule?.id === "personne") {
    // Refine gender for biography cards from the actual "né"/"née" wording rather than a fixed default.
    const feminine = /\bnee\s+(?:le\s+\d{1,2}\s+\w+\s+)?(?:en\s+)?\d{4}\b/.test(text);
    return { id: "personne", feminine };
  }
  return { id: rule?.id ?? null, feminine: rule?.feminine ?? false };
}

function named(card) {
  return `« ${card.title} »`;
}

function pronoun(category) {
  return category.feminine ? "elle" : "il";
}

function agree(category, masculine, feminine) {
  return category.feminine ? feminine : masculine;
}

function yearOptions(year, random) {
  const candidates = [...new Set([
    Number(year) - 1,
    Number(year) + 1,
    Number(year) - 10,
    1900,
    1950,
    2000,
    2020,
  ].filter((value) => value >= 1500 && value <= 2099).map(String))]
    .filter((value) => value !== year)
    .slice(0, 3);
  return shuffle([year, ...candidates], random);
}

function creatorAnswer(fact) {
  const match = fact.match(/(?:^|[^\p{L}\p{N}])(?:a été |est |fut )?(conçu[e]?|créé[e]?|inventé[e]?|dessiné[e]?|fondé[e]?|développé[e]?|réalisé[e]?|composé[e]?|écrit[e]?|produit[e]?) par ([^,;.]+?)(?=\s+(?:en|de|entre)\s+\d{4}\b|[,.]|\s+pour\b|$)/iu);
  if (!match) return null;
  const answer = match[2].trim().replace(/^(?:l'entreprise|la société|le groupe)\s+/i, "").trim();
  const promptVerb = match[1].toLocaleLowerCase("fr").replace(/[e]$/, "");
  const questionVerb = {
    conçu: "conçu",
    créé: "créé",
    inventé: "inventé",
    dessiné: "dessiné",
    fondé: "fondé",
    développé: "développé",
    réalisé: "réalisé",
    composé: "composé",
    écrit: "écrit",
    produit: "produit",
  }[promptVerb];
  return answer && questionVerb ? { answer, questionVerb } : null;
}

function creatorAnswers(cards) {
  return [...new Set(cards.flatMap(articleSentences)
    .map((sentence) => creatorAnswer(sentence)?.answer)
    .filter(Boolean))];
}

function removeCardTitle(text, title) {
  const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(escapedTitle, "ig"), "").replace(/\s+/g, " ").trim();
}

function creatorQuestion(card, fact, creator, cards, difficulty, random) {
  const fallbacks = {
    conçu: ["Le constructeur du modèle", "Un autre designer", "Le bureau d’études"],
    dessiné: ["Le constructeur du modèle", "Un autre designer", "Le bureau d’études"],
    fondé: ["Un groupe de passionnés", "La municipalité locale", "Le premier dirigeant"],
    inventé: ["Un autre inventeur", "Une équipe de recherche", "Le laboratoire associé"],
    développé: ["Une équipe de recherche", "Le laboratoire associé", "Un autre ingénieur"],
    composé: ["Un autre artiste", "Le producteur associé", "Une équipe musicale"],
    écrit: ["Un autre auteur", "L’éditeur associé", "Une équipe éditoriale"],
    produit: ["Le constructeur du modèle", "Un autre fabricant", "L’équipe de production"],
    réalisé: ["Un autre artiste", "Le réalisateur associé", "Une société de production"],
    créé: ["Un autre créateur", "Une équipe de conception", "Le studio associé"],
  }[creator.questionVerb] || ["Un autre créateur", "Une équipe de conception", "Le studio associé"];
  const options = uniqueOptions(
    creator.answer,
    creatorAnswers(cards).filter((answer) => answer !== creator.answer),
    fallbacks,
    random,
  );
  return {
    difficulty,
    prompt: `Qui a ${creator.questionVerb} ${named(card)} ?`,
    excerpt: "",
    fact,
    ...options,
  };
}

// JS's \b treats only ASCII letters/digits/underscore as "word" characters, so a boundary
// right after an accented letter (fondé, créé, décédé, organisé…) silently fails to match
// when followed by a space — exactly the common "fondé en 1960" phrasing. This tester uses a
// Unicode-aware boundary instead, so accented French word endings are detected reliably.
function containsWord(fact, words) {
  const alternation = words.join("|");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${alternation})(?:$|[^\\p{L}\\p{N}])`, "iu").test(fact);
}

function yearQuestion(card, category, fact, year, difficulty, random) {
  const options = yearOptions(year, random);
  const title = named(card);
  const who = pronoun(category);
  let prompt;
  if (/\bn[ée]e?\s+(?:le\s+\d{1,2}\s+\p{L}+\s+)?(?:en\s+)?\d{4}\b/iu.test(fact)) {
    prompt = `En quelle année ${title} est-${who} ${agree(category, "né", "née")} ?`;
  } else if (containsWord(fact, ["décédé", "décédée", "mort", "morte"])) {
    prompt = `En quelle année ${title} est-${who} ${agree(category, "décédé", "décédée")} ?`;
  } else if (containsWord(fact, ["présenté", "présentée", "lancé", "lancée", "commercialisé", "commercialisée", "dévoilé", "dévoilée"])) {
    prompt = `En quelle année ${title} a-t-${who} été ${agree(category, "présenté", "présentée")} ?`;
  } else if (containsWord(fact, ["fondé", "fondée", "créé", "créée", "établi", "établie"])) {
    prompt = `En quelle année ${title} a-t-${who} été ${agree(category, "fondé", "fondée")} ?`;
  } else if (containsWord(fact, ["a accueilli", "accueille", "a organisé", "organise"])) {
    prompt = `En quelle année ${title} a-t-${who} accueilli cet événement ?`;
  } else if (containsWord(fact, ["remporte", "remporta", "gagne", "gagna"])) {
    const achievement = fact.match(/\b(?:remporte|remporta|gagne|gagna)\s+((?:son|sa|ses|le|la|l['’]|un|une)\s+.+?)(?=\s+en\s+\d{4}\b|[,.!?]|$)/i)?.[1]?.trim();
    prompt = `En quelle année ${title} a-t-${who} remporté${achievement ? ` ${achievement}` : " ce titre"} ?`;
  } else if (/\bdepuis\b/i.test(fact)) {
    prompt = `Depuis quelle année ${title} est-${who} connu${category.feminine ? "e" : ""} ?`;
  } else {
    return null;
  }
  return {
    difficulty,
    prompt,
    excerpt: "",
    fact,
    options,
    correctIndex: options.indexOf(year),
  };
}

function biographyYearQuestion(card, fact, year, isBirth, category, difficulty, random) {
  const options = yearOptions(year, random);
  return {
    difficulty,
    prompt: `En quelle année ${named(card)} est-${pronoun(category)} ${agree(category, isBirth ? "né" : "décédé", isBirth ? "née" : "décédée")} ?`,
    excerpt: "",
    fact,
    options,
    correctIndex: options.indexOf(year),
  };
}

function taxonomyAnswer(fact) {
  const match = fact.match(/\b(?:famille|ordre|genre)\s+(?:botanique\s+)?(?:des?\s+|d['’])?([A-ZÀ-ÖØ-Þ][\p{L}-]+(?:\s+[A-ZÀ-ÖØ-Þ][\p{L}-]+){0,2})/u);
  return match?.[1]?.trim() || null;
}

// Extracts a biography's profession/role, e.g. "est une actrice française, née le..." -> "actrice française".
function professionAnswer(fact) {
  const match = fact.match(/\best\s+(?:un|une)\s+([^,.;]+?)(?=\s*,?\s*n[ée]e?\s+(?:le|en)\b|[,.]|$)/i);
  const answer = match?.[1]?.trim();
  return answer && answer.length <= 60 ? answer : null;
}

function professionAnswers(cards, card) {
  return [...new Set(cards
    .filter((entry) => entry.title !== card.title && detectCategory(entry).id === "personne")
    .flatMap(articleSentences)
    .map(professionAnswer)
    .filter(Boolean))];
}

function professionQuestion(card, fact, answer, cards, difficulty, random) {
  const defaults = ["un ingénieur", "un musicien", "une scientifique", "un homme politique", "une écrivaine", "un sportif"]
    .filter((item) => item !== answer);
  return {
    difficulty,
    prompt: `Quelle est la profession de ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, professionAnswers(cards, card).filter((item) => item !== answer), defaults, random),
  };
}

function taxonomyAnswers(cards) {
  return [...new Set(cards.flatMap(articleSentences).map(taxonomyAnswer).filter(Boolean))];
}

function taxonomyQuestion(card, fact, answer, cards, difficulty, random) {
  const prompt = /\bfamille\b/i.test(fact)
    ? `À quelle famille botanique appartient ${named(card)} ?`
    : /\bordre\b/i.test(fact)
      ? `À quel ordre biologique appartient ${named(card)} ?`
      : `À quel genre botanique appartient ${named(card)} ?`;
  const alternatives = taxonomyAnswers(cards).filter((item) => item !== answer);
  const defaults = ["Rosaceae", "Fabaceae", "Orchidaceae", "Asteraceae", "Poaceae", "Lamiaceae", "Solanaceae"]
    .filter((item) => item !== answer);
  return {
    difficulty,
    prompt,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, alternatives, defaults, random),
  };
}

function locationAnswer(fact) {
  const match = fact.match(/\b(?:originair(?:e|es)?|natif|native|natifs|natives|endémique|endémiques)\s+(?:de|du|des|d['’])\s+([^,;.]+)/i);
  return match?.[1]?.trim() || null;
}

function locationAnswers(cards) {
  return [...new Set(cards.flatMap(articleSentences).map(locationAnswer).filter(Boolean))];
}

function locationQuestion(card, category, fact, answer, cards, difficulty, random) {
  return {
    difficulty,
    prompt: `De quelle région ${named(card)} est-${pronoun(category)} originaire ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, locationAnswers(cards).filter((item) => item !== answer), [
      "Amérique du Sud",
      "Afrique du Nord",
      "Asie centrale",
      "Europe occidentale",
    ], random),
  };
}

function venueAnswer(fact) {
  const match = fact.match(/\b(?:joue|dispute|accueille)\w*\s+(?:ses matchs|ses rencontres|ses parties)\s+(?:à domicile\s+)?dans\s+(?:la\s+)?(?:salle|stade|arène|enceinte)\s+(?:de\s+)?([^,.!?]+)/i);
  return match?.[1]?.trim() || null;
}

function venueQuestion(card, category, fact, answer, difficulty, random) {
  return {
    difficulty,
    prompt: `Dans quelle enceinte ${named(card)} joue-t-${pronoun(category)} à domicile ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, [], ["un stade municipal", "une salle omnisports", "un terrain extérieur"], random),
  };
}

function floweringTime(fact) {
  if (!/\bfleur(?:it|issent|issait|issaient)\b/i.test(fact)) return null;
  const match = fact.match(/\b(?:durant|pendant|au|aux|la|le)\s+(?:la\s+)?(?:nuit|jour|matin|soir|printemps|été|automne|hiver|saison sèche|saison des pluies)\b/i);
  if (!match) return null;
  return match[0].replace(/^(?:durant|pendant)\s+/i, "").replace(/^(?:au|aux)\s+/i, "le ");
}

function floweringQuestion(card, fact, answer, difficulty, random) {
  return {
    difficulty,
    prompt: `À quel moment ${named(card)} fleurit-elle le plus souvent ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, [], ["le matin", "au printemps", "en été"], random),
  };
}

function capacityAnswer(fact) {
  const match = fact.match(/\b(?:salle|stade|arène|théâtre|auditorium)\s+(?:de|d'une capacité de)\s+([\d\s,.]+)\s+places\b/i);
  return match?.[1]?.replace(/\s+/g, " ").trim() || null;
}

function capacityQuestion(card, fact, answer, difficulty, random) {
  return {
    difficulty,
    prompt: `Combien de places compte la salle où joue ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, [], ["500", "2 000", "10 000"], random),
  };
}

function traitQuestion(card, fact, difficulty, random, allCards) {
  const category = detectCategory(card);
  const subjectPronoun = pronoun(category);
  const knownAgreement = agree(category, "connu", "connue");
  const patterns = [
    {
      regex: /\bspécialisé[e]?\s+dans\s+([^,.!?]+)/i,
      prompt: `Dans quel domaine ${named(card)} est-${subjectPronoun} spécialisé${category.feminine ? "e" : ""} ?`,
      fallbacks: ["la préparation automobile", "le sport automobile", "l’ingénierie de compétition"],
    },
    {
      regex: /\b(?:son|le)\s+siège\s+social\s+est\s+(?:situé\s+)?(?:à|au|aux|dans|en)\s+([^,.!?]+)/i,
      prompt: `Où se trouve le siège social de ${named(card)} ?`,
      fallbacks: ["Oxford, en Angleterre", "Paris, en France", "Munich, en Allemagne"],
    },
    {
      regex: /\bengagement officiel de voitures?\s+([\p{L}-]+)\s+en championnat du monde des rallyes/i,
      prompt: `Quelle marque ${named(card)} engage-t-${subjectPronoun} en championnat du monde des rallyes ?`,
      fallbacks: ["Mitsubishi", "Toyota", "Peugeot"],
    },
    {
      regex: /\b(?:Aston Martin et Prodrive|Prodrive et Aston Martin)\s+créent?\s+l['’]écurie\s+(?:de course automobile\s+)?([^,.!?]+)/i,
      prompt: `Quel nom porte l’écurie créée par Aston Martin et ${named(card)} ?`,
      fallbacks: ["Jaguar Racing", "Bentley Motorsport", "McLaren Racing"],
    },
    {
      regex: /\b(?:Prodrive\s+)?rachète\s+Aston Martin\s+au\s+constructeur automobile\s+(?:américain\s+)?([^,.!?]+)/i,
      prompt: `À quel constructeur ${named(card)} rachète-t-${subjectPronoun} Aston Martin ?`,
      fallbacks: ["General Motors", "Chrysler", "Volkswagen"],
    },
    {
      regex: /\b(?:anciennement appelée?|portait le nom de|a porté le nom de)\s+([^,.!?]+)/i,
      prompt: `Quel nom historique a porté ${named(card)} ?`,
    },
    {
      regex: /\b(?:s'étend|s’étend|couvre)\s+sur\s+([\d\s,.]+\s*(?:km(?:²|2)?|hectares?))/i,
      prompt: `Quelle superficie couvre ${named(card)} ?`,
    },
    {
      regex: /\bmoteur\s+([^,.!?]+)/i,
      prompt: `Quel moteur équipe ${named(card)} ?`,
    },
    {
      regex: /\b(?:première|deuxième|troisième|quatrième|cinquième|sixième)\s+génération\b/i,
      prompt: `À quelle génération appartient ${named(card)} ?`,
      fixedAnswer: (fact) => fact.match(/\b(?:première|deuxième|troisième|quatrième|cinquième|sixième)\s+génération\b/i)?.[0],
    },
    {
      regex: /\b(?:interprété[e]?|joué[e]?)\s+par\s+([^,.!?]+)/i,
      prompt: `Quel acteur est associé à « ${card.title} » ?`,
    },
    {
      regex: /\b(?:a accueilli|accueille|a organisé|organise)\s+([^,.!?]+)/i,
      prompt: `Quel événement ${named(card)} a-t-${subjectPronoun} accueilli ?`,
    },
    {
      regex: /\b(?:a été|est)\s+la\s+capitale\s+(?:de|du|des|d['’])\s+([^,.!?]+)/i,
      prompt: `De quel territoire ${named(card)} a-t-${subjectPronoun} été la capitale ?`,
    },
    {
      regex: /(?:^|[^\p{L}\p{N}])(?:est\s+)?(?:situé[e]?|localisé[e]?|établi[e]?)\s+(?:à|au|aux|dans|en|sur)\s+([^,.!?]+)/iu,
      prompt: `Où se situe ${named(card)} ?`,
    },
    {
      regex: /\b(?:se distingue|se caractérise)\s+par\s+([^,.!?]+)/i,
      prompt: `Par quelle particularité ${named(card)} se distingue-t-${subjectPronoun} ?`,
    },
    {
      regex: /\b(?:est connu[e]?|est célèbre)\s+pour\s+([^,.!?]+)/i,
      prompt: `Pour quelle particularité ${named(card)} est-${subjectPronoun} ${knownAgreement} ?`,
    },
    {
      regex: /\b(?:comprend|comporte)\s+([^,.!?]+)/i,
      prompt: `Que comprend ${named(card)} ?`,
    },
    {
      regex: /\b(?:possède|dispose de|est équipé[e]? de|est doté[e]? de)\s+([^,.!?]+)/i,
      prompt: `De quel équipement dispose ${named(card)} ?`,
    },
    {
      regex: /\b(?:a remporté|remporte|a gagné|gagne)\s+(?:le|la|un|une|l['’])?\s*([^,.!?]+?)(?:\s+en\s+\d{4})?$/i,
      prompt: `Quel titre ou prix ${named(card)} a-t-${subjectPronoun} remporté ?`,
    },
    {
      regex: /\b(?:a participé|participe)\s+à\s+([^,.!?]+)/i,
      prompt: `À quel événement ${named(card)} a-t-${subjectPronoun} participé ?`,
    },
    {
      regex: /\b(?:raconte|relate|décrit)\s+(?:l['’]histoire|le parcours|la vie|les aventures)\s+(?:de|d['’])\s+([^,.!?]+)/i,
      prompt: `Que raconte l’œuvre « ${card.title} » ?`,
    },
    {
      regex: /\b(?:met en scène|suit)\s+([^,.!?]+)/i,
      prompt: `Qui est au centre de l’intrigue de « ${card.title} » ?`,
    },
  ];
  for (const { regex, prompt, fixedAnswer, fallbacks: patternFallbacks } of patterns) {
    const answer = fixedAnswer ? fixedAnswer(fact)?.trim() : fact.match(regex)?.at(-1)?.trim();
    if (answer && answer.length <= 110) {
      const alternatives = allCards
        .filter((entry) => entry.title !== card.title)
        .flatMap(articleSentences)
        .map((sentence) => (fixedAnswer ? fixedAnswer(sentence) : sentence.match(regex)?.at(-1)?.trim()))
        .filter(Boolean);
      const normalizedPrompt = normalizeForMatching(prompt);
      const fallbacks = patternFallbacks || (normalizedPrompt.includes("moteur")
        ? ["un moteur V8", "un moteur quatre cylindres", "un moteur électrique"]
        : normalizedPrompt.includes("superficie")
          ? ["12 km²", "85 km²", "240 hectares"]
          : normalizedPrompt.includes("nom historique")
            ? ["Projet B", "Type 2", "Série X"]
            : normalizedPrompt.includes("événement")
              ? ["un festival sportif", "une exposition internationale", "un championnat national"]
              : ["une autre caractéristique documentée", "un élément de la même catégorie", "une variante proche"]);
      return {
        difficulty,
        prompt,
        excerpt: "",
        fact,
        ...uniqueOptions(compactFact(answer), alternatives, fallbacks, random),
      };
    }
  }
  return null;
}

function discoveryQuestion(card, fact, difficulty, random) {
  const match = fact.match(/\b(?:a\s+)?découvert[e]?\s+(?:les?\s+)?(?:ruines?\s+(?:de\s+)?(?:ce\s+que\s+l['’]on\s+appellera\s+plus\s+tard\s+)?|le\s+site\s+(?:de\s+)?|la\s+ville\s+(?:de\s+)?|l['’]île\s+(?:de\s+)?|l['’]Amérique\s+(?:du\s+Nord|du Sud)\s+de\s+)?([^,.!?]+?)(?=\s*,|\s+cinq ans|\s+en\s+\d{4}|[.!?]|$)/i);
  const answer = match?.[1]?.trim();
  if (!answer || answer.length > 110) return null;
  return {
    difficulty,
    prompt: `Qu’a découvert ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(compactFact(answer), [], [
      "Les ruines d’une ancienne cité",
      "Un nouveau gisement de cuivre",
      "Un passage maritime vers l’Inde",
    ], random),
  };
}

function explorationQuestion(card, fact, difficulty, random) {
  const match = fact.match(/\b(?:a\s+principalement\s+)?exploré[e]?\s+(?:le\s+|la\s+|les\s+|l['’])?([^,.!?]+)/i);
  const answer = match?.[1]?.trim();
  if (!answer || answer.length > 110) return null;
  return {
    difficulty,
    prompt: `Quelle région ${named(card)} a-t-il explorée ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(compactFact(answer), [], ["l’Afrique du Nord", "l’Asie centrale", "l’Amérique du Sud"], random),
  };
}

// Fact-extraction templates (population, founding year, profession…) only cover subjects that
// happen to match one of a fixed set of French phrasings, which both repeats often and can
// miss the article entirely. Wikipedia's own internal links are a much larger and naturally
// varied pool of real, verifiable subjects genuinely connected to the card — so this builds an
// independent, much more numerous family of "which of these is linked from this article?"
// questions directly from the live-fetched link list.
const LINK_QUESTION_PROMPTS = [
  (card) => `Lequel de ces sujets est directement lié à ${named(card)} ?`,
  (card) => `Quel autre sujet est associé à ${named(card)} ?`,
  (card) => `Parmi ces propositions, laquelle est réellement liée à ${named(card)} ?`,
  (card) => `Quel élément est à rapprocher de ${named(card)} ?`,
  (card) => `Quel sujet est en rapport avec ${named(card)} ?`,
  (card) => `Lequel de ces éléments concerne vraiment ${named(card)} ?`,
];

const GENERIC_LINK_DECOYS = [
  "un sujet sans rapport",
  "un sujet totalement différent",
  "un élément sans lien avec ce sujet",
  "une notion qui n’a aucun rapport ici",
];

function linkQuestionCandidates(card, allCards, links, difficulty, random) {
  if (!Array.isArray(links) || !links.length) return [];
  const normalizedTitle = normalizeForMatching(card.title);
  const usableLinks = [...new Set(links)]
    .filter((link) => link && link.length >= 3 && link.length <= 80 && normalizeForMatching(link) !== normalizedTitle);
  if (!usableLinks.length) return [];
  const cardLinkKeys = new Set(usableLinks.map(normalizeForMatching));
  const realDecoyPool = shuffle(
    [...new Set(allCards
      .filter((entry) => entry.title !== card.title)
      .map((entry) => entry.title)
      .filter((title) => !cardLinkKeys.has(normalizeForMatching(title))))],
    random,
  );
  return shuffle(usableLinks, random).slice(0, 6).map((link, index) => {
    const alternatives = realDecoyPool.filter((title) => title !== link);
    const promptBuilder = LINK_QUESTION_PROMPTS[index % LINK_QUESTION_PROMPTS.length];
    return {
      difficulty,
      prompt: promptBuilder(card),
      excerpt: "",
      fact: `${card.title} est associé à « ${link} ».`,
      ...uniqueOptions(link, alternatives, GENERIC_LINK_DECOYS, random),
    };
  });
}

function batteryFeature(card, fact, difficulty, random) {
  const match = fact.match(/\b(?:sa|la) batterie\s+(?:offre|fournit|permet|assure)\s+([^,.!?]+)/i);
  if (!match) return null;
  return {
    difficulty,
    prompt: `Que fournit la batterie de ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(compactFact(match[1]), [], [
      "Une recharge solaire intégrée",
      "Une puissance moteur supplémentaire",
      "Un système de freinage automatique",
    ], random),
  };
}

function populationAnswer(fact) {
  const match = fact.match(/\b(?:compte|compta|comptait|rassemble|sa population est de|population de|s['’]élevait à|s['’]élève à|s['’]élevant à)\s+(?:environ\s+|plus de\s+|près de\s+)?([\d\s,.]{2,}(?:habitants|personnes|résidents))/i);
  return match?.[1]?.replace(/\s+/g, " ").trim() || null;
}

const ROMAN_CENTURIES = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI"];

// Many history facts on Wikipedia only give a century ("XVIe siècle") rather than an exact
// year, which the plain yearQuestion() four-digit regex cannot use. Ask about the century
// itself instead of inventing a precise year that the source never states.
function centuryAnswer(fact) {
  const match = fact.match(/\b(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX|XXI)e\s+si[èe]cle\b/i);
  return match ? `${match[1].toUpperCase()}e siècle` : null;
}

function centuryOptions(century, random) {
  const index = ROMAN_CENTURIES.indexOf(century.replace(/e\s+si[èe]cle/i, "").toUpperCase());
  const neighbors = [index - 2, index - 1, index + 1, index + 2]
    .filter((value) => value >= 0 && value < ROMAN_CENTURIES.length)
    .map((value) => `${ROMAN_CENTURIES[value]}e siècle`);
  return uniqueOptions(century, shuffle(neighbors, random), ["Xe siècle", "XVe siècle", "XVIIIe siècle"], random);
}

function centuryQuestion(card, category, fact, century, difficulty, random) {
  const hasFoundingVerb = containsWord(fact, ["fondé", "fondée", "créé", "créée", "établi", "établie", "édifié", "édifiée", "bâti", "bâtie", "construit", "construite"]);
  const prompt = hasFoundingVerb
    ? `Au cours de quel siècle ${named(card)} a-t-${pronoun(category)} été ${agree(category, "fondé", "fondée")} ?`
    : `À quel siècle remonte l’histoire de ${named(card)} ?`;
  return { difficulty, prompt, excerpt: "", fact, ...centuryOptions(century, random) };
}

// Captures a well-known figure directly tied to the place via "lieu de naissance/sépulture/décès
// du/de la [profession] [Name]", a very common phrasing for city and region articles — these
// produce reliable, card-specific questions even when no numeric fact is available.
function notablePersonAnswer(fact) {
  const match = fact.match(/lieu de (naissance|s[ée]pulture|d[ée]c[èe]s)\s+(?:du|de la|de l['’])\s+([\p{L}’'-]+)\s+((?:[A-ZÀ-ÖØ-Þ][\p{L}'’-]+\s*){1,3})/u);
  if (!match) return null;
  const role = match[2].trim();
  const name = match[3].trim().replace(/[.,;]+$/, "");
  if (!role || !name || name.length < 3) return null;
  return { kind: match[1].toLocaleLowerCase("fr"), role, name };
}

function isFeminineRole(role) {
  return /esse$|trice$|euse$|reine$|princesse$|imp[ée]ratrice$/i.test(role);
}

function notablePersonQuestion(card, info, fact, difficulty, random) {
  const feminine = isFeminineRole(info.role);
  const article = feminine ? "Quelle" : "Quel";
  const verb = info.kind.startsWith("naissance")
    ? `est n${feminine ? "ée" : "é"}`
    : info.kind.includes("pult")
      ? `est enterré${feminine ? "e" : ""}`
      : `est décédé${feminine ? "e" : ""}`;
  return {
    difficulty,
    prompt: `${article} ${info.role} ${verb} à ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(info.name, [], ["Une autre personnalité locale", "Un habitant anonyme", "Un visiteur de passage"], random),
  };
}

function populationQuestion(card, fact, answer, difficulty, random) {
  return {
    difficulty,
    prompt: `Quelle population compte ${named(card)} ?`,
    excerpt: "",
    fact,
    ...uniqueOptions(answer, [], ["environ 2 000 habitants", "environ 50 000 habitants", "environ 1 million d’habitants"], random),
  };
}

const MONTH_PATTERN = "(?:janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december)";
const ENGLISH_MONTHS = new Map([
  ["january", "janvier"], ["february", "février"], ["march", "mars"], ["april", "avril"],
  ["may", "mai"], ["june", "juin"], ["july", "juillet"], ["august", "août"],
  ["september", "septembre"], ["october", "octobre"], ["november", "novembre"], ["december", "décembre"],
]);

function datedEvent(fact) {
  const frenchDate = fact.match(new RegExp(
    `^\\s*((?:(?:début|debut|mi|fin)\\s+)?(?:le\\s+)?\\d{1,2}\\s+${MONTH_PATTERN}(?:\\s*(?:et|and|,)\\s*\\d{1,2}\\s+${MONTH_PATTERN})?)(?:,\\s*[^:–—-]+)?\\s*[:–—-]\\s*(.+)$`,
    "iu",
  ));
  const englishDate = fact.match(new RegExp(
    `^\\s*((?:(?:early|mid|late)\\s+)?${MONTH_PATTERN}\\s+\\d{1,2}(?:\\s*(?:and|,)\\s*${MONTH_PATTERN}\\s+\\d{1,2})?)(?:,\\s*[^:–—-]+)?\\s*[:–—-]\\s*(.+)$`,
    "iu",
  ));
  const match = frenchDate || englishDate;
  return match ? { date: match[1].trim().replace(/^le\s+/i, ""), event: match[2].trim() } : null;
}

function frenchEventDate(date) {
  const englishDate = date.match(/^(?:(early|mid|late)\s+)?([a-z]+)\s+(\d{1,2})$/i);
  if (englishDate && ENGLISH_MONTHS.has(englishDate[2].toLocaleLowerCase("en"))) {
    const prefix = { early: "début ", mid: "mi-", late: "fin " }[englishDate[1]?.toLowerCase()] || "";
    return `${prefix}${englishDate[3]} ${ENGLISH_MONTHS.get(englishDate[2].toLocaleLowerCase("en"))}`;
  }
  return date.replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi,
    (month) => ENGLISH_MONTHS.get(month.toLocaleLowerCase("en")) || month);
}

function yearEventQuestion(card, fact, facts, difficulty, random) {
  const year = card.title.trim();
  if (!/^\d{3,4}$/.test(year)) return null;
  const event = datedEvent(fact);
  if (!event || event.event.length < 16) return null;
  const date = frenchEventDate(event.date);
  const dateText = normalizeForMatching(date);
  const prompt = /^(?:début|debut|mi|fin)\b/.test(dateText)
    ? `Quel événement marque ${date} ${year} ?`
    : `Que se passe-t-il le ${date} ${year} ?`;
  const answer = compactFact(event.event, 110);
  const alternatives = facts
    .filter((candidate) => candidate !== fact)
    .map((candidate) => datedEvent(candidate)?.event)
    .filter((candidate) => candidate && candidate.length >= 16)
    .map((candidate) => compactFact(candidate, 110))
    .filter((candidate) => candidate !== answer);
  const options = uniqueOptions(answer, alternatives, [], random);
  if (options.options.length !== 4) return null;
  return { difficulty, prompt, excerpt: "", fact, ...options };
}

function createQuestionsFromFact(card, allCards, fact, difficulty, random) {
  const questions = [];
  const datedEventQuestion = yearEventQuestion(card, fact, articleSentences(card), difficulty, random);
  if (datedEventQuestion) questions.push(datedEventQuestion);
  const category = detectCategory(card);
  const creator = creatorAnswer(fact);
  if (creator) questions.push(creatorQuestion(card, fact, creator, allCards, difficulty, random));

  if (category.id === "personne") {
    const profession = professionAnswer(fact);
    if (profession) questions.push(professionQuestion(card, fact, profession, allCards, difficulty, random));
  }

  const taxonomy = taxonomyAnswer(fact);
  if (taxonomy) questions.push(taxonomyQuestion(card, fact, taxonomy, allCards, difficulty, random));

  const location = locationAnswer(fact);
  if (location) questions.push(locationQuestion(card, category, fact, location, allCards, difficulty, random));

  const population = populationAnswer(fact);
  if (population) questions.push(populationQuestion(card, fact, population, difficulty, random));

  const century = centuryAnswer(fact);
  if (century) questions.push(centuryQuestion(card, category, fact, century, difficulty, random));

  const notablePerson = notablePersonAnswer(fact);
  if (notablePerson) questions.push(notablePersonQuestion(card, notablePerson, fact, difficulty, random));

  const flowering = floweringTime(fact);
  if (flowering) questions.push(floweringQuestion(card, fact, flowering, difficulty, random));

  const venue = venueAnswer(fact);
  if (venue) questions.push(venueQuestion(card, category, fact, venue, difficulty, random));

  const capacity = capacityAnswer(fact);
  if (capacity) questions.push(capacityQuestion(card, fact, capacity, difficulty, random));

  const feature = batteryFeature(card, fact, difficulty, random);
  if (feature) questions.push(feature);

  const trait = traitQuestion(card, fact, difficulty, random, allCards);
  if (trait) questions.push(trait);
  const discovery = discoveryQuestion(card, fact, difficulty, random);
  if (discovery) questions.push(discovery);
  const exploration = explorationQuestion(card, fact, difficulty, random);
  if (exploration) questions.push(exploration);

  if (category.id === "personne") {
    const birthYear = fact.match(/\bn[ée]e?\s+(?:le\s+\d{1,2}\s+\p{L}+\s+)?(?:en\s+)?(1[5-9]\d{2}|20\d{2})\b/iu)?.[1];
    const deathYear = fact.match(/\b(?:mort[e]?|décédé[e]?)\s+(?:le\s+\d{1,2}\s+\p{L}+\s+)?(?:en\s+)?(1[5-9]\d{2}|20\d{2})\b/iu)?.[1];
    if (birthYear) questions.push(biographyYearQuestion(card, fact, birthYear, true, category, difficulty, random));
    if (deathYear) questions.push(biographyYearQuestion(card, fact, deathYear, false, category, difficulty, random));
  } else {
    const yearsInFact = fact.match(/\b(?:1[5-9]\d{2}|20\d{2})\b/g) || [];
    if (yearsInFact.length) {
      const question = yearQuestion(card, category, fact, yearsInFact[0], difficulty, random);
      if (question) questions.push(question);
    }
  }
  return questions;
}

function normalizeQuestionPart(value) {
  return normalizeForMatching(value).replace(/[«»"'.!?]/g, "").replace(/\s+/g, " ").trim();
}

function questionComplexity(question) {
  const normalizedFact = normalizeForMatching(question.fact || "");
  if (/\best associe a\b/.test(normalizedFact)) return 1;
  const prompt = normalizeForMatching(question.prompt);
  if (/\ben quelle annee\b/.test(prompt)) return /\bremporte\b|\bgagne\b/.test(prompt) ? 1 : 0;
  if (/\bqui a (?:concu|cree|fonde|invente|dessine|realise|compose|ecrit|produit)\b|\bprofession\b|\bou se situe\b|\bde quelle region\b/.test(prompt)) return 0;
  if (/\bspecialise\b|\bsiege social\b|\bquelle marque\b|\bquelle ecurie\b|\bquel nom porte\b/.test(prompt)) return 1;
  if (/\bpopulation\b|\bfamille botanique\b|\bordre biologique\b|\bgenre botanique\b|\bcombien de places\b/.test(prompt)) return 1;
  return 2;
}

export function createBattleQuestion(
  card,
  allCards,
  questionIndex,
  usedFacts = [],
  random = Math.random,
  usedPrompts = [],
  usedAnswers = [],
  links = [],
) {
  const difficulty = ["Facile", "Moyenne", "Difficile"][Math.min(2, Math.max(0, questionIndex))];
  const sentences = articleSentences(card);
  const previousPromptKeys = new Set(usedPrompts.map(normalizeQuestionPart));
  const previousAnswerKeys = new Set(usedAnswers.map(normalizeQuestionPart));
  const unusedSentences = sentences.filter((sentence) => !usedFacts.includes(sentence));
  const linkCandidates = linkQuestionCandidates(card, allCards, links, difficulty, random);
  const candidates = shuffle(unusedSentences, random)
    .flatMap((fact) => createQuestionsFromFact(card, allCards, fact, difficulty, random))
    .concat(linkCandidates);
  const isFresh = (question) => question
    && !previousPromptKeys.has(normalizeQuestionPart(question.prompt))
    && !previousAnswerKeys.has(normalizeQuestionPart(question.options[question.correctIndex]));
  let freshCandidates = candidates.filter(isFresh);
  if (!freshCandidates.length) {
    freshCandidates = shuffle(sentences, random)
      .flatMap((fact) => createQuestionsFromFact(card, allCards, fact, difficulty, random))
      .concat(linkCandidates)
      .filter(isFresh);
  }
  const selected = freshCandidates
    .sort((first, second) => Math.abs(questionComplexity(first) - Math.min(2, Math.max(0, questionIndex))) - Math.abs(questionComplexity(second) - Math.min(2, Math.max(0, questionIndex))))[0]
  if (selected) return selected;
  const fallbackFacts = sentences.map((sentence) => ({
    fact: sentence,
    answer: compactFact(removeCardTitle(sentence, card.title), 90) || card.title,
  }));
  const freshFallback = fallbackFacts.find(({ answer }) => !previousAnswerKeys.has(normalizeQuestionPart(answer)));
  const fallbackFact = freshFallback || fallbackFacts[questionIndex % Math.max(1, fallbackFacts.length)];
  const fact = fallbackFact?.fact || `${card.title} est le sujet de cette carte.`;
  const answer = fallbackFact?.answer || card.title;
  const options = uniqueOptions(answer, [], [
    "un événement historique lié à ce sujet",
    "une personne associée à ce sujet",
    "un lieu important pour ce sujet",
  ], random);
  const fallbackPrompts = [
    `Quel fait décrit le mieux ${named(card)} ?`,
    `Que sait-on de ${named(card)} ?`,
    `Quel élément est associé à ${named(card)} ?`,
    `Quel aspect de ${named(card)} faut-il retenir ?`,
    `Quelle information peut-on donner sur ${named(card)} ?`,
    `Que peut-on dire de ${named(card)} ?`,
  ];
  const availablePrompts = fallbackPrompts.filter((prompt) => !previousPromptKeys.has(normalizeQuestionPart(prompt)));
  return {
    difficulty,
    prompt: (availablePrompts.length ? availablePrompts : fallbackPrompts)[Math.floor(random() * (availablePrompts.length || fallbackPrompts.length))],
    excerpt: "",
    fact,
    ...options,
  };
}
