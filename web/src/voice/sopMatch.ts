export type SopKey = 'greeting' | 'offer' | 'total' | 'payment' | 'thanks'

const PATTERNS: [SopKey, RegExp][] = [
  [
    'greeting',
    /(?:^\s*(?:hi|hey)\b|\b(?:welcome(?:\s+to\s+boom\w*)?|hello|hi\s+there|hey\s+there|good\s+(?:morning|afternoon|evening)|namaste|namaskar|vanakkam|how\s+(?:can|may)\s+i\s+help(?:\s+you)?|what\s+can\s+i\s+(?:get|serve|do)\s+(?:for\s+)?you|what\s+(?:would|will)\s+you\s+like)\b)/i,
  ],
  [
    'offer',
    /\b(?:(?:would|will)\s+you\s+like\s+(?!to\s+pay\b|pay\b|by\s+(?:upi|cash|card)\b|receipt\b)(?:to\s+(?:try|add|have)|a\b|an\b|any\b|some\b|more\b|another\b|one\b|our\b|the\b)|do\s+you\s+want\s+(?:to\s+(?:try|add)|any|some|more|another|a\s+(?:cone|waffle|topping|scoop))|want\s+to\s+(?:try|add)|care\s+(?:to\s+try|for)|like\s+to\s+(?:try|add)|try\s+(?:our|the|another|a|some)|(?:another|other|different|extra)\s+(?:flavour|flavor|scoop)|waffle\s*(?:cone|cup)?|sugar\s*cone|hot\s*fudge|toppings?|sprinkles|choco\s*chips|add\s+(?:a|an|some|any|extra)|add[-\s]?ons?|anything\s+else|something\s+else|(?:today'?s|our)\s+special)\b/i,
  ],
  [
    'total',
    /(?:\b(?:your|the|grand)?\s*total\b(?:\s+(?:is|comes?|amount|bill))?|\b(?:comes?|come|adds?\s+up)\s+to\b|\bthat(?:'ll|\s+will|\s+is|'s)\s+(?:be\s+)?(?:₹|rs\.?|rupees?|\d+)|\b(?:bill|amount)\s+(?:is|comes?|will\s+be|total)\b|\b\d+\s*(?:rupees?|rs\.?|bucks)\b|\b(?:rupees?|rs\.?)\s*\d+\b|₹\s*\d+)/i,
  ],
  [
    'payment',
    /\b(?:upi|u\.?\s*p\.?\s*i\.?|you\s+p\s*i|g\s*pay|google\s*pay|phone\s*pe|paytm|cash|card|debit|credit|scan|qr(?:\s*code)?|scanner|how\s+(?:would|will)\s+you\s+like\s+to\s+pay|how\s+are\s+you\s+paying|pay(?:ing)?\s+(?:by|with|through|via|online)|payment(?:\s+method)?)\b/i,
  ],
  [
    'thanks',
    /\b(?:thank\s*you|thanks(?:\s+(?:a\s+lot|very\s+much|for\s+(?:visiting|coming|stopping)))?|have\s+a\s+(?:nice|great|good|lovely|sweet|wonderful)\s+day|(?:do\s+)?visit\s+again|come\s+again|see\s+you(?:\s+(?:again|soon))?|enjoy(?:\s+your\s+(?:scoop|ice\s*cream|treat))?)\b/i,
  ],
]

export function normalizeSpoken(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\bu\.?\s*p\.?\s*i\.?\b/g, 'upi')
    .replace(/\bboom[\s-]*a?rang\b/g, 'boomerang')
    .replace(/\s+/g, ' ')
    .trim()
}

export function classifySop(text: string): SopKey[] {
  const clean = normalizeSpoken(text)
  if (!clean) return []
  const hits: SopKey[] = []
  for (const [key, rx] of PATTERNS) {
    if (key === 'offer' && /\bwhat\s+(?:would|will)\s+you\s+like\b/i.test(clean)) {
      const stripped = clean.replace(/\bwhat\s+(?:would|will)\s+you\s+like\b/gi, ' ')
      if (!rx.test(stripped)) continue
    }
    if (rx.test(clean)) hits.push(key)
  }
  return hits
}
