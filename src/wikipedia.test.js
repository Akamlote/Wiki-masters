import test from "node:test";
import assert from "node:assert/strict";
import { condenseExtract, discoverArticles, discoverRouletteCards, getArticleSummary, getLiveQuizExtract } from "./wikipedia.js";
import { createBattleQuestion } from "../server/battle-questions.js";

test("article text is condensed to four readable sentences and capped", () => {
  assert.equal(
    condenseExtract("Première phrase. Deuxième phrase ! Troisième phrase ? Quatrième phrase."),
    "Première phrase. Deuxième phrase ! Troisième phrase ? Quatrième phrase.",
  );
  assert.ok(condenseExtract("Un mot ".repeat(120)).length <= 540);
  assert.equal(condenseExtract("  "), "");
});

test("an empty saved article summary is fetched from its Wikipedia language", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      query: { pages: { 1: { extract: "Daniel Bélanger est un auteur-compositeur-interprète québécois né à Montréal. En 1983, il forme le groupe Humphrey Salade, puis devient finaliste au concours Rock Envol de Radio-Canada en 1986. Son premier album solo, Les insomniaques s'amusent, paraît en 1992 et est certifié disque de platine au Québec. == Biographie == Le reste de la biographie n'est pas nécessaire." } } },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await getArticleSummary("Daniel Bélanger", "https://fr.wikipedia.org/wiki/Daniel_B%C3%A9langer");
    assert.match(requestedUrl, /^https:\/\/fr\.wikipedia\.org\/w\/api\.php\?/);
    assert.match(result.extract, /Humphrey Salade/);
    assert.match(result.extract, /disque de platine/);
    assert.equal(result.extract.split(". ").length, 4);
    assert.equal(result.extractError, "");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a failed summary request is reported instead of inventing article facts", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("network unavailable"); };
  try {
    const result = await getArticleSummary("Article absent", "https://fr.wikipedia.org/wiki/Article_absent");
    assert.equal(result.extract, "");
    assert.match(result.extractError, /La bibliothèque d’articles est momentanément inaccessible/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("roulette candidates quickly return distinct image-backed article cards", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      query: { pages: {
        1: { pageid: 1, title: "Already owned", fullurl: "https://fr.wikipedia.org/wiki/Already_owned", thumbnail: { source: "https://images.example/owned.jpg" } },
        2: { pageid: 2, title: "No thumbnail", fullurl: "https://fr.wikipedia.org/wiki/No_thumbnail" },
        3: { pageid: 3, title: "New article", fullurl: "https://fr.wikipedia.org/wiki/New_article", pageimage: "New.jpg", thumbnail: { source: "https://images.example/new.jpg" } },
      } },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const cards = await discoverRouletteCards(15, new Set(["1"]));
    const params = new URL(requestedUrl).searchParams;
    assert.equal(params.get("pithumbsize"), "256");
    assert.equal(params.get("grnlimit"), "40");
    assert.deepEqual(cards.map((card) => card.id), ["3"]);
    assert.equal(cards[0].imageUrl, "https://images.example/new.jpg");
    assert.equal(cards[0].extract, "");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("article discovery batches image credits and requests compact thumbnails", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requestedUrls.push(url);
    if (url.searchParams.get("prop") === "imageinfo") {
      return new Response(JSON.stringify({ query: { pages: {
        10: { title: "File:First image.jpg", imageinfo: [{ descriptionurl: "https://commons.example/first", extmetadata: { Artist: { value: "Photographer" }, LicenseShortName: { value: "CC BY" }, LicenseUrl: { value: "https://license.example" } } }] },
        11: { title: "File:Second_image.jpg", imageinfo: [{ descriptionurl: "https://commons.example/second", extmetadata: {} }] },
      } } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ query: { pages: {
      1: { pageid: 1, title: "First", fullurl: "https://fr.wikipedia.org/wiki/First", pageimage: "First image.jpg", thumbnail: { source: "https://images.example/first-256.jpg" }, extract: "Un résumé suffisamment long pour éviter une requête supplémentaire de résumé. ".repeat(5) },
      2: { pageid: 2, title: "Second", fullurl: "https://fr.wikipedia.org/wiki/Second", pageimage: "Second_image.jpg", thumbnail: { source: "https://images.example/second-256.jpg" }, extract: "Un autre résumé suffisamment long pour éviter une requête supplémentaire de résumé. ".repeat(5) },
    } } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const cards = await discoverArticles(2);
    assert.equal(requestedUrls.length, 2);
    assert.equal(requestedUrls[0].searchParams.get("pithumbsize"), "256");
    assert.match(requestedUrls[1].searchParams.get("titles"), /First image\.jpg\|File:Second_image\.jpg/);
    assert.equal(cards[0].imageInfo.artist, "Photographer");
    assert.equal(cards[0].imageInfo.licenseName, "CC BY");
    assert.equal(cards[1].imageInfo.licenseUrl, "https://commons.example/second");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fast article discovery returns without waiting for optional enrichment", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    requestedUrls.push(new URL(String(input)));
    return new Response(JSON.stringify({ query: { pages: {
      1: {
        pageid: 1,
        title: "Fast article",
        fullurl: "https://fr.wikipedia.org/wiki/Fast_article",
        pageimage: "Fast.jpg",
        thumbnail: { source: "https://images.example/fast.jpg" },
        extract: "Un résumé présent directement dans la réponse initiale de Wikipédia. ".repeat(4),
      },
    } } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const cards = await discoverArticles(30, { fast: true });
    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0].searchParams.get("grnlimit"), "30");
    assert.equal(cards[0].imageUrl, "https://images.example/fast.jpg");
    assert.match(cards[0].imageInfoError, /crédit Wikimedia/);
    assert.equal(cards[0].extractError, "");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("live quiz research uses MediaWiki's supported extract size for year pages", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({ query: { pages: { 9933: {
      title: "1510",
      extract: "L’année 1510 est une année commune qui commence un mardi.\n\n== Événements ==\n5 janvier : Pedro Navarro débarque à Bougie avec son armée.\n17 février, Inde : les Portugais prennent Goa au sultan de Bijapur Adil Khan sans combat.\n25 juillet : Pedro Navarro s’empare de Tripoli.\n28 août : échec de Pedro Navarro à la bataille de Djerba.",
    } } } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await getLiveQuizExtract("1510", "https://fr.wikipedia.org/wiki/1510");
    assert.equal(new URL(requestedUrl).searchParams.get("exchars"), "1200");
    assert.match(result.extract, /prennent Goa/);
    assert.equal(result.extractError, "");
    const question = createBattleQuestion({ title: "1510", extract: result.extract }, [], 0, [], () => 0.999999);
    assert.equal(question.prompt, "Que se passe-t-il le 5 janvier 1510 ?");
    assert.match(question.options[question.correctIndex], /débarque à Bougie/);
    assert.equal(question.options.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
