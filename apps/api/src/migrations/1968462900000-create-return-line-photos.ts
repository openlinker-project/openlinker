import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #4624 E3: photos an operator takes while opening a returned parcel. Stored
 * in Postgres (ADR-092) until a blob store exists; at most five per line and
 * 1.5 MB each, enforced by the service. A line's photos go with the line.
 */
export class CreateReturnLinePhotos1968462900000 implements MigrationInterface {
  name = 'CreateReturnLinePhotos1968462900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "return_line_photos" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "returnId" text NOT NULL,
        "returnLineId" uuid NOT NULL,
        "contentType" character varying(32) NOT NULL,
        "byteSize" integer NOT NULL,
        "content" bytea NOT NULL,
        "actorUserId" text,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_return_line_photos" PRIMARY KEY ("id"),
        CONSTRAINT "FK_return_line_photos_line" FOREIGN KEY ("returnLineId")
          REFERENCES "return_lines"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(`CREATE INDEX "IDX_return_line_photos_return" ON "return_line_photos" ("returnId")`);
    await queryRunner.query(`CREATE INDEX "IDX_return_line_photos_line" ON "return_line_photos" ("returnLineId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "return_line_photos"`);
  }
}
