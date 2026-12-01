// The daily history series for YouTube (Thomas, 2026-12-01: "I want one of the youtube uploads everyday to be a part
// of a longer youtube series uploaded as a video not a short. Just one a day but it should cover wars that
// oversimplified has not covered (especially modern wars starting after the 100 years war series)").
// The order: the rest of the Hundred Years' War (Part 1 went up by hand on 2026-12-01), then wars from 1453 on, in
// date order. A big war gets a few parts; each part is its own video of at least five minutes.

export type Episode = {
  /** The id the upload is logged under (yt-history:<id>) and the files are named after. */
  id: string;
  /** The war, as the series names it. Must not be one OverSimplified already made. */
  war: string;
  part: number;
  parts: number;
  /** This part's title, without the war's name. */
  title: string;
  /** The years this part covers. */
  years: string;
  /** What this part must cover, for the script stage. */
  brief: string;
  /** The map region the engine opens on (REGIONS in pipeline/history/engine.js). */
  region: string;
};

/** Wars OverSimplified already has a video on (his channel and its fan wiki, 2026-11-29), lower case. Not to be made. */
export const OVERSIMPLIFIED_COVERED = [
  "world war i", "world war 1", "first world war", "great war",
  "world war ii", "world war 2", "second world war",
  "american revolution", "american revolutionary war", "american war of independence",
  "french revolution", "russian revolution", "russian civil war",
  "napoleonic wars", "napoleon",
  "american civil war", "us civil war",
  "cold war", "cuban missile crisis",
  "punic wars", "first punic war", "second punic war", "third punic war",
  "emu war", "pig war",
  "war of 1812", "mexican-american war", "texas revolution", "haitian revolution",
];

/** True when the war's name is one OverSimplified covered. */
export function coveredByOverSimplified(war: string): boolean {
  const w = war.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  return OVERSIMPLIFIED_COVERED.some((c) => w === c || w.startsWith(c + " ") || w.endsWith(" " + c) || w === `the ${c}`);
}

const ep = (war: string, slug: string, parts: [string, string, string][], region: string): Episode[] =>
  parts.map(([title, years, brief], i) => ({ id: parts.length > 1 ? `${slug}-${i + 1}` : slug, war, part: i + 1, parts: parts.length, title, years, brief, region }));

const HYW: Episode[] = ep("The Hundred Years' War", "hundred-years-war", [
  ["Who Gets France?", "1328-1360", "Made by hand and already posted."],
  ["France Strikes Back", "1360-1399", "Charles V the Wise and Bertrand du Guesclin; refusing big battles and taking back castles one by one; the Black Prince's illness and death; Edward III's last years; Richard II and the Peasants' Revolt of 1381; Charles VI goes mad (the forest of Le Mans, the Ball of the Burning Men); by 1399 England holds little more than Calais and Gascony. End on Henry IV taking England's throne."],
  ["Agincourt", "1399-1422", "Armagnacs against Burgundians in France; Henry V lands in 1415, takes Harfleur, marches through sickness and rain; Agincourt (longbows, mud, French knights packed together); the murder of John the Fearless on the bridge at Montereau (1419); the Treaty of Troyes (1420): Henry is to be the next King of France and marries Catherine; Henry V dies in 1422, weeks before Charles VI."],
  ["Joan of Arc", "1422-1453", "A baby king of both countries (Henry VI); the dauphin stuck at Bourges; the siege of Orleans; Joan of Arc, the voices, Chinon, Orleans relieved (1429), Patay, the crowning at Reims; Joan captured at Compiegne, tried and burned at Rouen (1431); Burgundy switches sides (Arras, 1435); Paris retaken; Formigny (1450) and Castillon (1453), the first battle won by cannon. Wrap up the whole war and what it did to England and France."],
], "france").slice(1);

/** The series, in order. Part 1 of the Hundred Years' War isn't here: it was made by hand. */
export const SERIES: Episode[] = [
  ...HYW,
  ...ep("The Wars of the Roses", "wars-of-the-roses", [
    ["Two Roses", "1453-1471", "Henry VI's breakdown after losing France; Richard of York; St Albans (1455); Margaret of Anjou; Towton in the snow (1461), the bloodiest battle on English soil; Edward IV; Warwick the Kingmaker switches sides; Barnet and Tewkesbury (1471)."],
    ["The Princes in the Tower", "1471-1487", "Edward IV's last years; his sons and their uncle Richard III; the princes vanish; Henry Tudor lands; Bosworth (1485); the Tudor rose; Stoke Field (1487)."],
  ], "britain"),
  ...ep("The Italian Wars", "italian-wars", [
    ["Everybody Wants Italy", "1494-1559", "Charles VIII marches through Italy (1494); Venice, Milan, the Pope and Spain; Pavia (1525) and the French king captured; the Sack of Rome (1527); Francis I and Charles V; how it ends at Cateau-Cambresis (1559)."],
  ], "italy"),
  ...ep("The Thirty Years' War", "thirty-years-war", [
    ["Out of the Window", "1618-1630", "The Defenestration of Prague; the Winter King; White Mountain (1620); Wallenstein's huge private army; Denmark joins and loses."],
    ["The Lion of the North", "1630-1648", "Gustavus Adolphus of Sweden; the sack of Magdeburg; Breitenfeld; Lutzen; France joins against fellow Catholics; the Peace of Westphalia (1648) and what it changed."],
  ], "central-europe"),
  ...ep("The English Civil War", "english-civil-war", [
    ["King versus Parliament", "1642-1651", "Charles I and Parliament; Edgehill; Cavaliers and Roundheads; Oliver Cromwell and the New Model Army; Naseby; the king put on trial and beheaded (1649); Cromwell's rule; the Restoration in short."],
  ], "britain"),
  ...ep("The Great Northern War", "great-northern-war", [
    ["Peter and Charles", "1700-1721", "Charles XII of Sweden, a teenager, beats three countries at once; Narva; Peter the Great builds St Petersburg; Poltava (1709); Charles hides in the Ottoman Empire; Sweden's empire ends at Nystad (1721)."],
  ], "balticsea"),
  ...ep("The Seven Years' War", "seven-years-war", [
    ["The First World War, Really", "1756-1763", "Fighting on five continents; Frederick the Great against Austria, France and Russia; the miracle of the House of Brandenburg; Plassey in India; Quebec and the Plains of Abraham; the Treaty of Paris (1763)."],
  ], "europe"),
  ...ep("The Opium Wars", "opium-wars", [
    ["Tea, Silver and Opium", "1839-1860", "Britain's tea habit and its silver problem; opium from India; Lin Zexu destroys the opium at Humen; the steamship Nemesis; the Treaty of Nanking and Hong Kong; the Second Opium War and the burning of the Summer Palace (1860)."],
  ], "china"),
  ...ep("The Crimean War", "crimean-war", [
    ["The Charge of the Light Brigade", "1853-1856", "Russia, the Ottomans, keys to a church in Bethlehem; Britain and France join; Sevastopol; Balaclava and the Charge of the Light Brigade; Florence Nightingale; the first war with photographs and telegraph news."],
  ], "eastern-europe"),
  ...ep("The Paraguayan War", "paraguayan-war", [
    ["Paraguay Against Everyone", "1864-1870", "Francisco Solano Lopez; Paraguay fights Brazil, Argentina and Uruguay at once; Riachuelo; Curupayty; the long retreat; Paraguay loses most of its men."],
  ], "la-plata"),
  ...ep("The Franco-Prussian War", "franco-prussian-war", [
    ["Making Germany", "1870-1871", "Bismarck and the Ems telegram; Napoleon III; railways and Krupp guns; Sedan and the emperor captured; the siege of Paris (they ate the zoo); the German Empire declared at Versailles; the Paris Commune in short."],
  ], "germany"),
  ...ep("The Anglo-Zanzibar War", "anglo-zanzibar-war", [
    ["The Shortest War in History", "1896", "The sultan dies; Khalid takes the palace; the British ultimatum; 38 to 45 minutes of shelling; the yacht HHS Glasgow sunk; Khalid flees to the German consulate; Zanzibar is billed for the shells."],
  ], "africa"),
  ...ep("The Boer War", "boer-war", [
    ["Gold and Commandos", "1899-1902", "Gold on the Witwatersrand; the Jameson Raid; Boer commandos besiege Ladysmith, Kimberley and Mafeking; Black Week; Lord Roberts and Kitchener; guerrilla war, scorched earth and the concentration camps; Vereeniging (1902)."],
  ], "southern-africa"),
  ...ep("The Russo-Japanese War", "russo-japanese-war", [
    ["The Fleet That Sailed Around the World", "1904-1905", "Korea and Manchuria; the surprise attack at Port Arthur; the siege of Port Arthur; Mukden; Russia's Baltic Fleet sails 18,000 miles and fires at British fishing boats on the way; Tsushima; Teddy Roosevelt's Treaty of Portsmouth; 1905 in Russia."],
  ], "east-asia"),
  ...ep("The Balkan Wars", "balkan-wars", [
    ["The Powder Keg", "1912-1913", "The Balkan League against the Ottomans; Kirk Kilisse and Kumanovo; Adrianople; the allies turn on each other in the Second Balkan War; Bulgaria loses; how it set up 1914 (stop before World War One starts)."],
  ], "balkans"),
  ...ep("The Spanish Civil War", "spanish-civil-war", [
    ["Rehearsal", "1936-1939", "The Second Republic; the generals' coup; Franco and the airlift from Morocco; the International Brigades; Guernica; the siege of Madrid; the Ebro; Franco wins and rules until 1975."],
  ], "iberia"),
  ...ep("The Winter War", "winter-war", [
    ["Finland in the Snow", "1939-1940", "Stalin asks for Finnish land; the Soviet invasion; ski troops, the Mannerheim Line, Molotov cocktails, Simo Hayha; Suomussalmi; the Moscow Peace. Keep World War Two itself out."],
  ], "scandinavia"),
  ...ep("The Korean War", "korean-war", [
    ["The 38th Parallel", "1950-1953", "Korea split in 1945; the North invades; Pusan perimeter; MacArthur's landing at Inchon; up to the Yalu; China enters; Chosin Reservoir; Truman fires MacArthur; stalemate and the armistice of 1953, still no peace treaty."],
  ], "korea"),
  ...ep("The Vietnam War", "vietnam-war", [
    ["Dien Bien Phu", "1945-1964", "Ho Chi Minh; the French war and Dien Bien Phu (1954); the country split at Geneva; Diem in the South; the Viet Cong; the Gulf of Tonkin (1964)."],
    ["Escalation", "1965-1968", "Rolling Thunder; half a million US troops; helicopters and the Ho Chi Minh Trail; search and destroy; the Tet Offensive; Khe Sanh; protests at home."],
    ["The Fall of Saigon", "1969-1975", "Nixon and Vietnamization; Cambodia; Kent State; the Paris Peace Accords (1973); the US leaves; the North's final push; helicopters off the roof in Saigon (1975)."],
  ], "vietnam"),
  ...ep("The Six-Day War", "six-day-war", [
    ["Six Days", "1967", "The build-up in May 1967; Egypt closes the Straits of Tiran; Israel's air strike that opens the war; Sinai; Jerusalem and the West Bank; the Golan Heights; what changed on the map. Fair and factual to every side."],
  ], "middle-east"),
  ...ep("The Football War", "football-war", [
    ["War Over a Football Match", "1969", "El Salvador and Honduras; land and migrants; three World Cup qualifiers; four days of war with old propeller planes; how the football was only the spark."],
  ], "caribbean"),
  ...ep("The Falklands War", "falklands-war", [
    ["The Islands at the End of the World", "1982", "Argentina's junta lands on the Falklands; Thatcher sends a task force 8,000 miles; the Belgrano; Exocet missiles and HMS Sheffield; San Carlos; Goose Green; Mount Longdon; Stanley surrenders; the junta falls."],
  ], "falklands"),
  ...ep("The Iran-Iraq War", "iran-iraq-war", [
    ["Eight Years of Trenches", "1980-1988", "Saddam Hussein invades after Iran's revolution; Khorramshahr; human-wave attacks; chemical weapons; the Tanker War in the Gulf; the war of the cities; the ceasefire of 1988 with the border where it started."],
  ], "middle-east"),
  ...ep("The Gulf War", "gulf-war", [
    ["One Hundred Hours", "1990-1991", "Iraq invades Kuwait; the coalition; Desert Shield; the air war and stealth planes; Scud missiles; the 100-hour ground war and the left hook; the Highway of Death; the burning oil wells."],
  ], "middle-east"),
];

/** The next episode: the first in the series not yet posted or refused for good. */
export function nextEpisode(done: Set<string>): Episode | null {
  return SERIES.find((e) => !done.has(e.id)) ?? null;
}

/** "Part 2 of 4" or "" for a one-part war. */
export const partLabel = (e: Episode) => (e.parts > 1 ? `Part ${e.part}` : "");
/** The full YouTube title: "The Opium Wars: Tea, Silver and Opium" or "The Vietnam War, Part 2: Escalation". */
export const videoTitleOf = (e: Episode) => `${e.war}${e.parts > 1 ? `, Part ${e.part}` : ""}: ${e.title}`;
/** The part after this one in the same war, if any, for the outro. */
export const nextPart = (e: Episode): Episode | null => SERIES.find((x) => x.war === e.war && x.part === e.part + 1) ?? null;
/** The episode after this one in the series. */
export const following = (e: Episode): Episode | null => SERIES[SERIES.findIndex((x) => x.id === e.id) + 1] ?? null;
