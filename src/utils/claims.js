/**
 * "Done! I added Netflix" when nothing was saved. The AI only proposes: a change is saved by a tap on
 * its card. So with no card such a sentence is untrue, and with a card it's untrue until the tap.
 *  - claimsUnmadeChange: the server's check (functions/api/ai.js), so another model can answer.
 *  - honestReply: the app's last check, once it knows which cards fit their data.
 */
const CHANGED = '(?:added|logged|saved|recorded|created|entered|removed|deleted|cancell?ed|updated|changed|corrected|fixed|renamed|moved|set|put|marked|adjusted|increased|raised|lowered|reduced)';
const NOT_SUMS = '(?! (?:up|together|aside|out)\\b)';
const CLAIMS = [
  // Saying their own words back ("You used up $1,200 from your starter fund") as if that did it.
  /^(?:(?:ok(?:ay)?|sure|got it|great)[\s,.!]*)?you(?:['’]ve| have)? (?:just )?(?:used|took|taken|spent|moved|withdrew|put|added|paid|changed)\b[^.!?]*\$\s?\d/i,
  new RegExp(`\\b(?:i|we)(?:['’]ve| have)?(?: just| now| also| gone ahead and| went ahead and)* ${CHANGED}\\b${NOT_SUMS}`, 'i'),
  new RegExp(`\\b(?:has|have|['’]s|['’]ve) (?:now |just )?been (?:successfully )?${CHANGED}\\b`, 'i'),
  new RegExp(`\\b(?:is|are|['’]s|['’]re) now (?:${CHANGED}|on your list|in your (?:list|app|bills|budget|debts))\\b`, 'i'),
  /\b(?:is|are|['’]s|['’]re) (?:now |all )*set up\b/i,
  /^(?:ok(?:ay)?|sure|great|perfect|got it|yes)?[\s,.!]*(?:all )?(?:done|all set)\b/i,
  new RegExp(`^(?:successfully )?${CHANGED}\\b(?! (?:up|together|aside|to|by|out)\\b)`, 'i'),
];
/** What only the assistant itself could have done. "Rent has been added" can be about something they did. */
const I_DID = new RegExp(`\\b(?:i|we)(?:['’]ve| have)?(?: just| now| also| gone ahead and| went ahead and)* (?:added|logged|saved|recorded|created|entered|removed|deleted|cancell?ed|updated|changed|corrected|renamed|marked)\\b${NOT_SUMS}`, 'i');
/** "Your phone bill is $65 now", "is now $65". */
const IS_NOW = /\b(?:is|are) (?:now|updated to|set to) \$?(\d[\d,]*(?:\.\d+)?)|\b(?:is|are) \$?(\d[\d,]*(?:\.\d+)?)(?: (?:a|per|every) \w+)? now\b/i;
// Before the claim in the same sentence: "nothing has been added", "once I've added it".
const NOT_A_CLAIM = /\b(?:nothing|not|never|no|once|after|if|when|until|unless|before|already)\b|n['’]t\b/i;
// The person asks for a change, tells the app something to log or a new amount, or says yes to an offer.
export const ASKS_CHANGE = /\b(?:add|log|save|record|create|enter|remove|delete|cancel|update|change|correct|fix|rename|move|set|put|mark|adjust|increase|raise|lower|reduce|track|include|make it|get rid of|take off)\b|\bi(?:['’]ve)?(?: just)? (?:bought|spent|paid|got|opened|earned|received|used|took|moved|withdrew|cancell?ed)\b|\b(?:is|are|costs?|(?:went|goes|go) (?:up|down) to|should be) (?:now |only )*\$?\d[\d,.]*\b(?! ?%?\s*(?:of|days?|weeks?|months?)\b)|\bnow \$?\d|^\s*(?:yes|yeah|yep|yup|sure|ok|okay|please|do it|go ahead)\b/i;
// "Did you add Netflix?" is about the past, so "Yes, it's been added" can be true.
const ASKS_ABOUT_PAST = /^\s*(?:so |and |ok |wait )?(?:did|have|has|was|were|is|are|when|why|what|which|who|how|where)\b/i;

const asksChange = (asked) => ASKS_CHANGE.test(asked) && !ASKS_ABOUT_PAST.test(asked) && !(/\?\s*$/.test(asked) && !/^\W*(?:can|could|will|would) you\b/i.test(asked));
const splits = (line) => line.split(/(?<=[.!?])\s+/);
const hits = (sentence, patterns) => patterns.some((re) => {
  const hit = re.exec(sentence);
  return hit && !/\balready\b/i.test(sentence) && !NOT_A_CLAIM.test(sentence.slice(0, hit.index)) && !(re === I_DID && /\b(?:together|total|sum|come to|comes to)\b|: ?\$/i.test(sentence));
});
/** Their own new amount said back as if it's in the app. */
const saysItBack = (sentence, asked) => {
  const m = IS_NOW.exec(sentence);
  const n = m && Number((m[1] ?? m[2]).replace(/,/g, ''));
  return Boolean(m) && !NOT_A_CLAIM.test(sentence.slice(0, m.index))
    && (asked == null || (asked.match(/\d[\d,]*(?:\.\d+)?/g) || []).some((x) => Number(x.replace(/,/g, '')) === n));
};

/** True when a reply says a change was made but carries no proposal, so nothing changed. */
export function claimsUnmadeChange(chat, turns) {
  if (!chat || chat.proposals?.length) return false;
  const asked = (turns || []).filter((t) => t.role === 'user').at(-1)?.content || '';
  const all = chat.reply.split('\n').flatMap(splits);
  if (asksChange(asked)) return all.some((s) => hits(s, CLAIMS) || saysItBack(s, asked));
  // A plain question. Later in a chat it can be about something saved earlier: the app knows (honestReply).
  return !/^\W*(?:so |and |ok |wait )?(?:did|have|has|was|were)\b/i.test(asked) && !(turns || []).some((t) => t.role === 'assistant') && all.some((s) => hits(s, [I_DID]));
}

const drop = (reply, bad) => String(reply || '').split('\n')
  .map((line) => (line.trim() ? splits(line).filter((s) => !bad(s)).join(' ') : line))
  .filter((line) => !/^\s*[-•*]?\s*$/.test(line)).join('\n').trim();

/** The reply without "I added it" sentences: for a chat where nothing has been saved. */
export const withoutClaims = (reply) => drop(reply, (s) => hits(s, [I_DID]));

export const UNCHANGED_NOTE = 'Nothing changed in your app. I couldn’t work out the change. Try it with a name and an amount, like “Starter fund is $300 now”.';

/**
 * The words to show with the cards that are really shown. `savedAny`: something was saved in this
 * chat, so "I added it" can be true for a plain question. `dropped`: a change didn't fit their data.
 */
export function honestReply({ reply, proposals = [] }, { question = '', savedAny = false, dropped = false } = {}) {
  if (proposals.length) {
    const rest = drop(reply, (s) => hits(s, CLAIMS) || saysItBack(s));
    if (/\btap\b/i.test(rest)) return rest;
    if (rest === String(reply || '').trim() && rest) return rest;
    const kinds = proposals.map((p) => p.kind);
    const button = kinds.every((k) => k.startsWith('add_')) ? 'Add' : kinds.every((k) => k.startsWith('delete_')) ? 'Remove' : kinds.some((k) => /^(?:add|delete)_/.test(k)) ? 'the button' : 'Save';
    return `${rest ? `${rest}\n` : ''}Check ${proposals.length > 1 ? 'each one' : 'it'}, then tap ${button}.`;
  }
  if (claimsUnmadeChange({ reply, proposals: [] }, [{ role: 'user', content: question }]) && (asksChange(question) || !savedAny)) {
    return asksChange(question) ? UNCHANGED_NOTE : withoutClaims(reply) || UNCHANGED_NOTE;
  }
  // The AI meant a change, but it doesn't fit anything in the app: "Tap Add" would point at nothing.
  if (dropped && (/\btap\b/i.test(reply) || /^here[’'](?:s|re) what i can add/i.test(reply))) return UNCHANGED_NOTE;
  return savedAny ? reply : withoutClaims(reply) || UNCHANGED_NOTE;
}
