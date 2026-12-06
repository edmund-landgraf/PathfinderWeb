// Recognized subordinate mechanics, not independent creature abilities.
export const RULE_SUBLABEL = /^(?:Trigger|Requirements?|Frequency|Effect|Critical Success|Success|Failure|Critical Failure|Special|Cost|Saving Throw|Maximum Duration|Onset|Stage \d+|Single Action|One Action|Two Actions|Three Actions|\d+)$/i;
export function ruleBodyLines(value) {
  return String(value ?? '').split(/\s*(?=\*\*(?:Trigger|Requirements?|Frequency|Effect|Critical Success|Success|Failure|Critical Failure|Special|Cost|Saving Throw|Maximum Duration|Onset|Stage \d+|Single Action|One Action|Two Actions|Three Actions|\d+)\*\*)/i).filter(Boolean);
}
