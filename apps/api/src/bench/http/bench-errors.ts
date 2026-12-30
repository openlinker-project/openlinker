/**
 * Pack bench errors (#3865)
 *
 * The coded HTTP errors the pack bench sends. The packer reads the copy the
 * frontend picks by `code` (ADR-081), so each situation a packer can act on
 * differently has its own code; `message` stays the English sentence the
 * endpoint always sent. No buyer data and no carrier or provider text travels
 * in a body here.
 *
 * @module apps/api/src/bench/http
 */
import { HttpStatus, UnauthorizedException, type HttpException } from '@nestjs/common';
import { codedErrorBody, codedHttpError } from '../../common/errors/coded-http.exception';

/**
 * The work id is unknown, or the parcel is not one this bench may see. One
 * code for both on purpose: telling them apart would let a packer enumerate
 * which work ids exist.
 */
export function benchParcelNotFound(): HttpException {
  return codedHttpError(
    HttpStatus.NOT_FOUND,
    'BENCH_PARCEL_NOT_FOUND',
    'No such parcel at this bench'
  );
}

/** The order belongs to a sales space this packer was not given (#4667). */
export function benchParcelOfOtherSalesSpace(): HttpException {
  return codedHttpError(
    HttpStatus.FORBIDDEN,
    'BENCH_PARCEL_OTHER_SALES_SPACE',
    'This parcel belongs to another sales space'
  );
}

/** A packing-step tick was turned down; `reason` says why (#4371). */
export function benchStepRefused(reason: string): HttpException {
  return codedHttpError(
    HttpStatus.CONFLICT,
    'BENCH_STEP_REFUSED',
    'This packing step cannot be ticked right now',
    { reason }
  );
}

/** A packer's hold or office note was turned down; `reason` says why (#4364, #4365). */
export function benchShortfallRefused(reason: string): HttpException {
  return codedHttpError(
    HttpStatus.CONFLICT,
    'BENCH_SHORTFALL_REFUSED',
    'This parcel cannot be stopped or reported from the bench right now',
    { reason }
  );
}

/** The order is not a present, so there is no packing slip to print (#4369). */
export function benchSlipNotAvailable(workId: string): HttpException {
  return codedHttpError(
    HttpStatus.NOT_FOUND,
    'BENCH_SLIP_NOT_AVAILABLE',
    'This order is not a gift, so it has no packing slip',
    { workId }
  );
}

/** The parcel's invoice exists but cannot be printed; the box goes without it. */
export function benchInvoiceNotPrintable(workId: string): HttpException {
  return codedHttpError(
    HttpStatus.CONFLICT,
    'BENCH_INVOICE_NOT_PRINTABLE',
    'This invoice has no printable version. Send the box without it.',
    { workId }
  );
}

/**
 * The verified token names no user, so the bench cannot record who acted.
 * Kept as Nest's `UnauthorizedException`: the status has no entry in
 * `codedHttpError`'s class table.
 */
export function benchPackerUnidentified(message: string): HttpException {
  return new UnauthorizedException(
    codedErrorBody(HttpStatus.UNAUTHORIZED, 'BENCH_PACKER_UNIDENTIFIED', message)
  );
}
