/**
 * The "FinanceOS Tap" iPhone Shortcut, built as a property list (the .shortcut format).
 *
 * Two actions: a Text action holding the account's tap key (asked once, when the shortcut is
 * added: an import question), then Get Contents of URL that POSTs the Wallet transaction to
 * /api/wallet-tap. The Transaction automation passes the tap in as Shortcut Input; its Amount,
 * Merchant and Card or Pass go in their own fields, and the whole input as text goes in `raw` as a
 * fallback (server/walletTaps.js readTap).
 *
 * iPhones only open signed shortcut files, and only macOS can sign (`shortcuts sign`), so
 * scripts/shortcut/sign.mjs signs this on the Mac mini at release time.
 */

export const SHORTCUT_NAME = 'FinanceOS Tap';
export const SHORTCUT_FILE = 'shortcuts/FinanceOS-Tap.shortcut';

const KEY_UUID = '6C1D0E1A-6B0C-4C55-9E5B-0F1A2B3C4D01';
const POST_UUID = '6C1D0E1A-6B0C-4C55-9E5B-0F1A2B3C4D02';
const OBJ = '\uFFFC'; // where a variable sits in a text field

const text = (string) => ({ Value: { string }, WFSerializationType: 'WFTextTokenString' });
const withVar = (before, variable, after = '') => ({
  Value: {
    string: `${before}${OBJ}${after}`,
    attachmentsByRange: { [`{${before.length}, 1}`]: variable },
  },
  WFSerializationType: 'WFTextTokenString',
});
const inputProp = (PropertyName) => ({
  Type: 'ExtensionInput',
  ...(PropertyName ? { Aggrandizements: [{ Type: 'WFPropertyVariableAggrandizement', PropertyName }] } : {}),
});
const field = (key, value) => ({ WFItemType: 0, WFKey: text(key), WFValue: value });
const dict = (items) => ({ Value: { WFDictionaryFieldValueItems: items }, WFSerializationType: 'WFDictionaryFieldValue' });

// "Any" input, the list Shortcuts itself writes for a shortcut that takes anything.
const ANY_INPUT = [
  'WFAppContentItem', 'WFAppStoreAppContentItem', 'WFArticleContentItem', 'WFContactContentItem',
  'WFDateContentItem', 'WFEmailAddressContentItem', 'WFFolderContentItem', 'WFGenericFileContentItem',
  'WFImageContentItem', 'WFiTunesProductContentItem', 'WFLocationContentItem', 'WFDCMapsLinkContentItem',
  'WFAVAssetContentItem', 'WFPDFContentItem', 'WFPhoneNumberContentItem', 'WFRichTextContentItem',
  'WFSafariWebPageContentItem', 'WFStringContentItem', 'WFURLContentItem', 'WFNumberContentItem',
];

/** The shortcut as a plain object, posting to `origin`. */
export function tapShortcut(origin = 'https://debt-payoff-app.pages.dev') {
  return {
    WFWorkflowClientVersion: '2607.0.2',
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4292093695, WFWorkflowIconGlyphNumber: 59446 },
    WFWorkflowTypes: [],
    WFQuickActionSurfaces: [],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowInputContentItemClasses: ANY_INPUT,
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowImportQuestions: [{
      ActionIndex: 0,
      Category: 'Parameter',
      ParameterKey: 'WFTextActionText',
      Text: 'Paste your FinanceOS tap key. The app copied it for you.',
      DefaultValue: '',
    }],
    WFWorkflowActions: [
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.gettext',
        WFWorkflowActionParameters: { UUID: KEY_UUID, WFTextActionText: '' },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.downloadurl',
        WFWorkflowActionParameters: {
          UUID: POST_UUID,
          WFURL: `${origin}/api/wallet-tap`,
          WFHTTPMethod: 'POST',
          ShowHeaders: true,
          WFHTTPHeaders: dict([
            field('Authorization', withVar('Bearer ', { Type: 'ActionOutput', OutputUUID: KEY_UUID, OutputName: 'Text' })),
          ]),
          WFHTTPBodyType: 'JSON',
          WFJSONValues: dict([
            field('amount', withVar('', inputProp('Amount'))),
            field('merchant', withVar('', inputProp('Merchant'))),
            field('card', withVar('', inputProp('Card or Pass'))),
            field('raw', withVar('', inputProp(null))),
          ]),
        },
      },
    ],
  };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function node(v, pad) {
  const p = '\t'.repeat(pad);
  if (Array.isArray(v)) {
    if (!v.length) return `${p}<array/>`;
    return `${p}<array>\n${v.map((x) => node(x, pad + 1)).join('\n')}\n${p}</array>`;
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return `${p}<dict/>`;
    return `${p}<dict>\n${keys.map((k) => `${p}\t<key>${esc(k)}</key>\n${node(v[k], pad + 1)}`).join('\n')}\n${p}</dict>`;
  }
  if (typeof v === 'boolean') return `${p}<${v}/>`;
  if (typeof v === 'number') return Number.isInteger(v) ? `${p}<integer>${v}</integer>` : `${p}<real>${v}</real>`;
  return `${p}<string>${esc(String(v))}</string>`;
}

/** An XML property list of `value`. */
export function toPlist(value) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${node(value, 0)}
</plist>
`;
}
