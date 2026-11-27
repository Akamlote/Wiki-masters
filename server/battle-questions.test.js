import assert from "node:assert/strict";
import test from "node:test";
import { createBattleQuestion } from "./battle-questions.js";

const articles = [
  {
    title: "Équipe de basketball",
    extract: "L'équipe de basketball est une équipe fondée en 1947 à Lyon. Elle remporte son premier championnat national en 1952. Le club joue ses matchs à domicile dans une salle de 6 000 places.",
  },
  {
    title: "Voiture électrique",
    extract: "La voiture électrique est un modèle présenté au public en 2018. Sa batterie offre une autonomie importante pour les trajets quotidiens.",
  },
  {
    title: "Club de football",
    extract: "Le club de football est un club sportif fondé par Jean Dupont en 1902 à Marseille.",
  },
  {
    title: "Train régional",
    extract: "Ce train régional est un train assurant la liaison entre plusieurs villes depuis 1976.",
  },
];

const stableRandom = () => 0.999999;

test("three distinct quiz questions name the chosen card directly and test real facts from its article", () => {
  const [team] = articles;
  const easy = createBattleQuestion(team, articles, 0, [], stableRandom);
  const medium = createBattleQuestion(team, articles, 1, [easy.fact], stableRandom);
  const hard = createBattleQuestion(team, articles, 2, [easy.fact, medium.fact], stableRandom);

  assert.equal(easy.difficulty, "Facile");
  assert.equal(easy.prompt, "En quelle année « Équipe de basketball » a-t-elle été fondée ?");
  assert.equal(easy.options[easy.correctIndex], "1947");
  assert.equal(easy.excerpt, "");

  assert.equal(medium.difficulty, "Moyenne");
  assert.equal(medium.prompt, "En quelle année « Équipe de basketball » a-t-elle remporté son premier championnat national ?");
  assert.equal(medium.options[medium.correctIndex], "1952");

  assert.equal(hard.difficulty, "Difficile");
  assert.equal(hard.prompt, "Combien de places compte la salle où joue « Équipe de basketball » ?");
  assert.equal(hard.options[hard.correctIndex], "6 000");
  assert.equal(new Set([easy.fact, medium.fact, hard.fact]).size, 3);
  for (const question of [easy, medium, hard]) {
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
    assert.ok(Number.isInteger(question.correctIndex));
    assert.match(question.prompt, /\?$/);
    assert.ok(question.prompt.includes(team.title));
  }
});

test("creator questions name the card and ask who made it", () => {
  const car = {
    title: "Citroën DS",
    extract: "La Citroën DS est une automobile présentée au public en 1955. Ce modèle a été conçu par Flaminio Bertoni pour le constructeur Citroën.",
  };
  const first = createBattleQuestion(car, [...articles, car], 0, [], stableRandom);
  const creatorQuestion = createBattleQuestion(car, [...articles, car], 1, [first.fact], stableRandom);

  assert.equal(first.prompt, "En quelle année « Citroën DS » a-t-il été présenté ?");
  assert.equal(first.options[first.correctIndex], "1955");
  assert.equal(creatorQuestion.prompt, "Qui a conçu « Citroën DS » ?");
  assert.equal(creatorQuestion.options[creatorQuestion.correctIndex], "Flaminio Bertoni");
  assert.ok(creatorQuestion.prompt.includes(car.title));
  assert.ok(creatorQuestion.options.every((option) => !option.includes("Citroën DS")));
  assert.equal(creatorQuestion.excerpt, "");
  assert.equal(creatorQuestion.options.length, 4);
});

test("city cards get questions phrased around the city's real name (founding year, founder)", () => {
  const city = {
    title: "Lugdunia",
    extract: "Lugdunia a été fondée en 1600. Elle a été fondée par les Romains. Lugdunia est une commune française située dans la région Rhône-Alpes.",
  };
  const first = createBattleQuestion(city, [...articles, city], 0, [], stableRandom);
  const second = createBattleQuestion(city, [...articles, city], 1, [first.fact], stableRandom);

  assert.equal(first.prompt, "En quelle année « Lugdunia » a-t-elle été fondée ?");
  assert.equal(first.options[first.correctIndex], "1600");
  assert.equal(second.prompt, "Qui a fondé « Lugdunia » ?");
  assert.equal(second.options[second.correctIndex], "les Romains");
  for (const question of [first, second]) {
    assert.match(question.prompt, /\?$/);
    assert.ok(question.prompt.includes(city.title));
    assert.equal(question.options.length, 4);
  }
});

test("frog-style animal cards get questions named after the card itself", () => {
  const frog = {
    title: "Grenouille B",
    extract: "La grenouille B est un animal amphibien originaire des forêts tropicales d'Asie du Sud-Est. Cette espèce fleurit... non, cet amphibien est connu depuis 1875.",
  };
  const question = createBattleQuestion(frog, [...articles, frog], 0, [], stableRandom);
  assert.ok(question.prompt.includes("Grenouille B"));
  assert.match(question.prompt, /\?$/);
});

test("biography cards get questions about birth year and profession, named after the person", () => {
  const person = {
    title: "Marie Dupont",
    extract: "Marie Dupont est une physicienne française. Elle est née le 3 mars 1934 à Lyon. Elle a reçu un prix international en 1972 pour ses travaux.",
  };
  const [professionFact, birthFact, prizeFact] = person.extract.match(/[^.!?]+[.!?]+/g).map((part) => part.trim());
  const profession = createBattleQuestion(person, [...articles, person], 0, [birthFact, prizeFact], stableRandom);
  const birthYear = createBattleQuestion(person, [...articles, person], 1, [professionFact, prizeFact], stableRandom);

  assert.equal(profession.prompt, "Quelle est la profession de « Marie Dupont » ?");
  assert.equal(profession.options[profession.correctIndex], "physicienne française");
  assert.equal(birthYear.prompt, "En quelle année « Marie Dupont » est-elle née ?");
  assert.equal(birthYear.options[birthYear.correctIndex], "1934");
  for (const question of [birthYear, profession]) {
    assert.match(question.prompt, /\?$/);
    assert.ok(question.prompt.includes(person.title));
    assert.equal(question.options.length, 4);
    assert.equal(question.excerpt, "");
  }
});

test("generated questions name the subject directly and never use the vague true-statement fallback", () => {
  const card = {
    title: articles[1].title,
    extract: "Sa batterie offre une autonomie importante pour les trajets quotidiens.",
  };
  const question = createBattleQuestion(card, articles, 0, [], stableRandom);

  assert.equal(question.prompt, "Que fournit la batterie de « Voiture électrique » ?");
  assert.equal(question.options[question.correctIndex], "une autonomie importante pour les trajets quotidiens");
  assert.equal(question.options.length, 4);
  assert.doesNotMatch(question.prompt, /quelle affirmation est vraie/i);
});

test("the same card produces different questions in different battles instead of always the same one", () => {
  const city = {
    title: "Lugdunia",
    extract: "Lugdunia a été fondée en 1600. Elle a été fondée par les Romains. Lugdunia est une commune française située dans la région Rhône-Alpes. La ville accueille un festival historique chaque été.",
  };
  const seeds = [0.01, 0.4, 0.75, 0.95];
  const prompts = seeds.map((seed) => createBattleQuestion(city, [...articles, city], 0, [], () => seed).prompt);
  assert.ok(new Set(prompts).size > 1, "varying the random seed should vary which fact the opening question is built from");
});

test("previous questions and answers are excluded when generating another battle question", () => {
  const city = {
    title: "Lugdunia",
    extract: "Lugdunia a été fondée en 1600. Elle a été fondée par les Romains. Lugdunia est une commune française située dans la région Rhône-Alpes. La ville accueille un festival historique chaque été.",
  };
  const first = createBattleQuestion(city, [...articles, city], 0, [], stableRandom);
  const second = createBattleQuestion(city, [...articles, city], 0, [], stableRandom, [first.prompt], [first.options[first.correctIndex]]);
  assert.notEqual(second.prompt, first.prompt);
  assert.notEqual(second.options[second.correctIndex], first.options[first.correctIndex]);
  assert.doesNotMatch(second.prompt, /quelle affirmation est vraie/i);
});

test("Cereus quiz asks about taxonomy and article facts, naming the card directly", () => {
  const cereus = {
    title: "Cereus",
    extract: "Cereus est un genre de plantes à fleurs de la famille des Cactaceae. Ces cactus sont originaires des régions tropicales d'Amérique du Sud. Plusieurs espèces de Cereus fleurissent durant la nuit.",
  };
  const first = createBattleQuestion(cereus, [...articles, cereus], 0, [], stableRandom);
  const second = createBattleQuestion(cereus, [...articles, cereus], 1, [first.fact], stableRandom);
  const third = createBattleQuestion(cereus, [...articles, cereus], 2, [first.fact, second.fact], stableRandom);

  assert.equal(first.prompt, "De quelle région « Cereus » est-elle originaire ?");
  assert.equal(first.options[first.correctIndex], "régions tropicales d'Amérique du Sud");
  assert.equal(second.prompt, "À quelle famille botanique appartient « Cereus » ?");
  assert.equal(second.options[second.correctIndex], "Cactaceae");
  assert.equal(third.prompt, "À quel moment « Cereus » fleurit-elle le plus souvent ?");
  assert.equal(third.options[third.correctIndex], "la nuit");
  for (const question of [first, second, third]) {
    assert.match(question.prompt, /\?$/);
    assert.ok(question.prompt.includes(cereus.title));
    assert.equal(question.options.length, 4);
    assert.equal(question.excerpt, "");
  }
  assert.equal(new Set([first.fact, second.fact, third.fact]).size, 3);
});

test("film and vehicle questions target concrete details from their own article", () => {
  const film = {
    title: "Les Étoiles",
    extract: "Les Étoiles est un film réalisé par Camille Martin. Le film met en scène une pilote qui traverse le désert.",
  };
  const car = {
    title: "Voiture A",
    extract: "La Voiture A est un modèle sportif. Elle est équipée d'un moteur six cylindres.",
  };
  const filmQuestion = createBattleQuestion(film, [film, ...articles], 0, [], stableRandom);
  const carQuestion = createBattleQuestion(car, [car, ...articles], 2, [], stableRandom);
  assert.equal(filmQuestion.prompt, "Qui a réalisé « Les Étoiles » ?");
  assert.equal(filmQuestion.options[filmQuestion.correctIndex], "Camille Martin");
  assert.equal(carQuestion.prompt, "Quel moteur équipe « Voiture A » ?");
  assert.equal(carQuestion.options[carQuestion.correctIndex], "six cylindres");
  for (const question of [filmQuestion, carQuestion]) {
    assert.ok(question.prompt.includes(question === filmQuestion ? film.title : car.title));
    assert.doesNotMatch(question.prompt, /quelle affirmation est vraie/i);
  }
});

test("an article without recognized templates still receives a card-specific multiple-choice question", () => {
  const card = {
    title: "Sujet sans faits",
    extract: "Cet article présente plusieurs informations générales sur un sujet sans détail vérifiable.",
  };
  const question = createBattleQuestion(card, [card], 0, [], stableRandom);
  assert.equal(question.unavailable, undefined);
  assert.equal(question.options.length, 4);
  assert.match(question.prompt, /Sujet sans faits/);
  assert.match(question.options[question.correctIndex], /informations générales/);
  assert.doesNotMatch(question.prompt, /caractéristique|particularité|affirmation|information essentielle/i);
});

test("long Wikipedia sentences remain available as direct, card-specific facts", () => {
  const card = {
    title: "Ville aux longues notices",
    extract: "Ville aux longues notices a été fondée en 1642 après une longue période de conflits régionaux qui a profondément modifié les échanges commerciaux et la vie politique locale, dont les conséquences se sont encore fait sentir pendant plusieurs décennies dans les archives administratives et sur les routes reliant les villages voisins.",
  };
  const question = createBattleQuestion(card, [card], 0, [], stableRandom);
  assert.equal(question.unavailable, undefined);
  assert.match(question.prompt, /Ville aux longues notices/);
  assert.match(question.prompt, /En quelle année/);
  assert.equal(question.options[question.correctIndex], "1642");
});

test("a masculine accented word ('fondé', 'décédé'…) directly followed by a space is still detected", () => {
  // JS's \b only treats ASCII letters as word characters, so "fondé en 1960" (an accented
  // letter immediately followed by a space) used to silently fail to match — this locks the
  // Unicode-aware boundary fix in place.
  const card = {
    title: "Usine discrète",
    extract: "Usine discrète a été fondé en 1960 par un groupe d'ouvriers locaux après plusieurs années de projets.",
  };
  const question = createBattleQuestion(card, [card], 0, [], stableRandom);
  assert.equal(question.unavailable, undefined);
  assert.match(question.prompt, /En quelle année/);
  assert.equal(question.options[question.correctIndex], "1960");
});

test("a city with only a century (no exact year) still gets a precise, answerable question", () => {
  const card = {
    title: "Ielabouga",
    extract:
      "Ielabouga est une ville de la république du Tatarstan, en Russie. Sa population s'élevait à 73 817 habitants en 2017. Dans la seconde moitié du XVIe siècle, un village russe a été fondé au même endroit. C'est également le lieu de sépulture de la poétesse Marina Tsvétaïéva.",
  };
  const usedPrompts = [];
  const usedAnswers = [];
  const questions = [0, 1, 2].map((index) => {
    const question = createBattleQuestion(card, [card], index, [], stableRandom, usedPrompts, usedAnswers);
    usedPrompts.push(question.prompt);
    usedAnswers.push(question.options[question.correctIndex]);
    return question;
  });
  for (const question of questions) {
    assert.equal(question.unavailable, undefined);
    assert.equal(question.options.length, 4);
  }
  const prompts = questions.map((question) => question.prompt);
  assert.equal(new Set(prompts).size, 3);
  assert.ok(questions.some((question) => /siècle/i.test(question.prompt)));
  assert.ok(questions.some((question) => /population/i.test(question.prompt)));
  assert.ok(questions.some((question) => /poétesse/i.test(question.prompt)));
});

test("a year card such as 1510 asks about a documented event from that year", () => {
  const card = {
    title: "1510",
    extract: "L’année 1510 est une année commune qui commence un mardi. 5 janvier : le général espagnol Pedro Navarro débarque à Bougie avec 5 000 hommes et s’empare de la ville le lendemain. 17 février, Inde : les Portugais d’Afonso de Albuquerque prennent Goa au sultan de Bijapur Adil Khan sans combat. 25 juillet : Pedro Navarro s’empare de Tripoli. 28 août : échec de Pedro Navarro à la bataille de Djerba. Début novembre : Martín Fernández de Enciso fonde Santa María la Antigua del Darién, première colonie espagnole sur le continent américain.",
  };
  const questions = [];
  for (let index = 0; index < 3; index += 1) {
    questions.push(createBattleQuestion(card, [card], index, questions.map((item) => item.fact), stableRandom));
  }
  assert.equal(questions[0].prompt, "Que se passe-t-il le 5 janvier 1510 ?");
  assert.match(questions[1].prompt, /17 février 1510/);
  assert.match(questions[1].options[questions[1].correctIndex], /prennent Goa/);
  assert.equal(new Set(questions.map((item) => item.fact)).size, 3);
  for (const question of questions) {
    assert.equal(question.unavailable, undefined);
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
    assert.match(question.prompt, /1510/);
  }
});

test("Prodrive gets three specific questions from its real article facts", () => {
  const prodrive = {
    title: "Prodrive",
    extract: "Prodrive est une société anglaise, fondée en 1984 par David Richards, spécialisée dans la préparation automobile et le sport automobile. Son siège social est à Banbury en Grande-Bretagne. Prodrive est notamment chargée de l'engagement officiel de voitures Subaru en championnat du monde des rallyes et de Ferrari et Aston Martin en endurance. Elle devait également être au départ du championnat du monde de Formule 1 2008 sous le nom de Prodrive F1 Team mais le projet avorta. En 2004, Aston Martin et Prodrive créent l'écurie de course automobile Aston Martin Racing. Le 12 mars 2007, Prodrive rachète Aston Martin au constructeur automobile américain Ford. En 2011, Prodrive fait son retour en rallye avec Mini.",
  };
  const questions = [];
  for (let index = 0; index < 3; index += 1) {
    questions.push(createBattleQuestion(prodrive, [prodrive], index, questions.map((item) => item.fact), stableRandom));
  }
  assert.equal(new Set(questions.map((item) => item.fact)).size, 3);
  for (const question of questions) {
    assert.equal(question.unavailable, undefined);
    assert.ok(question.prompt.includes("Prodrive"));
    assert.equal(question.options.length, 4);
    assert.doesNotMatch(question.prompt, /aucun fait|vérification complémentaire|information de l’article/i);
  }
  assert.ok(questions.some((question) => /1984|David Richards|Banbury|Subaru|Aston Martin Racing|Ford/.test(question.options[question.correctIndex])));
});

test("Karl Mauch always gets distinct questions about facts in his biography", () => {
  const person = {
    title: "Karl Mauch",
    extract: "Karl Gottlieb Mauch (né le 7 mai 1837 à Kernen im Remstal, mort le 4 avril 1875 à Stuttgart) est un géologue et explorateur allemand. Il a principalement exploré le sud de l’Afrique. En 1871, c’est lui qui a découvert les ruines de ce que l’on appellera plus tard le Grand Zimbabwe, cinq ans après avoir fait la découverte des premières mines dans le Transvaal. Il considérait que ces ruines étaient les restes de la cité biblique d’Ophir, la cité d’origine de l’or donné par la reine de Saba au roi Salomon.",
  };
  const questions = [];
  for (let index = 0; index < 3; index += 1) {
    questions.push(createBattleQuestion(person, [person], index, questions.map((item) => item.fact), stableRandom));
  }
  for (const question of questions) {
    assert.equal(question.unavailable, undefined);
    assert.ok(question.prompt.includes("Karl Mauch"));
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
    assert.ok(question.correctIndex >= 0);
  }
  assert.equal(new Set(questions.map((question) => question.options[question.correctIndex])).size, 3);
  assert.ok(questions.some((question) => /géologue et explorateur allemand/.test(question.options[question.correctIndex])));
  assert.ok(questions.some((question) => /sud de l’Afrique/.test(question.options[question.correctIndex])));
  assert.ok(questions.some((question) => /Grand Zimbabwe/.test(question.options[question.correctIndex])));
});

test("year event dates from the English article are turned into natural French questions", () => {
  const card = {
    title: "1510",
    extract: "January 5: Pedro Navarro lands at Bougie with his army. February 17, India: the Portuguese take Goa from Adil Khan of Bijapur without a fight. July 25: Pedro Navarro captures Tripoli. August 28: Pedro Navarro is defeated at the Battle of Djerba.",
  };
  const question = createBattleQuestion(card, [card], 0, [], stableRandom);
  assert.match(question.prompt, /5 janvier 1510/);
  assert.match(question.options[question.correctIndex], /lands at Bougie/);
});

test("Wikipedia's own article links generate extra, highly varied card-specific questions", () => {
  const card = {
    title: "Ielabouga",
    extract: "Ielabouga est une ville de la république du Tatarstan, en Russie. Sa population s'élevait à 73 817 habitants en 2017.",
  };
  const links = ["Tatarstan", "Russie", "Ivan Chichkine", "Marina Tsvétaïéva", "Raïon", "Volga"];
  const otherCards = [{ title: "Paris" }, { title: "Tokyo" }, { title: "Albert Einstein" }];
  const usedPrompts = [];
  const usedAnswers = [];
  const questions = [0, 1, 2].map((index) => {
    const question = createBattleQuestion(card, [card, ...otherCards], index, [], stableRandom, usedPrompts, usedAnswers, links);
    usedPrompts.push(question.prompt);
    usedAnswers.push(question.options[question.correctIndex]);
    return question;
  });
  for (const question of questions) {
    assert.equal(question.unavailable, undefined);
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
  }
  // At least one of the three questions should be a link-based question, naming a real linked
  // subject as its correct answer rather than always falling back to the same fact templates.
  assert.ok(questions.some((question) => links.includes(question.options[question.correctIndex])));
});

test("link-based decoys never include another real link from the same article (avoids a multi-correct question)", () => {
  const card = {
    title: "Exemple",
    extract: "Exemple est un article de démonstration utilisé uniquement pour ce test.",
  };
  const links = ["Sujet lié un", "Sujet lié deux", "Sujet lié trois", "Sujet lié quatre"];
  const question = createBattleQuestion(card, [card], 1, [], stableRandom, [], [], links);
  if (links.includes(question.options[question.correctIndex])) {
    const decoys = question.options.filter((_, index) => index !== question.correctIndex);
    for (const decoy of decoys) {
      assert.equal(links.includes(decoy), false);
    }
  }
});
