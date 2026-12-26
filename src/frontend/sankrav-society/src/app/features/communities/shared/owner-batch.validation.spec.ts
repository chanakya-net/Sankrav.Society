import { normalizeOptionalEmail, validateOptionalEmail } from './community-contact.validation';
import {
  findFirstInvalidOwnerField,
  mapServerOwnerErrorsByRowId,
  ownerFieldKey,
  pruneClearedServerKeys,
  pruneTouchedOwnerFields,
  resolveVisibleOwnerErrors,
} from './owner-batch.helpers';
import {
  MAX_OWNERS_PER_BATCH,
  createOwnerDraftRow,
  hasAnyOwnerDraftData,
  isOwnerRowEmpty,
  normalizeUnitKey,
  normalizeUnitNumber,
  validateOwnerBatch,
  validateOwnerMobile,
  validateOwnerName,
  validateOwnerUnitNumber,
} from './owner-batch.validation';

it('validates unit numbers, owner names, mobiles, and optional emails', () => {
  expect(validateOwnerUnitNumber('   ')).toBe('communities.validation.ownerUnitRequired');
  expect(validateOwnerUnitNumber('A-101')).toBeNull();
  expect(validateOwnerUnitNumber('001')).toBeNull();
  expect(validateOwnerUnitNumber('U'.repeat(40))).toBeNull();
  expect(validateOwnerUnitNumber('U'.repeat(41))).toBe('communities.validation.ownerUnitTooLong');
  expect(validateOwnerUnitNumber('A\t101')).toBe('communities.validation.ownerUnitInvalidChars');

  expect(validateOwnerName('   ')).toBe('communities.validation.ownerNameRequired');
  expect(validateOwnerName('Ananya Rao')).toBeNull();
  expect(validateOwnerName('N'.repeat(120))).toBeNull();
  expect(validateOwnerName('N'.repeat(121))).toBe('communities.validation.ownerNameTooLong');
  expect(validateOwnerName('Ravi\nKumar')).toBe('communities.validation.ownerNameInvalidChars');

  expect(validateOwnerMobile('   ')).toBe('communities.validation.ownerMobileRequired');
  expect(validateOwnerMobile('98765 43210')).toBeNull();
  expect(validateOwnerMobile('1234')).toBe('communities.validation.phoneInvalid');

  expect(normalizeOptionalEmail('   ')).toBeNull();
  expect(normalizeOptionalEmail('  Ravi@Example.com  ')).toBe('Ravi@Example.com');
  expect(validateOptionalEmail('   ')).toBeNull();
  expect(validateOptionalEmail('ravi@example.com')).toBeNull();
  expect(validateOptionalEmail('bad-email')).toBe('communities.validation.emailInvalid');
  expect(validateOptionalEmail('ravi\u0007@example.com')).toBe('communities.validation.emailInvalid');
});

it('ignores untouched empty rows, flags partial rows, rejects case-insensitive duplicates, and normalizes valid batches', () => {
  const empty = createOwnerDraftRow();
  expect(isOwnerRowEmpty(empty)).toBe(true);
  expect(hasAnyOwnerDraftData([empty])).toBe(false);

  const emptyResult = validateOwnerBatch([empty]);
  expect(emptyResult.batchError).toBe('communities.validation.ownersAtLeastOne');
  expect(emptyResult.normalizedOwners).toBeNull();

  const partial = createOwnerDraftRow({ unitNumber: 'A-101' });
  const partialResult = validateOwnerBatch([empty, partial]);
  expect(partialResult.batchError).toBeNull();
  expect(partialResult.rowErrors[empty.id]).toBeUndefined();
  expect(partialResult.rowErrors[partial.id]).toEqual({
    ownerName: 'communities.validation.ownerNameRequired',
    mobile: 'communities.validation.ownerMobileRequired',
  });

  const dup1 = createOwnerDraftRow({ unitNumber: ' A-101 ', ownerName: 'Ananya Rao', mobile: '98765 43210' });
  const dup2 = createOwnerDraftRow({ unitNumber: 'a-101', ownerName: 'Ravi Kumar', mobile: '98765 43211', email: 'bad' });
  const dupResult = validateOwnerBatch([dup1, dup2]);
  expect(dupResult.normalizedOwners).toBeNull();
  expect(dupResult.rowErrors[dup1.id]?.unitNumber).toBe('communities.validation.ownerUnitDuplicate');
  expect(dupResult.rowErrors[dup2.id]?.unitNumber).toBe('communities.validation.ownerUnitDuplicate');
  expect(dupResult.rowErrors[dup2.id]?.email).toBe('communities.validation.emailInvalid');

  const row1 = createOwnerDraftRow({ unitNumber: ' 001 ', ownerName: ' Ananya Rao ', mobile: '98765 43210', email: '   ' });
  const row2 = createOwnerDraftRow({
    unitNumber: ' B-204 ',
    ownerName: ' Ananya Rao ',
    mobile: '+91 98765-43210',
    email: ' Ananya@Example.com ',
  });
  const okResult = validateOwnerBatch([empty, row1, row2]);
  expect(okResult.batchError).toBeNull();
  expect(okResult.nonEmptyCount).toBe(2);
  expect(okResult.submittedRowIds).toEqual([row1.id, row2.id]);
  expect(okResult.normalizedOwners).toEqual([
    { unitNumber: '001', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null },
    { unitNumber: 'B-204', ownerName: 'Ananya Rao', mobile: '+919876543210', email: 'Ananya@Example.com' },
  ]);
});

it('rejects batches exceeding 100 rows and maps server errors by submitted row ID', () => {
  const tooManyRows = Array.from({ length: MAX_OWNERS_PER_BATCH + 1 }, (_, i) =>
    createOwnerDraftRow({ unitNumber: `U-${i + 1}`, ownerName: `Owner ${i + 1}`, mobile: '9876543210' }),
  );
  const overLimit = validateOwnerBatch(tooManyRows);
  expect(overLimit.batchError).toBe('communities.validation.ownersTooMany');
  expect(overLimit.normalizedOwners).toBeNull();

  const rowA = createOwnerDraftRow({ unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '9876543210' });
  const rowB = createOwnerDraftRow({ unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '9876543211' });

  const serverMap = mapServerOwnerErrorsByRowId(
    [
      { index: 0, field: 'mobile', messageKey: 'communities.validation.phoneInvalid' },
      { index: 0, field: 'mobile', messageKey: 'communities.validation.ownerMobileRequired' },
      { index: 1, field: 'unitNumber', messageKey: 'communities.validation.ownerUnitExists' },
      { index: 9, field: 'email', messageKey: 'communities.validation.emailInvalid' },
    ],
    [rowA.id, rowB.id],
    new Set([ownerFieldKey(rowA.id, 'mobile')]),
  );
  expect(serverMap[rowA.id]).toBeUndefined();
  expect(serverMap[rowB.id]).toEqual({ unitNumber: 'communities.validation.ownerUnitExists' });

  const visible = resolveVisibleOwnerErrors(
    [rowA, rowB],
    { [rowA.id]: { ownerName: 'communities.validation.ownerNameRequired' } },
    serverMap,
    { [rowA.id]: { ownerName: true } },
    false,
  );
  expect(visible).toEqual({
    [rowA.id]: { ownerName: 'communities.validation.ownerNameRequired' },
    [rowB.id]: { unitNumber: 'communities.validation.ownerUnitExists' },
  });

  expect(findFirstInvalidOwnerField([rowA, rowB], visible)).toEqual({ rowId: rowA.id, field: 'ownerName' });
  expect(findFirstInvalidOwnerField([rowA, rowB], {})).toBeNull();
});

it('uses verified ASCII parity for blocking duplicate checks, defers uncertain Unicode pairs, and prunes row state', () => {
  expect(normalizeUnitKey('a-101')).toBe('A-101');
  expect(normalizeUnitKey('\u0131-1')).toBe('\u0131-1');
  expect(normalizeUnitKey('I-1')).toBe('I-1');
  expect(normalizeUnitKey('\u1F80-1')).toBe('\u1F80-1');
  expect(normalizeUnitKey('\u1F88-1')).toBe('\u1F88-1');
  expect(normalizeUnitKey('\u212A-1')).toBe('\u212A-1');
  expect(normalizeUnitKey('K-1')).toBe('K-1');
  expect(normalizeUnitKey('ß-1')).toBe('ß-1');
  expect(normalizeUnitNumber('\uFEFFA-1')).toBe('\uFEFFA-1');
  const longInternal = `  A${' '.repeat(20_000)}B  `;
  expect(normalizeUnitNumber(longInternal)).toBe(`A${' '.repeat(20_000)}B`);

  // Exact non-ASCII duplicates are still blocked client-side
  const exactGreek1 = createOwnerDraftRow({ unitNumber: '\u1F80-1', ownerName: 'Rao', mobile: '9876543210' });
  const exactGreek2 = createOwnerDraftRow({ unitNumber: '\u1F80-1', ownerName: 'Dev', mobile: '9876543211' });
  expect(validateOwnerBatch([exactGreek1, exactGreek2]).rowErrors[exactGreek2.id]?.unitNumber).toBe(
    'communities.validation.ownerUnitDuplicate',
  );

  // Dotless ı vs ASCII I (distinct on server) and uncertain Unicode case pairs never falsely block valid batches
  const dotlessI = createOwnerDraftRow({ unitNumber: '\u0131-1', ownerName: 'Sita', mobile: '9876543215' });
  const asciiI = createOwnerDraftRow({ unitNumber: 'I-1', ownerName: 'Arjun', mobile: '9876543216' });
  const greekLower = createOwnerDraftRow({ unitNumber: '\u1F80-1', ownerName: 'Maya', mobile: '9876543217' });
  const greekTitle = createOwnerDraftRow({ unitNumber: '\u1F88-1', ownerName: 'Vikram', mobile: '9876543218' });
  const kelvin = createOwnerDraftRow({ unitNumber: '\u212A-1', ownerName: 'Rao', mobile: '9876543210' });
  const asciiK = createOwnerDraftRow({ unitNumber: 'K-1', ownerName: 'Dev', mobile: '9876543211' });
  const sharpS = createOwnerDraftRow({ unitNumber: 'ß-1', ownerName: 'Meera', mobile: '9876543212' });
  const bom = createOwnerDraftRow({ unitNumber: '\uFEFFA-1', ownerName: 'Kiran', mobile: '9876543213' });
  const plainA = createOwnerDraftRow({ unitNumber: 'A-1', ownerName: 'Priya', mobile: '9876543214' });
  expect(
    validateOwnerBatch([dotlessI, asciiI, greekLower, greekTitle, kelvin, asciiK, sharpS, bom, plainA])
      .normalizedOwners,
  ).toHaveLength(9);

  const touched = { [exactGreek1.id]: { unitNumber: true }, [exactGreek2.id]: { mobile: true } };
  expect(pruneTouchedOwnerFields(touched, [exactGreek1, exactGreek2])).toBe(touched);
  expect(pruneTouchedOwnerFields(touched, [exactGreek1])).toEqual({ [exactGreek1.id]: { unitNumber: true } });

  const cleared = new Set([ownerFieldKey(exactGreek1.id, 'unitNumber'), ownerFieldKey(exactGreek2.id, 'mobile')]);
  expect(pruneClearedServerKeys(new Set(), [exactGreek1])).toEqual(new Set());
  expect(pruneClearedServerKeys(cleared, [exactGreek1, exactGreek2])).toBe(cleared);
  expect(pruneClearedServerKeys(cleared, [exactGreek1])).toEqual(new Set([ownerFieldKey(exactGreek1.id, 'unitNumber')]));
});
