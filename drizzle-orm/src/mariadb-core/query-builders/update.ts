import { entityKind } from '~/entity.ts';
import type { MySqlAsyncRuntimeHKT } from '~/mysql-core/async/session.ts';
import { MySqlAsyncUpdateBase } from '~/mysql-core/async/update.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { SelectedFieldsFlat, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlUpdateConfig, MySqlUpdateHKTBase } from '~/mysql-core/query-builders/update.ts';
import type { MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SelectResultFields } from '~/query-builders/select.types.ts';
import { type InferSelectModel, Table } from '~/table.ts';
import { applyMixins, type Assume, orderSelectedFields } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { prepareReturning } from './returning.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export interface MariaDbUpdateConfig extends MySqlUpdateConfig {
	returning?: SelectedFieldsOrdered;
}

export interface MariaDbUpdateHKT extends MySqlUpdateHKTBase {
	runtime: MySqlAsyncRuntimeHKT;
	_type: MariaDbUpdateBase<
		Assume<this['table'], MySqlTable>,
		Assume<this['queryResult'], MySqlQueryResultHKT>,
		this['dynamic'],
		this['excludedMethods'],
		this['row']
	>;
}

export type AnyMariaDbUpdate = MariaDbUpdateBase<any, any, any, any, any>;

/** An `update` once it has a `returning` clause: it results in the rows of the clause */
export type MariaDbUpdateReturning<T extends AnyMariaDbUpdate, TDynamic extends boolean, TRow> = TDynamic extends true
	? MariaDbUpdateBase<T['_']['table'], T['_']['queryResult'], true, never, TRow>
	: Omit<
		MariaDbUpdateBase<T['_']['table'], T['_']['queryResult'], false, T['_']['excludedMethods'] | 'returning', TRow>,
		T['_']['excludedMethods'] | 'returning'
	>;

export class MariaDbUpdateBase<
	TTable extends MySqlTable,
	TQueryResult extends MySqlQueryResultHKT,
	TDynamic extends boolean = false,
	TExcludedMethods extends string = never,
	TRow = never,
> extends MySqlAsyncUpdateBase<TTable, TQueryResult, TDynamic, TExcludedMethods, TRow> {
	static override readonly [entityKind]: string = 'MariaDbUpdate';

	declare readonly _: {
		readonly hkt: MariaDbUpdateHKT;
		readonly table: TTable;
		readonly queryResult: TQueryResult;
		readonly dynamic: TDynamic;
		readonly excludedMethods: TExcludedMethods;
		readonly row: TRow;
	};

	declare protected config: MariaDbUpdateConfig;
	declare protected session: MariaDbSession<any, any>;
	declare protected dialect: MariaDbDialect;

	/**
	 * Adds a `returning` clause to the query: it needs MariaDB 13.0.1.
	 *
	 * Calling this method will return the specified fields of the updated rows, as they are after the update. If no
	 * fields are specified, all fields will be returned. `oldValue()` gives the value a column had before.
	 *
	 * @example
	 * ```ts
	 * // Update all cars with the green color and return all fields
	 * const updatedCars: Car[] = await db.update(cars)
	 *   .set({ color: 'red' })
	 *   .where(eq(cars.color, 'green'))
	 *   .returning();
	 *
	 * // Return the id, and the color before and after the update
	 * const colors: { id: number, before: string, after: string }[] = await db.update(cars)
	 *   .set({ color: 'red' })
	 *   .where(eq(cars.color, 'green'))
	 *   .returning({ id: cars.id, before: oldValue(cars.color), after: cars.color });
	 * ```
	 */
	returning(): MariaDbUpdateReturning<this, TDynamic, InferSelectModel<TTable>>;
	returning<TSelectedFields extends SelectedFieldsFlat>(
		fields: TSelectedFields,
	): MariaDbUpdateReturning<this, TDynamic, SelectResultFields<TSelectedFields>>;
	returning(fields: SelectedFieldsFlat = this.config.table[Table.Symbol.Columns]): unknown {
		this.config.returning = orderSelectedFields<MySqlColumn>(fields, undefined, this.dialect.codecs);
		return this;
	}

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { returning } = this.config;
		return returning
			? prepareReturning(this, this.session, this.dialect, returning)
			: super._prepare() as MariaDbPreparedQuery<any>;
	}
}

applyMixins(MariaDbUpdateBase, [MariaDbRunnableQuery]);
