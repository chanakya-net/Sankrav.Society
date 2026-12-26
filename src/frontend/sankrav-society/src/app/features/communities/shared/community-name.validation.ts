export const COMMUNITY_NAME_MAX_LENGTH = 120;

export function hasControlCharacters(value: string, allowLineFeed = false): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (allowLineFeed && code === 10) {
      continue;
    }
    if (code <= 31 || code === 127 || (code >= 128 && code <= 159)) {
      return true;
    }
  }
  return false;
}

export function normalizeCommunityName(raw: string): string {
  return raw.trim();
}

export function validateCommunityName(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.nameInvalidChars';
  }
  const trimmed = normalizeCommunityName(raw);
  if (trimmed.length === 0) {
    return 'communities.validation.nameRequired';
  }
  if (trimmed.length > COMMUNITY_NAME_MAX_LENGTH) {
    return 'communities.validation.nameTooLong';
  }
  return null;
}
