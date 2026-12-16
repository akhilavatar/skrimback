/* eslint-disable camelcase */
// Low round 5 (VYA-B31): the "CNG" fuel choice only had an English name, so
// every other language silently fell back to English. Adds the other 12.
exports.shorthands = undefined;

const CNG = {
  hi: "सीएनजी", te: "సీఎన్‌జీ", ta: "சிஎன்ஜி", kn: "ಸಿಎನ್‌ಜಿ", ml: "സിഎൻജി", mr: "सीएनजी",
  bn: "সিএনজি", gu: "સીએનજી", pa: "ਸੀਐਨਜੀ", or: "ସିଏନଜି", as: "চিএনজি", ur: "سی این جی",
};

exports.up = (pgm) => {
  for (const [lang, label] of Object.entries(CNG)) {
    pgm.sql(`INSERT INTO vyapora_labels (kind, ref, lang, label) VALUES ('option', 'fuel.cng', '${lang}', '${label}') ON CONFLICT (kind, ref, lang) DO NOTHING`);
  }
};

exports.down = (pgm) => {
  pgm.sql(`DELETE FROM vyapora_labels WHERE kind = 'option' AND ref = 'fuel.cng' AND lang <> 'en'`);
};
