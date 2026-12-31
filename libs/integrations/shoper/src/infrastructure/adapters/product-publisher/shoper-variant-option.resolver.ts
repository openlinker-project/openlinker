/**
 * Shoper Variant Option Resolver (#4731)
 *
 * Turns the choices of one variant ("Kolor: czerwony", "Rozmiar: M") into the
 * option group, option ids and value ids its Shoper stock row needs, creating
 * what the shop lacks.
 *
 * Which group:
 *   - a product already bound to a group keeps it, and the group must carry
 *     exactly the product's axes (see `matchShoperOptionGroup`); otherwise the
 *     publish is refused, naming both, because rebinding a product that has
 *     variants would orphan them;
 *   - a new product takes the lowest-id group that carries exactly its axes;
 *   - when no group does, a NEW group is created with one stock option per
 *     axis. An option is never added to an existing group: products already
 *     bound to it would gain a choice their variants have no value for.
 *
 * Values missing from an option are created in it. A new value in an option
 * that other products share is visible in the panel, so every create is
 * reported as a publish warning.
 *
 * Creating groups, options and values is described by Shoper's OpenAPI but NOT
 * checked on a live shop (see the package README). So every create is read
 * back: a group whose options Shoper did not keep as stock options, or a value
 * that cannot be found after its create, fails the publish with a named reason
 * instead of writing a variant on a guess. A group this call created and could
 * not finish is deleted again (best effort, reported when it fails). A refusal
 * names the values the operator can add in the panel instead.
 *
 * The options of the shop are read once per instance (one adapter serves one
 * publish job), the values of an option through `ShoperOptionTableProvider`.
 * Creates happen under `ShoperOptionWriteGuard`, after a second lookup.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 */
import { Logger } from '@openlinker/shared/logging';

import type { ShoperOption } from '../../../domain/types/shoper-api.types';
import type {
  ShoperOptionGroupWriteBody,
  ShoperOptionValueWriteBody,
  ShoperOptionWriteBody,
  ShoperVariantChoice,
  ShoperVariantOptionResolution,
} from '../../../domain/types/shoper-variant-write.types';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { fetchAllShoperRows } from '../../http/shoper-pagination';
import {
  findShoperOptionGroup,
  findShoperOptionValue,
  groupShoperOptions,
  matchShoperOptionGroup,
  normalizeShoperOptionText,
  shoperOptionGroupName,
} from '../../mappers/shoper-variant-write.mapper';
import type { ShoperOptionTableProvider } from '../../shop-context/shoper-option-table.provider';
import type { ShoperOptionWriteGuard } from './shoper-option-write.guard';
import { isShoperRefusal, reasonOf, shoperPublishRefusal } from './shoper-publish-errors';

const OPTIONS_PATH = '/options';
const OPTION_GROUPS_PATH = '/option-groups';
const OPTION_VALUES_PATH = '/option-values';
const SHOPER_NUMERIC_ID = /^\d+$/;

export interface ShoperVariantOptionRequest {
  readonly choices: readonly ShoperVariantChoice[];
  readonly language: string;
  /** The group the product is bound to already, or `null` for a product without one. */
  readonly boundGroupId: string | null;
}

/** What one lookup found: the group (or that one must be created) and each axis's value, if any. */
interface OptionLookup {
  readonly groupId: string | null;
  readonly optionIdByAxis: ReadonlyMap<string, string>;
  readonly valueIdByAxis: ReadonlyMap<string, string | null>;
}

export class ShoperVariantOptionResolver {
  private readonly logger = new Logger(ShoperVariantOptionResolver.name);
  private options: Promise<ShoperOption[]> | null = null;

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly optionTable: ShoperOptionTableProvider,
    private readonly guard: ShoperOptionWriteGuard,
    private readonly adapterKey: string,
    private readonly connectionId: string,
  ) {}

  async resolve(request: ShoperVariantOptionRequest): Promise<ShoperVariantOptionResolution> {
    const first = await this.lookup(request, false);
    if (isComplete(first)) {
      return toResolution(first, []);
    }
    return this.guard.run(async () => {
      // Looked up again under the guard: another publish may have created it meanwhile.
      const fresh = await this.lookup(request, true);
      return isComplete(fresh) ? toResolution(fresh, []) : this.createMissing(request, fresh);
    });
  }

  private async lookup(request: ShoperVariantOptionRequest, fresh: boolean): Promise<OptionLookup> {
    const { choices, language, boundGroupId } = request;
    const options = await this.loadOptions(fresh);

    let groupId: string | null;
    let optionIdByAxis: ReadonlyMap<string, string>;
    if (boundGroupId !== null) {
      const match = matchShoperOptionGroup(groupShoperOptions(options).get(boundGroupId) ?? [], choices, language);
      if (!match.ok) {
        throw shoperPublishRefusal(
          this.adapterKey,
          'shoper_variant_group_mismatch',
          `The Shoper product is bound to option group ${boundGroupId}, which cannot carry this product's choices ` +
            `(${axesText(choices)}): ${match.problem}. In Shoper, bind the product to a group with exactly these ` +
            'options as stock options, or delete the product in Shoper and publish again.',
        );
      }
      groupId = boundGroupId;
      optionIdByAxis = match.optionIdByAxis;
    } else {
      const found = findShoperOptionGroup(options, choices, language);
      groupId = found?.groupId ?? null;
      optionIdByAxis = found?.optionIdByAxis ?? new Map();
    }

    const valueIdByAxis = new Map<string, string | null>();
    for (const { axis, value } of choices) {
      const key = normalizeShoperOptionText(axis);
      const optionId = optionIdByAxis.get(key);
      if (optionId === undefined) {
        valueIdByAxis.set(key, null);
        continue;
      }
      valueIdByAxis.set(key, await this.findValue(optionId, axis, value, language, fresh));
    }
    return { groupId, optionIdByAxis, valueIdByAxis };
  }

  private async findValue(
    optionId: string,
    axis: string,
    value: string,
    language: string,
    fresh: boolean,
  ): Promise<string | null> {
    if (fresh) {
      this.optionTable.forget(optionId);
    }
    const entry = await this.optionTable.get(optionId);
    if (entry === null) {
      // Unknown option, or a value list whose filter Shoper did not honour: creating a
      // value on top of an unreadable list could duplicate one, so nothing is written.
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_option_values_unreadable',
        `The values of the Shoper option "${axis}" (id ${optionId}) could not be read, so OpenLinker cannot tell ` +
          'whether a value already exists. Publish again later; if it keeps failing, check the option in Shoper.',
      );
    }
    return findShoperOptionValue(entry, value, language);
  }

  private async createMissing(
    request: ShoperVariantOptionRequest,
    lookup: OptionLookup,
  ): Promise<ShoperVariantOptionResolution> {
    const { choices, language } = request;
    const warnings: string[] = [];
    let current = lookup;

    if (current.groupId === null) {
      const created = await this.createGroup(choices, language);
      warnings.push(...created.warnings);
      current = { groupId: created.groupId, optionIdByAxis: created.optionIdByAxis, valueIdByAxis: new Map() };
    }

    const valueIdByAxis = new Map(current.valueIdByAxis);
    for (const { axis, value } of choices) {
      const key = normalizeShoperOptionText(axis);
      if (valueIdByAxis.get(key)) {
        continue;
      }
      const optionId = current.optionIdByAxis.get(key);
      if (optionId === undefined) {
        throw this.notSaved(`the option "${axis}" is missing from the group just created`);
      }
      const valueId = await this.createValue(optionId, axis, value, language, choices, valueIdByAxis);
      valueIdByAxis.set(key, valueId);
      warnings.push(`Created the value "${value}" of the option "${axis}" in Shoper.`);
    }
    return toResolution({ ...current, valueIdByAxis }, warnings);
  }

  /**
   * A new group with one stock option per axis. If an option cannot be created, the
   * options and the group made so far are deleted again (nothing is bound to them yet).
   * After the create the options are read again and the lowest-id group that carries
   * the axes wins, so two publishes that raced settle on one.
   */
  private async createGroup(
    choices: readonly ShoperVariantChoice[],
    language: string,
  ): Promise<{ groupId: string; optionIdByAxis: ReadonlyMap<string, string>; warnings: string[] }> {
    const name = shoperOptionGroupName(choices);
    const groupBody: ShoperOptionGroupWriteBody = { translations: { [language]: { name } } };
    const groupId = await this.createRecord(OPTION_GROUPS_PATH, groupBody, (said) =>
      this.cannotCreate(`the option group "${name}"`, said, choices),
    );

    const createdOptions: string[] = [];
    try {
      for (const [index, { axis }] of choices.entries()) {
        const optionBody: ShoperOptionWriteBody = {
          group_id: Number(groupId),
          type: 'select',
          stock: true,
          required: true,
          order: index + 1,
          translations: { [language]: { name: axis } },
        };
        createdOptions.push(
          await this.createRecord(OPTIONS_PATH, optionBody, (said) =>
            this.cannotCreate(`the option "${axis}"`, said, choices),
          ),
        );
      }
    } catch (error) {
      await this.removeCreated(groupId, createdOptions);
      throw error;
    }

    const found = findShoperOptionGroup(await this.loadOptions(true), choices, language);
    if (found === null) {
      await this.removeCreated(groupId, createdOptions);
      throw this.notSaved(
        `the new option group "${name}" was not saved with ${choices.length} stock option(s) ` +
          `(${axesText(choices)}); it was removed again`,
      );
    }
    const warnings = [`Created the option group "${name}" (id ${groupId}) with the options ${axesText(choices)} in Shoper.`];
    if (found.groupId !== groupId) {
      this.logger.warn(
        `Shoper option group for ${axesText(choices)} was created concurrently (connection ${this.connectionId}); ` +
          `using ${found.groupId}, ${groupId} is an unused duplicate`,
      );
      warnings.push(
        `Another publish created an equal option group at the same time; this product uses group ${found.groupId}. ` +
          `Group ${groupId} is unused and can be deleted in Shoper.`,
      );
    }
    return { groupId: found.groupId, optionIdByAxis: found.optionIdByAxis, warnings };
  }

  private async createValue(
    optionId: string,
    axis: string,
    value: string,
    language: string,
    choices: readonly ShoperVariantChoice[],
    known: ReadonlyMap<string, string | null>,
  ): Promise<string> {
    const body: ShoperOptionValueWriteBody = {
      option_id: Number(optionId),
      translations: { [language]: { value } },
    };
    const createdId = await this.createRecord(OPTION_VALUES_PATH, body, (said) =>
      this.cannotCreate(`the value "${value}" of the option "${axis}"`, said, choices, known),
    );
    // Read back: the value must be findable by its text, and the lowest id wins a race.
    const found = await this.findValue(optionId, axis, value, language, true);
    if (found === null) {
      throw this.notSaved(`the new value "${value}" (id ${createdId}) of the option "${axis}" cannot be found by its text`);
    }
    if (found !== createdId) {
      this.logger.warn(
        `Shoper value "${value}" of option ${optionId} was created concurrently (connection ${this.connectionId}); ` +
          `using ${found}, ${createdId} is an unused duplicate`,
      );
    }
    return found;
  }

  /** `POST` that answers a bare id; a refusal or an unreadable answer becomes a named refusal. */
  private async createRecord(path: string, body: unknown, refusal: (shoperSaid: string) => Error): Promise<string> {
    let data: unknown;
    try {
      ({ data } = await this.client.post<unknown>(path, body));
    } catch (error) {
      if (isShoperRefusal(error)) {
        throw refusal(error.message);
      }
      throw error;
    }
    const id = String(data);
    if (!SHOPER_NUMERIC_ID.test(id)) {
      throw this.notSaved(`Shoper answered a create on ${path} without an id`);
    }
    return id;
  }

  private async removeCreated(groupId: string, optionIds: readonly string[]): Promise<void> {
    for (const path of [...optionIds.map((id) => `${OPTIONS_PATH}/${id}`), `${OPTION_GROUPS_PATH}/${groupId}`]) {
      try {
        await this.client.delete(path);
      } catch (error) {
        this.logger.warn(
          `Could not delete ${path} after an unfinished option group create (connection ${this.connectionId}): ` +
            `${reasonOf(error)}. Delete it in Shoper; no product uses it.`,
        );
      }
    }
  }

  private loadOptions(fresh: boolean): Promise<ShoperOption[]> {
    if (fresh || this.options === null) {
      this.options = fetchAllShoperRows<ShoperOption>(this.client, OPTIONS_PATH, {
        // Explicit direction: a bare `order=<field>` sorts DESCENDING on Shoper.
        order: 'option_id ASC',
      }).catch((error: unknown) => {
        this.options = null;
        throw error;
      });
    }
    return this.options;
  }

  private cannotCreate(
    what: string,
    shoperSaid: string,
    choices: readonly ShoperVariantChoice[],
    known: ReadonlyMap<string, string | null> = new Map(),
  ): Error {
    const missing = choices
      .filter(({ axis }) => !known.get(normalizeShoperOptionText(axis)))
      .map(({ axis, value }) => `${axis}: ${value}`);
    return shoperPublishRefusal(
      this.adapterKey,
      'shoper_variant_option_create_refused',
      `Shoper did not let OpenLinker create ${what}. Add the missing choices in the Shoper panel ` +
        `(${missing.join(', ')}) as values of stock options in one option group, or give the integration ` +
        `write access to "Warianty produktów", then publish again. Shoper said: ${shoperSaid}`,
    );
  }

  private notSaved(detail: string): Error {
    return shoperPublishRefusal(
      this.adapterKey,
      'shoper_variant_options_not_saved',
      `Shoper did not keep the product choices as OpenLinker wrote them: ${detail}. Nothing was published for ` +
        'this variant. Check the option groups in Shoper and publish again.',
    );
  }
}

function isComplete(lookup: OptionLookup): boolean {
  return lookup.groupId !== null && [...lookup.valueIdByAxis.values()].every((id) => id !== null);
}

function toResolution(lookup: OptionLookup, warnings: string[]): ShoperVariantOptionResolution {
  const options: Record<string, number> = {};
  for (const [axis, valueId] of lookup.valueIdByAxis) {
    const optionId = lookup.optionIdByAxis.get(axis);
    if (optionId !== undefined && valueId) {
      options[optionId] = Number(valueId);
    }
  }
  return { groupId: lookup.groupId ?? '', options, warnings };
}

function axesText(choices: readonly ShoperVariantChoice[]): string {
  return choices.map((c) => `"${c.axis}"`).join(', ');
}
