import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import { isWriteConflict } from '../segmentationVersion';

const known = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code,
    clientVersion: 'test',
  });
const unknown = (message: string) =>
  new Prisma.PrismaClientUnknownRequestError(message, {
    clientVersion: 'test',
  });

describe('isWriteConflict', () => {
  // Verbatim from Prisma 5.22 on Postgres 15: no `code` anywhere on the error.
  it('is a deadlock as Prisma really reports it', () => {
    expect(
      isWriteConflict(
        unknown(
          '\nInvalid `tx.segmentation.updateMany()` invocation:\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected", severity: "ERROR", detail: Some("Process 3922 waits for ShareLock on transaction 1014") }) })'
        )
      )
    ).toBe(true);
  });

  it('is a write conflict Prisma recognised', () => {
    expect(isWriteConflict(known('P2034'))).toBe(true);
  });

  it.each([
    ['another known error', known('P2002')],
    [
      'another Postgres error',
      unknown('QueryError(PostgresError { code: "23514", message: "check" })'),
    ],
    [
      'an unknown error that only mentions the code',
      unknown('polygon 40P01 is not valid'),
    ],
    [
      'an ordinary error with that text',
      new Error('PostgresError { code: "40P01" }'),
    ],
    ['nothing', undefined],
  ])('is not %s', (_name, err) => {
    expect(isWriteConflict(err)).toBe(false);
  });
});
