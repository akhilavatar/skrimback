# Jyotish Mitra starter drafts (round 30)

These Python files hold first drafts of the reading texts, written in our own
words from the classical rules. No book text is copied.

`build.py <lang>` writes `src/services/jyotish/starter/<lang>.ts`. It needs the
current text catalog as JSON (`JYOTISH_CATALOG=/path/catalog.json`) and checks
that every key exists, lengths fit the editor and placement texts have a tone.

The server never publishes these. An editor presses "Load starter drafts" in the
Jyotish editor, which fills only empty slots as drafts. Users see a text only
after the approver approves it. Translations (round 31) must be checked by a
native speaker before approval.
